// Server-side owner AAL2 refund reconciliation handler.
// Uses documented provider APIs with proper auth scopes:
// - Yoco Checkout GET (GET https://payments.yoco.com/api/checkouts/:id, Checkout secret key)
//   verifies original checkout id, currency, amount, and paymentId.
//   NOTE: Yoco's documented Get Checkout response does NOT return refunds[] or refundableAmount.
// - Yoco Refunds API (GET https://api.yoco.com/v1/refunds/:refund_id, separate OAuth/JWT with
//   business/orders:read scope via CBBS_YOCO_REFUNDS_JWT) verifies refund id, status, amount,
//   currency, and linkage to checkoutId / paymentId.
// - Any missing credentials, unsupported API, 404/401/403/5xx, or absent required fields MUST
//   remain 'unresolved' so the obligation reconciliation hold is NEVER prematurely released.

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
  verifyOwnerAal2: (request: Request) => Promise<OwnerAuthResult>;
  rpc: (name: RpcName, args: Record<string, unknown>) => Promise<RpcResult>;
  fetcher?: typeof fetch;
};

type RefundRecord = {
  refund_id: string;
  payment_transaction_id: string;
  provider_name: "yoco" | "payfast";
  provider_refund_reference: string;
  original_payment_reference: string;
  original_payment_amount: number;
  cumulative_succeeded_refunds: number;
  refund_amount: number;
  currency: string;
  status: string;
  reported_refundable_amount: number | null;
};

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TIMEOUT_MS = 12_000;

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

export function createHandler(dependencies: RefundReconcileDependencies) {
  const fetcher = dependencies.fetcher ?? fetch;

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

    const ownerAuth = await dependencies.verifyOwnerAal2(request);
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

    // PayFast has no automated refund query API.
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

    // Yoco requires BOTH:
    // 1. Checkout API secret key (CBBS_YOCO_SECRET_KEY) to verify the original checkout resource.
    // 2. Separate Refunds API JWT with business/orders:read scope (CBBS_YOCO_REFUNDS_JWT) to query
    //    GET /v1/refunds/:refund_id. Checkout secret keys do NOT authorize the Refunds API.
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

    // Step 1: Verify original checkout record via documented GET /api/checkouts/:id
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
      const res = await dependencies.rpc("cbbs_apply_provider_refund_reconciliation", {
        p_refund_id: refund.refund_id,
        p_actor_user_id: ownerAuth.userId,
        p_provider_outcome: "rejected",
        p_provider_refund_status: "checkout_identity_mismatch",
        p_note: "Yoco Checkout record conflicted with original payment ID, currency, or amount.",
      });
      return jsonResponse(422, { code: "provider_identity_mismatch", status: "rejected", result: res.data ?? null });
    }

    const checkoutPaymentId = typeof checkoutData.paymentId === "string" && checkoutData.paymentId.trim()
      ? checkoutData.paymentId.trim()
      : null;

    // Step 2: Query Yoco's separate Refunds API (GET /v1/refunds/:refund_id) using business/orders:read JWT.
    // Note: Documented Checkout GET response does not include refunds[] or refundableAmount.
    if (!yocoRefundsJwt) {
      return recordUnresolved(
        refund.refund_id,
        ownerAuth.userId,
        "refunds_jwt_missing",
        "Yoco Refunds API JWT (business/orders:read scope) is not configured. Get Checkout does not expose refund records; refund remains unresolved and the obligation remains on hold.",
        503,
        "yoco_refunds_jwt_not_configured",
      );
    }

    const refundUrl = `${refundsApiBase}/v1/refunds/${encodeURIComponent(refund.provider_refund_reference)}`;
    const refundFetch = await fetchJsonWithTimeout(fetcher, refundUrl, {
      Authorization: `Bearer ${yocoRefundsJwt}`,
      Accept: "application/json",
    });

    if (!refundFetch.ok) {
      // Missing/unreturned refund (404), auth failure (401/403), or transient failure MUST stay unresolved, NEVER rejected.
      return recordUnresolved(
        refund.refund_id,
        ownerAuth.userId,
        refundFetch.status === 0 ? "refunds_api_unreachable" : `refunds_http_${refundFetch.status}`,
        `Yoco Refunds API did not return a verifiable refund record (${refundFetch.status === 0 ? "timeout/network" : `HTTP ${refundFetch.status}`}); refund remains unresolved and the obligation remains on hold.`,
        503,
        "provider_refund_lookup_unavailable",
      );
    }

    const refundData = refundFetch.data;
    if (!refundData || typeof refundData.id !== "string" || typeof refundData.status !== "string") {
      return recordUnresolved(
        refund.refund_id,
        ownerAuth.userId,
        "refund_response_incomplete",
        "Yoco Refunds API response was missing required refund fields; refund remains unresolved.",
        502,
        "provider_response_incomplete",
      );
    }

    // Verify refund identity and linkage to the original checkout / payment.
    const linkedCheckoutId = typeof refundData.checkoutId === "string" ? refundData.checkoutId.trim() : "";
    const linkedPaymentId = typeof refundData.paymentId === "string" ? refundData.paymentId.trim() : "";
    const hasLinkageField = Boolean(linkedCheckoutId || linkedPaymentId);
    const linkageMatches = (linkedCheckoutId && linkedCheckoutId === refund.original_payment_reference)
      || (linkedPaymentId && checkoutPaymentId !== null && linkedPaymentId === checkoutPaymentId);

    if (!hasLinkageField) {
      return recordUnresolved(
        refund.refund_id,
        ownerAuth.userId,
        "refund_linkage_absent",
        "Yoco Refunds API response did not include checkoutId or paymentId linkage; refund remains unresolved.",
        502,
        "provider_linkage_unavailable",
      );
    }

    if (refundData.id !== refund.provider_refund_reference || !linkageMatches) {
      const res = await dependencies.rpc("cbbs_apply_provider_refund_reconciliation", {
        p_refund_id: refund.refund_id,
        p_actor_user_id: ownerAuth.userId,
        p_provider_outcome: "rejected",
        p_provider_refund_status: "refund_identity_mismatch",
        p_note: "Yoco Refunds API record did not match the refund reference or original checkout/payment identity.",
      });
      return jsonResponse(422, { code: "provider_identity_mismatch", status: "rejected", result: res.data ?? null });
    }

    const providerStatus = refundData.status.trim().toLowerCase();
    const providerCurrency = typeof refundData.currency === "string" ? refundData.currency.trim().toUpperCase() : "";
    const verifiedRefundZar = parseMinorUnitsToZar(refundData.amount, false);
    const completedAt = typeof refundData.createdAt === "string" ? refundData.createdAt : null;

    if (providerStatus === "failed") {
      const res = await dependencies.rpc("cbbs_apply_provider_refund_reconciliation", {
        p_refund_id: refund.refund_id,
        p_actor_user_id: ownerAuth.userId,
        p_provider_outcome: "verified_failed",
        p_provider_refund_status: "failed",
        p_note: "Yoco Refunds API conclusively confirmed this refund failed.",
      });
      return jsonResponse(200, { ok: true, status: "failed", result: res.data ?? null });
    }

    if (providerStatus !== "succeeded") {
      return recordUnresolved(
        refund.refund_id,
        ownerAuth.userId,
        providerStatus || "unknown",
        `Yoco Refunds API status '${providerStatus || "unknown"}' is not settled; refund remains unresolved and the obligation remains on hold.`,
        202,
        "refund_not_settled",
      );
    }

    if (providerCurrency !== "ZAR" || verifiedRefundZar === null) {
      return recordUnresolved(
        refund.refund_id,
        ownerAuth.userId,
        "refund_amount_or_currency_missing",
        "Yoco Refunds API response did not provide a valid ZAR refund amount; refund remains unresolved.",
        502,
        "provider_response_incomplete",
      );
    }

    const expectedRemaining = Number(
      (Number(refund.original_payment_amount) - (Number(refund.cumulative_succeeded_refunds) + Number(refund.refund_amount))).toFixed(2),
    );

    if (verifiedRefundZar !== Number(refund.refund_amount) || expectedRemaining < 0) {
      const note = `Yoco Refunds API amount (R${verifiedRefundZar.toFixed(2)}) conflicts with recorded refund amount (R${Number(refund.refund_amount).toFixed(2)}) or exceeds payment total.`;
      const res = await dependencies.rpc("cbbs_apply_provider_refund_reconciliation", {
        p_refund_id: refund.refund_id,
        p_actor_user_id: ownerAuth.userId,
        p_provider_outcome: "rejected",
        p_provider_refund_status: "amount_mismatch",
        p_note: note,
      });
      return jsonResponse(422, { code: "provider_balance_mismatch", status: "rejected", limitation: note, result: res.data ?? null });
    }

    // Verify cumulative refundable balance:
    // If Refunds API provides refundableAmount, verify it matches expectedRemaining.
    // If Refunds API omits refundableAmount, we cannot resolve a prior webhook refundableAmount discrepancy
    // without conclusive cumulative balance evidence — keep unresolved rather than guessing!
    const apiRefundableZar = refundData.refundableAmount !== undefined && refundData.refundableAmount !== null
      ? parseMinorUnitsToZar(refundData.refundableAmount, true)
      : null;

    if (apiRefundableZar !== null && apiRefundableZar !== expectedRemaining) {
      const note = `Yoco Refunds API refundableAmount (R${apiRefundableZar.toFixed(2)}) conflicts with expected remaining balance (R${expectedRemaining.toFixed(2)}).`;
      const res = await dependencies.rpc("cbbs_apply_provider_refund_reconciliation", {
        p_refund_id: refund.refund_id,
        p_actor_user_id: ownerAuth.userId,
        p_provider_outcome: "rejected",
        p_provider_refund_status: "refundable_balance_mismatch",
        p_note: note,
      });
      return jsonResponse(422, { code: "provider_balance_mismatch", status: "rejected", limitation: note, result: res.data ?? null });
    }

    if (
      apiRefundableZar === null
      && refund.reported_refundable_amount !== null
      && Number(refund.reported_refundable_amount) !== expectedRemaining
    ) {
      return recordUnresolved(
        refund.refund_id,
        ownerAuth.userId,
        "refundable_balance_unverified",
        "Yoco Refunds API confirmed refund status/amount but did not return cumulative refundableAmount to resolve the webhook balance discrepancy; refund remains unresolved and the obligation remains on hold.",
        202,
        "provider_balance_unverified",
      );
    }

    const applyRes = await dependencies.rpc("cbbs_apply_provider_refund_reconciliation", {
      p_refund_id: refund.refund_id,
      p_actor_user_id: ownerAuth.userId,
      p_provider_outcome: "verified_succeeded",
      p_provider_refund_status: "succeeded",
      p_verified_refund_amount: verifiedRefundZar,
      p_verified_refundable_amount: apiRefundableZar ?? expectedRemaining,
      p_provider_completed_at: completedAt,
      p_note: "Independently verified against Yoco Checkout GET and Refunds API (business/orders:read).",
    });

    if (applyRes.error) {
      return jsonResponse(422, {
        code: "reconciliation_apply_failed",
        message: applyRes.error.message ?? "Could not apply refund reconciliation.",
      });
    }

    return jsonResponse(200, { ok: true, status: "succeeded", result: applyRes.data });
  };
}
