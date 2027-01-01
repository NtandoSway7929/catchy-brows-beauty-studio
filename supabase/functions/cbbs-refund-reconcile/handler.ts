// Server-side owner-authorized refund reconciliation handler.
// Strictly follows Yoco's documented APIs and auth scopes:
// 1. Checkout GET (GET https://payments.yoco.com/api/checkouts/:id, CBBS_YOCO_SECRET_KEY)
//    verifies original checkout id, currency, amount, and paymentId.
// 2. List Refunds (GET https://api.yoco.com/v1/refunds/?created_at__gte=...&created_at__lte=...&cursor=...,
//    CBBS_YOCO_REFUNDS_JWT with business/orders:read scope) traverses contiguous 30-day windows
//    and every next_cursor page to enumerate all refund resources for payment_id.
// 3. Unambiguous Resource Mapping + Fetch Refund (GET https://api.yoco.com/v1/refunds/:refund_id):
//    - Yoco refund webhooks do NOT expose the Refunds API resource ID (^[A-Za-z0-9:-]+$); they
//      only carry an evt_... webhook event identifier in event.id/payload.id.
//    - If provider_refund_reference is not yet mapped (NULL or not a valid Refunds API resource ID),
//      we derive the candidate refund resource from List Refunds by matching:
//        * payment_id === checkoutData.paymentId
//        * currency === "ZAR"
//        * total_amount.amount === recorded refund amount
//        * timing proximity to the recorded refund timestamp
//        * excluding resource IDs already claimed by other CBBS refund rows on this payment.
//    - If 0 candidates match OR >1 candidates match (ambiguous), we MUST retain 'unresolved'
//      and preserve the obligation hold. Never reject or fabricate success on missing/ambiguous IDs.
//    - When exactly 1 candidate matches (or a valid resource ID is already stored), we confirm it
//      via GET /v1/refunds/:refund_id and compute the complete provider-side cumulative approved total.

export type RpcName =
  | "cbbs_get_refund_for_reconciliation"
  | "cbbs_apply_provider_refund_reconciliation";

export type RpcResult = {
  data: unknown;
  error: { message?: string; code?: string } | null;
};

export type OwnerAuthResult =
  | { ok: true; userId: string }
  | { ok: false; status: 401 | 403; code: string };

export type RefundReconcileDependencies = {
  env: (name: string) => string;
  verifyOwnerAccess: (request: Request) => Promise<OwnerAuthResult>;
  rpc: (name: RpcName, args: Record<string, unknown>) => Promise<RpcResult>;
  fetcher?: typeof fetch;
  now?: () => number;
};

type RefundRecord = {
  refund_id: string;
  payment_transaction_id: string;
  provider_name: "yoco" | "payfast";
  provider_refund_reference: string | null;
  provider_event_reference?: string | null;
  original_payment_reference: string;
  original_payment_amount: number;
  original_payment_created_at?: string | null;
  original_payment_completed_at?: string | null;
  cumulative_succeeded_refunds: number;
  mapped_refund_references?: string[] | null;
  refund_amount: number;
  refund_created_at?: string | null;
  provider_completed_at?: string | null;
  currency: string;
  status: string;
  reported_refundable_amount: number | null;
};

type YocoRefundStatus = "approved" | "failed" | "pending" | "rejected";

type ParsedYocoRefund = {
  id: string;
  paymentId: string;
  status: YocoRefundStatus;
  amountMinor: number;
  amountZar: number;
  currency: string;
  createdAt: string;
  processedAt: string | null;
  updatedAt: string | null;
};

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Documented Yoco Refunds API path parameter pattern (excludes underscores such as evt_...).
const YOCO_REFUND_RESOURCE_ID_PATTERN = /^[A-Za-z0-9:-]+$/;
const TIMEOUT_MS = 12_000;
const WINDOW_DAYS_MS = 30 * 24 * 60 * 60 * 1000; // Strictly below Yoco's 31-day maximum range.
const MAX_WINDOWS = 36;
const MAX_PAGES_PER_WINDOW = 50;
const CANDIDATE_TIME_TOLERANCE_MS = 24 * 60 * 60 * 1000; // 24h conservative timing match window.
const VALID_YOCO_REFUND_STATUSES = new Set<YocoRefundStatus>(["approved", "failed", "pending", "rejected"]);

function jsonResponse(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Cache-Control": "no-store",
      "Content-Type": "application/json; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function parseMinorUnitsToZar(value: unknown, allowZero: boolean): number | null {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) return null;
  if (allowZero ? value < 0 : value <= 0) return null;
  return Number((value / 100).toFixed(2));
}

function parseIsoTimestamp(value: unknown): number | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

function parseYocoRefundObject(raw: unknown): ParsedYocoRefund | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;

  const id = typeof obj.id === "string" ? obj.id.trim() : "";
  const paymentId = typeof obj.payment_id === "string" ? obj.payment_id.trim() : "";
  const rawStatus = typeof obj.status === "string" ? obj.status.trim().toLowerCase() : "";
  const createdAt = typeof obj.created_at === "string" ? obj.created_at.trim() : "";
  const processedAt = typeof obj.processed_at === "string" && obj.processed_at.trim()
    ? obj.processed_at.trim()
    : null;
  const updatedAt = typeof obj.updated_at === "string" && obj.updated_at.trim()
    ? obj.updated_at.trim()
    : null;

  const totalAmount = obj.total_amount && typeof obj.total_amount === "object" && !Array.isArray(obj.total_amount)
    ? obj.total_amount as Record<string, unknown>
    : null;
  const amountMinor = totalAmount && typeof totalAmount.amount === "number" && Number.isSafeInteger(totalAmount.amount)
    ? totalAmount.amount
    : null;
  const amountZar = amountMinor !== null ? parseMinorUnitsToZar(amountMinor, false) : null;
  const moneyCurrency = totalAmount && typeof totalAmount.currency === "string"
    ? totalAmount.currency.trim().toUpperCase()
    : "";
  const topCurrency = typeof obj.currency === "string" ? obj.currency.trim().toUpperCase() : "";

  if (!id || !YOCO_REFUND_RESOURCE_ID_PATTERN.test(id) || !paymentId || !VALID_YOCO_REFUND_STATUSES.has(rawStatus as YocoRefundStatus)) {
    return null;
  }
  if (amountMinor === null || amountZar === null || !moneyCurrency) {
    return null;
  }
  if (topCurrency && topCurrency !== moneyCurrency) {
    return null;
  }
  if (!createdAt || parseIsoTimestamp(createdAt) === null) {
    return null;
  }
  if (processedAt !== null && parseIsoTimestamp(processedAt) === null) {
    return null;
  }

  return {
    id,
    paymentId,
    status: rawStatus as YocoRefundStatus,
    amountMinor,
    amountZar,
    currency: moneyCurrency,
    createdAt,
    processedAt,
    updatedAt,
  };
}

async function fetchJsonWithTimeout(
  fetcher: typeof fetch,
  url: string,
  headers: Record<string, string>,
): Promise<{ ok: true; status: number; data: Record<string, unknown> | null } | { ok: false; status: number }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetcher(url, { method: "GET", headers, signal: controller.signal });
    if (!res.ok) return { ok: false, status: res.status };
    const parsed = await res.json().catch(() => null);
    const data = parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null;
    return { ok: true, status: res.status, data };
  } catch {
    return { ok: false, status: 0 };
  } finally {
    clearTimeout(timeout);
  }
}

type ListRefundsResult =
  | { ok: true; refundsById: Map<string, ParsedYocoRefund> }
  | { ok: false; statusCode: string; note: string };

async function listAllYocoRefundsForPayment(
  fetcher: typeof fetch,
  refundsApiBase: string,
  yocoRefundsJwt: string,
  paymentId: string,
  windowStartMs: number,
  windowEndMs: number,
): Promise<ListRefundsResult> {
  if (!Number.isFinite(windowStartMs) || !Number.isFinite(windowEndMs) || windowStartMs > windowEndMs) {
    return {
      ok: false,
      statusCode: "invalid_refund_window",
      note: "Could not determine a valid date window to query Yoco List Refunds; refund remains unresolved.",
    };
  }

  const refundsById = new Map<string, ParsedYocoRefund>();
  let chunkStart = windowStartMs;
  let windowCount = 0;

  while (chunkStart <= windowEndMs) {
    windowCount += 1;
    if (windowCount > MAX_WINDOWS) {
      return {
        ok: false,
        statusCode: "list_refunds_window_limit_exceeded",
        note: "Refund history exceeded the maximum safe 30-day window scan depth; refund remains unresolved.",
      };
    }

    const chunkEnd = Math.min(chunkStart + WINDOW_DAYS_MS, windowEndMs);
    const gteIso = new Date(chunkStart).toISOString();
    const lteIso = new Date(chunkEnd).toISOString();

    let cursor: string | null = null;
    const seenCursors = new Set<string>();
    let pageCount = 0;

    while (true) {
      pageCount += 1;
      if (pageCount > MAX_PAGES_PER_WINDOW) {
        return {
          ok: false,
          statusCode: "list_refunds_pagination_incomplete",
          note: "Yoco List Refunds pagination exceeded the per-window safety limit before reaching the final page; refund remains unresolved.",
        };
      }

      const params = new URLSearchParams({
        created_at__gte: gteIso,
        created_at__lte: lteIso,
        limit: "100",
      });
      if (cursor) {
        params.set("cursor", cursor);
      }

      const listUrl = `${refundsApiBase}/v1/refunds/?${params.toString()}`;
      const pageFetch = await fetchJsonWithTimeout(fetcher, listUrl, {
        Authorization: `Bearer ${yocoRefundsJwt}`,
        Accept: "application/json",
      });

      if (!pageFetch.ok) {
        return {
          ok: false,
          statusCode: pageFetch.status === 0 ? "list_refunds_unreachable" : `list_refunds_http_${pageFetch.status}`,
          note: `Yoco List Refunds failed during refund verification (${pageFetch.status === 0 ? "timeout/network" : `HTTP ${pageFetch.status}`}); refund remains unresolved.`,
        };
      }

      const pageData = pageFetch.data;
      if (!pageData || !Array.isArray(pageData.data) || !("next_cursor" in pageData)) {
        return {
          ok: false,
          statusCode: "list_refunds_response_incomplete",
          note: "Yoco List Refunds response did not include required data and next_cursor fields; refund remains unresolved.",
        };
      }

      for (const rawItem of pageData.data) {
        const parsed = parseYocoRefundObject(rawItem);
        if (!parsed) {
          return {
            ok: false,
            statusCode: "list_refunds_item_incomplete",
            note: "Yoco List Refunds returned an incomplete refund object; refund remains unresolved.",
          };
        }
        if (parsed.paymentId === paymentId) {
          const existing = refundsById.get(parsed.id);
          if (existing && (existing.amountMinor !== parsed.amountMinor || existing.status !== parsed.status)) {
            return {
              ok: false,
              statusCode: "list_refunds_conflicting_duplicate",
              note: "Yoco List Refunds returned conflicting records for the same refund ID across pages; refund remains unresolved.",
            };
          }
          refundsById.set(parsed.id, parsed);
        }
      }

      const nextCursor = typeof pageData.next_cursor === "string" && pageData.next_cursor.trim()
        ? pageData.next_cursor.trim()
        : null;

      if (pageData.next_cursor !== null && nextCursor === null) {
        return {
          ok: false,
          statusCode: "list_refunds_invalid_cursor",
          note: "Yoco List Refunds returned an invalid next_cursor value; refund remains unresolved.",
        };
      }

      if (!nextCursor) {
        break;
      }

      if (seenCursors.has(nextCursor)) {
        return {
          ok: false,
          statusCode: "list_refunds_cursor_loop",
          note: "Yoco List Refunds returned a repeated pagination cursor; refund remains unresolved.",
        };
      }

      seenCursors.add(nextCursor);
      cursor = nextCursor;
    }

    if (chunkEnd >= windowEndMs) {
      break;
    }
    chunkStart = chunkEnd;
  }

  return { ok: true, refundsById };
}

function matchesTiming(item: ParsedYocoRefund, targetTimeMs: number | null): boolean {
  if (targetTimeMs === null) return true;
  const createdMs = parseIsoTimestamp(item.createdAt);
  const processedMs = parseIsoTimestamp(item.processedAt);
  const createdClose = createdMs !== null && Math.abs(createdMs - targetTimeMs) <= CANDIDATE_TIME_TOLERANCE_MS;
  const processedClose = processedMs !== null && Math.abs(processedMs - targetTimeMs) <= CANDIDATE_TIME_TOLERANCE_MS;
  return createdClose || processedClose;
}

export function createHandler(dependencies: RefundReconcileDependencies) {
  const fetcher = dependencies.fetcher ?? fetch;
  const now = dependencies.now ?? (() => Date.now());

  async function recordUnresolved(
    refundId: string,
    actorUserId: string,
    providerStatus: string,
    note: string,
    httpStatus: number,
    code: string,
  ): Promise<Response> {
    const res = await dependencies.rpc("cbbs_apply_provider_refund_reconciliation", {
      p_refund_id: refundId,
      p_actor_user_id: actorUserId,
      p_provider_outcome: "unresolved",
      p_provider_refund_status: providerStatus,
      p_note: note,
    });
    return jsonResponse(httpStatus, {
      code,
      status: "unresolved",
      limitation: note,
      result: res.data ?? null,
    });
  }

  return async (request: Request): Promise<Response> => {
    if (request.method !== "POST") {
      return jsonResponse(405, { code: "method_not_allowed" });
    }

    const ownerAuth = await dependencies.verifyOwnerAccess(request);
    if (!ownerAuth.ok) {
      return jsonResponse(ownerAuth.status, { code: ownerAuth.code });
    }

    let body: Record<string, unknown>;
    try {
      const parsed = await request.json();
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return jsonResponse(400, { code: "invalid_json" });
      }
      body = parsed as Record<string, unknown>;
    } catch {
      return jsonResponse(400, { code: "invalid_json" });
    }

    const refundId = typeof body.refundId === "string" ? body.refundId.trim() : "";
    if (!UUID_PATTERN.test(refundId)) {
      return jsonResponse(400, { code: "invalid_refund_id" });
    }

    const lookup = await dependencies.rpc("cbbs_get_refund_for_reconciliation", {
      p_refund_id: refundId,
    });
    if (lookup.error || !lookup.data || typeof lookup.data !== "object") {
      return jsonResponse(404, { code: "refund_not_found" });
    }

    const refund = lookup.data as RefundRecord;
    if (refund.status !== "pending_reconciliation" && refund.status !== "unresolved") {
      return jsonResponse(409, { code: "refund_already_resolved", status: refund.status });
    }

    if (refund.provider_name === "payfast") {
      return recordUnresolved(
        refund.refund_id,
        ownerAuth.userId,
        "api_unsupported",
        "PayFast does not expose an automated refund query API; refund remains unresolved and the obligation remains on hold.",
        501,
        "provider_api_unavailable",
      );
    }

    const yocoCheckoutSecret = dependencies.env("CBBS_YOCO_SECRET_KEY").trim();
    const yocoRefundsJwt = dependencies.env("CBBS_YOCO_REFUNDS_JWT").trim();
    const refundsApiBase = (dependencies.env("CBBS_YOCO_REFUNDS_API_BASE_URL").trim() || "https://api.yoco.com")
      .replace(/\/+$/, "");

    if (!yocoCheckoutSecret) {
      return recordUnresolved(
        refund.refund_id,
        ownerAuth.userId,
        "checkout_credentials_missing",
        "Yoco Checkout API credentials are not configured; refund remains unresolved and the obligation remains on hold.",
        503,
        "yoco_credentials_not_configured",
      );
    }

    // Step 1: Verify original checkout via documented GET /api/checkouts/:id
    const checkoutUrl = `https://payments.yoco.com/api/checkouts/${encodeURIComponent(refund.original_payment_reference)}`;
    const checkoutFetch = await fetchJsonWithTimeout(fetcher, checkoutUrl, {
      Authorization: `Bearer ${yocoCheckoutSecret}`,
      Accept: "application/json",
    });

    if (!checkoutFetch.ok) {
      return recordUnresolved(
        refund.refund_id,
        ownerAuth.userId,
        checkoutFetch.status === 0 ? "checkout_api_unreachable" : `checkout_http_${checkoutFetch.status}`,
        `Yoco Checkout API could not verify original checkout (${checkoutFetch.status === 0 ? "timeout/network" : `HTTP ${checkoutFetch.status}`}); refund remains unresolved.`,
        503,
        "provider_unreachable",
      );
    }

    const checkoutData = checkoutFetch.data;
    if (!checkoutData || typeof checkoutData.id !== "string" || typeof checkoutData.currency !== "string") {
      return recordUnresolved(
        refund.refund_id,
        ownerAuth.userId,
        "checkout_response_incomplete",
        "Yoco Checkout GET response did not contain complete checkout identity fields; refund remains unresolved.",
        502,
        "provider_response_incomplete",
      );
    }

    const checkoutAmountZar = parseMinorUnitsToZar(checkoutData.amount, false);
    if (
      checkoutData.id !== refund.original_payment_reference
      || checkoutData.currency.toUpperCase() !== "ZAR"
      || checkoutAmountZar !== Number(refund.original_payment_amount)
    ) {
      const note = "Yoco Checkout record conflicted with original payment ID, currency, or amount.";
      const res = await dependencies.rpc("cbbs_apply_provider_refund_reconciliation", {
        p_refund_id: refund.refund_id,
        p_actor_user_id: ownerAuth.userId,
        p_provider_outcome: "rejected",
        p_provider_refund_status: "checkout_identity_mismatch",
        p_note: note,
      });
      return jsonResponse(422, { code: "provider_identity_mismatch", status: "rejected", limitation: note, result: res.data ?? null });
    }

    const checkoutPaymentId = typeof checkoutData.paymentId === "string" && checkoutData.paymentId.trim()
      ? checkoutData.paymentId.trim()
      : null;

    if (!checkoutPaymentId) {
      return recordUnresolved(
        refund.refund_id,
        ownerAuth.userId,
        "checkout_payment_id_missing",
        "Yoco Checkout GET response did not include paymentId to link against the Refunds API; refund remains unresolved.",
        502,
        "provider_linkage_unavailable",
      );
    }

    if (!yocoRefundsJwt) {
      return recordUnresolved(
        refund.refund_id,
        ownerAuth.userId,
        "refunds_jwt_missing",
        "Yoco Refunds API JWT (business/orders:read scope) is not configured; refund remains unresolved and the obligation remains on hold.",
        503,
        "yoco_refunds_jwt_not_configured",
      );
    }

    // Step 2: Determine if we already have a valid Refunds API resource ID, or need to map via List Refunds.
    const storedRef = typeof refund.provider_refund_reference === "string"
      ? refund.provider_refund_reference.trim()
      : "";
    const hasValidResourceId = Boolean(storedRef && YOCO_REFUND_RESOURCE_ID_PATTERN.test(storedRef));

    const candidateStarts = [
      parseIsoTimestamp(refund.original_payment_completed_at),
      parseIsoTimestamp(refund.original_payment_created_at),
      parseIsoTimestamp(checkoutData.createdDate),
      parseIsoTimestamp(refund.provider_completed_at),
      parseIsoTimestamp(refund.refund_created_at),
    ].filter((value): value is number => value !== null);

    if (candidateStarts.length === 0) {
      return recordUnresolved(
        refund.refund_id,
        ownerAuth.userId,
        "refund_history_window_unknown",
        "Cannot determine original payment date for Yoco List Refunds scan; refund remains unresolved.",
        502,
        "provider_window_unavailable",
      );
    }

    const windowStartMs = Math.min(...candidateStarts) - 60 * 60 * 1000;
    const windowEndMs = Math.max(
      now() + 5 * 60 * 1000,
      parseIsoTimestamp(refund.provider_completed_at) ?? 0,
      parseIsoTimestamp(refund.refund_created_at) ?? 0,
    );

    const listResult = await listAllYocoRefundsForPayment(
      fetcher,
      refundsApiBase,
      yocoRefundsJwt,
      checkoutPaymentId,
      windowStartMs,
      windowEndMs,
    );

    if (!listResult.ok) {
      return recordUnresolved(
        refund.refund_id,
        ownerAuth.userId,
        listResult.statusCode,
        listResult.note,
        503,
        "provider_cumulative_verification_unavailable",
      );
    }

    let resolvedResourceId: string;

    if (hasValidResourceId) {
      resolvedResourceId = storedRef;
    } else {
      // Unambiguously map the webhook-ingested CBBS refund to a Yoco Refunds API resource ID
      // using payment_id, currency, amount, timing proximity, and excluding already-claimed IDs.
      const claimedIds = new Set(
        Array.isArray(refund.mapped_refund_references)
          ? refund.mapped_refund_references.filter((id): id is string => typeof id === "string" && id.trim().length > 0)
          : [],
      );
      const targetTimeMs = parseIsoTimestamp(refund.provider_completed_at) ?? parseIsoTimestamp(refund.refund_created_at);
      const candidates = Array.from(listResult.refundsById.values()).filter((item) =>
        !claimedIds.has(item.id)
        && item.paymentId === checkoutPaymentId
        && item.currency === "ZAR"
        && item.amountZar === Number(refund.refund_amount)
        && matchesTiming(item, targetTimeMs)
      );

      if (candidates.length === 0) {
        return recordUnresolved(
          refund.refund_id,
          ownerAuth.userId,
          "refund_resource_mapping_not_found",
          "No matching Yoco refund resource was found in List Refunds for this payment, amount, currency, and timeframe; refund remains unresolved and the obligation remains on hold.",
          202,
          "provider_refund_mapping_not_found",
        );
      }

      if (candidates.length > 1) {
        return recordUnresolved(
          refund.refund_id,
          ownerAuth.userId,
          "refund_resource_mapping_ambiguous",
          `Multiple (${candidates.length}) Yoco refund resources matched this payment, amount, and timeframe; cannot map unambiguously so refund remains unresolved and the obligation remains on hold.`,
          202,
          "provider_refund_mapping_ambiguous",
        );
      }

      resolvedResourceId = candidates[0].id;
    }

    // Step 3: Confirm the mapped resource directly via documented Fetch Refund (GET /v1/refunds/:refund_id)
    const refundUrl = `${refundsApiBase}/v1/refunds/${encodeURIComponent(resolvedResourceId)}`;
    const refundFetch = await fetchJsonWithTimeout(fetcher, refundUrl, {
      Authorization: `Bearer ${yocoRefundsJwt}`,
      Accept: "application/json",
    });

    if (!refundFetch.ok) {
      return recordUnresolved(
        refund.refund_id,
        ownerAuth.userId,
        refundFetch.status === 0 ? "refunds_api_unreachable" : `refunds_http_${refundFetch.status}`,
        `Yoco Fetch Refund did not return a verifiable refund record (${refundFetch.status === 0 ? "timeout/network" : `HTTP ${refundFetch.status}`}); refund remains unresolved and the obligation remains on hold.`,
        503,
        "provider_refund_lookup_unavailable",
      );
    }

    const parsedRefund = parseYocoRefundObject(refundFetch.data);
    if (!parsedRefund) {
      return recordUnresolved(
        refund.refund_id,
        ownerAuth.userId,
        "refund_response_incomplete",
        "Yoco Fetch Refund response was missing required documented fields (id, payment_id, status, total_amount, or created_at); refund remains unresolved.",
        502,
        "provider_response_incomplete",
      );
    }

    if (parsedRefund.id !== resolvedResourceId || parsedRefund.paymentId !== checkoutPaymentId) {
      const note = "Yoco Fetch Refund record did not match the refund resource ID or original checkout payment_id.";
      const res = await dependencies.rpc("cbbs_apply_provider_refund_reconciliation", {
        p_refund_id: refund.refund_id,
        p_actor_user_id: ownerAuth.userId,
        p_provider_outcome: "rejected",
        p_provider_refund_status: "refund_identity_mismatch",
        p_note: note,
      });
      return jsonResponse(422, { code: "provider_identity_mismatch", status: "rejected", limitation: note, result: res.data ?? null });
    }

    if (parsedRefund.currency !== "ZAR") {
      const note = `Yoco Fetch Refund currency (${parsedRefund.currency}) did not match ZAR.`;
      const res = await dependencies.rpc("cbbs_apply_provider_refund_reconciliation", {
        p_refund_id: refund.refund_id,
        p_actor_user_id: ownerAuth.userId,
        p_provider_outcome: "rejected",
        p_provider_refund_status: "currency_mismatch",
        p_note: note,
      });
      return jsonResponse(422, { code: "provider_currency_mismatch", status: "rejected", limitation: note, result: res.data ?? null });
    }

    if (parsedRefund.amountZar !== Number(refund.refund_amount)) {
      const note = `Yoco Fetch Refund amount (R${parsedRefund.amountZar.toFixed(2)}) conflicts with recorded refund amount (R${Number(refund.refund_amount).toFixed(2)}).`;
      const res = await dependencies.rpc("cbbs_apply_provider_refund_reconciliation", {
        p_refund_id: refund.refund_id,
        p_actor_user_id: ownerAuth.userId,
        p_provider_outcome: "rejected",
        p_provider_refund_status: "amount_mismatch",
        p_note: note,
      });
      return jsonResponse(422, { code: "provider_amount_mismatch", status: "rejected", limitation: note, result: res.data ?? null });
    }

    // Step 4: Conservative provider status mapping
    if (parsedRefund.status === "pending") {
      return recordUnresolved(
        refund.refund_id,
        ownerAuth.userId,
        "pending",
        "Yoco Fetch Refund reports status 'pending'; refund remains unresolved and the obligation remains on hold until settled.",
        202,
        "refund_pending",
      );
    }

    if (parsedRefund.status === "failed") {
      const note = "Yoco Fetch Refund conclusively confirmed this refund failed.";
      const res = await dependencies.rpc("cbbs_apply_provider_refund_reconciliation", {
        p_refund_id: refund.refund_id,
        p_actor_user_id: ownerAuth.userId,
        p_provider_outcome: "verified_failed",
        p_provider_refund_status: "failed",
        p_verified_refund_resource_id: parsedRefund.id,
        p_note: note,
      });
      return jsonResponse(200, { ok: true, status: "failed", limitation: note, result: res.data ?? null });
    }

    if (parsedRefund.status === "rejected") {
      const note = "Yoco Fetch Refund conclusively confirmed this refund was rejected by the provider.";
      const res = await dependencies.rpc("cbbs_apply_provider_refund_reconciliation", {
        p_refund_id: refund.refund_id,
        p_actor_user_id: ownerAuth.userId,
        p_provider_outcome: "rejected",
        p_provider_refund_status: "rejected",
        p_verified_refund_resource_id: parsedRefund.id,
        p_note: note,
      });
      return jsonResponse(200, { ok: true, status: "rejected", limitation: note, result: res.data ?? null });
    }

    if (!parsedRefund.processedAt) {
      return recordUnresolved(
        refund.refund_id,
        ownerAuth.userId,
        "approved_without_processed_at",
        "Yoco Fetch Refund returned status 'approved' without a processed_at settlement timestamp; refund remains unresolved until settlement is confirmed.",
        202,
        "refund_settlement_incomplete",
      );
    }

    // Step 5: Verify target is present in List Refunds and compute complete cumulative approved total.
    const targetInList = listResult.refundsById.get(parsedRefund.id);
    if (
      !targetInList
      || targetInList.status !== "approved"
      || targetInList.amountMinor !== parsedRefund.amountMinor
      || targetInList.currency !== "ZAR"
    ) {
      return recordUnresolved(
        refund.refund_id,
        ownerAuth.userId,
        "list_refunds_target_missing",
        "Yoco List Refunds did not independently confirm the target approved refund across the scanned history; refund remains unresolved.",
        502,
        "provider_cumulative_verification_incomplete",
      );
    }

    let approvedMinorSum = 0;
    for (const item of listResult.refundsById.values()) {
      if (item.currency !== "ZAR") {
        return recordUnresolved(
          refund.refund_id,
          ownerAuth.userId,
          "list_refunds_currency_mismatch",
          "Yoco List Refunds returned a non-ZAR refund for this payment; refund remains unresolved.",
          502,
          "provider_cumulative_verification_incomplete",
        );
      }
      if (item.status === "pending") {
        return recordUnresolved(
          refund.refund_id,
          ownerAuth.userId,
          "sibling_refund_pending",
          "Another refund on this payment is still pending at Yoco; cumulative balance cannot be finalized and refund remains unresolved.",
          202,
          "provider_sibling_refund_pending",
        );
      }
      if (item.status === "approved") {
        if (!item.processedAt) {
          return recordUnresolved(
            refund.refund_id,
            ownerAuth.userId,
            "sibling_refund_unprocessed",
            "An approved refund on this payment is missing processed_at settlement evidence; refund remains unresolved.",
            202,
            "provider_cumulative_verification_incomplete",
          );
        }
        approvedMinorSum += item.amountMinor;
      }
    }

    const providerCumulativeApprovedZar = Number((approvedMinorSum / 100).toFixed(2));
    const expectedLedgerCumulativeZar = Number(
      (Number(refund.cumulative_succeeded_refunds) + Number(refund.refund_amount)).toFixed(2),
    );
    const providerRemainingRefundableZar = Number(
      (Number(refund.original_payment_amount) - providerCumulativeApprovedZar).toFixed(2),
    );

    if (
      providerRemainingRefundableZar < 0
      || providerCumulativeApprovedZar !== expectedLedgerCumulativeZar
    ) {
      return recordUnresolved(
        refund.refund_id,
        ownerAuth.userId,
        "cumulative_ledger_mismatch",
        `Yoco List Refunds cumulative approved total (R${providerCumulativeApprovedZar.toFixed(2)}) does not match expected CBBS ledger total (R${expectedLedgerCumulativeZar.toFixed(2)}); refund remains unresolved and the obligation remains on hold.`,
        202,
        "provider_cumulative_mismatch",
      );
    }

    const applyRes = await dependencies.rpc("cbbs_apply_provider_refund_reconciliation", {
      p_refund_id: refund.refund_id,
      p_actor_user_id: ownerAuth.userId,
      p_provider_outcome: "verified_succeeded",
      p_provider_refund_status: "approved",
      p_verified_refund_amount: parsedRefund.amountZar,
      p_verified_refundable_amount: providerRemainingRefundableZar,
      p_provider_completed_at: parsedRefund.processedAt,
      p_verified_refund_resource_id: parsedRefund.id,
      p_note: `Independently verified via Yoco Checkout GET, List Refunds, and Fetch Refund (resource ${parsedRefund.id}; ${listResult.refundsById.size} refund record(s) matched for payment ${checkoutPaymentId}).`,
    });

    if (applyRes.error) {
      return jsonResponse(422, {
        code: "reconciliation_apply_failed",
        message: applyRes.error.message ?? "Could not apply refund reconciliation.",
      });
    }

    return jsonResponse(200, {
      ok: true,
      status: "succeeded",
      limitation: `Verified approved via Yoco List Refunds and Fetch Refund (resource ${parsedRefund.id}; remaining refundable balance R${providerRemainingRefundableZar.toFixed(2)}).`,
      result: applyRes.data,
    });
  };
}
