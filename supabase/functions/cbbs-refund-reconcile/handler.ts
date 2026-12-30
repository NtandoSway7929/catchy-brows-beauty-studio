// Server-side owner AAL2 refund reconciliation handler.
// Verifies refund status, original payment identity, amount and cumulative
// refundable balance against the payment provider server-side.
// Never exposes provider credentials to the browser and never fabricates success.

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

export function createHandler(dependencies: RefundReconcileDependencies) {
  const fetcher = dependencies.fetcher ?? fetch;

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

    // Only refundId is accepted from the caller; amounts and references come strictly from DB + provider.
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

    // PayFast does not offer an automated refund-verification API.
    if (refund.provider_name === "payfast") {
      const note = "PayFast does not expose an automated refund query API; refund remains unresolved until independently verified.";
      const res = await dependencies.rpc("cbbs_apply_provider_refund_reconciliation", {
        p_refund_id: refund.refund_id,
        p_actor_user_id: ownerAuth.userId,
        p_provider_outcome: "unresolved",
        p_provider_refund_status: "api_unsupported",
        p_note: note,
      });
      return jsonResponse(501, {
        code: "provider_api_unavailable",
        status: "unresolved",
        limitation: note,
        result: res.data ?? null,
      });
    }

    // Yoco server-side verification
    const yocoSecret = dependencies.env("CBBS_YOCO_SECRET_KEY").trim();
    if (!yocoSecret) {
      const note = "Yoco server credentials are not configured; refund remains unresolved.";
      const res = await dependencies.rpc("cbbs_apply_provider_refund_reconciliation", {
        p_refund_id: refund.refund_id,
        p_actor_user_id: ownerAuth.userId,
        p_provider_outcome: "unresolved",
        p_provider_refund_status: "credentials_missing",
        p_note: note,
      });
      return jsonResponse(503, {
        code: "yoco_credentials_not_configured",
        status: "unresolved",
        limitation: note,
        result: res.data ?? null,
      });
    }

    const endpoint = `https://payments.yoco.com/api/checkouts/${encodeURIComponent(refund.original_payment_reference)}`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
    let providerRes: Response;
    try {
      providerRes = await fetcher(endpoint, {
        method: "GET",
        headers: { Authorization: `Bearer ${yocoSecret}`, Accept: "application/json" },
        signal: controller.signal,
      });
    } catch {
      const note = "Yoco API timed out or was unreachable during refund reconciliation; refund remains unresolved.";
      const res = await dependencies.rpc("cbbs_apply_provider_refund_reconciliation", {
        p_refund_id: refund.refund_id,
        p_actor_user_id: ownerAuth.userId,
        p_provider_outcome: "unresolved",
        p_provider_refund_status: "provider_unreachable",
        p_note: note,
      });
      return jsonResponse(503, {
        code: "provider_unreachable",
        status: "unresolved",
        limitation: note,
        result: res.data ?? null,
      });
    } finally {
      clearTimeout(timeout);
    }

    if (!providerRes.ok) {
      const note = `Yoco API returned HTTP ${providerRes.status} during refund verification; refund remains unresolved.`;
      const res = await dependencies.rpc("cbbs_apply_provider_refund_reconciliation", {
        p_refund_id: refund.refund_id,
        p_actor_user_id: ownerAuth.userId,
        p_provider_outcome: "unresolved",
        p_provider_refund_status: `http_${providerRes.status}`,
        p_note: note,
      });
      return jsonResponse(502, {
        code: "provider_verification_failed",
        status: "unresolved",
        limitation: note,
        result: res.data ?? null,
      });
    }

    const providerData = await providerRes.json().catch(() => null) as Record<string, unknown> | null;
    if (!providerData || providerData.id !== refund.original_payment_reference || providerData.currency !== "ZAR") {
      const res = await dependencies.rpc("cbbs_apply_provider_refund_reconciliation", {
        p_refund_id: refund.refund_id,
        p_actor_user_id: ownerAuth.userId,
        p_provider_outcome: "rejected",
        p_provider_refund_status: "identity_mismatch",
        p_note: "Provider checkout record did not match original payment identity or currency.",
      });
      return jsonResponse(422, { code: "provider_identity_mismatch", status: "rejected", result: res.data ?? null });
    }

    const refundsList = Array.isArray(providerData.refunds) ? providerData.refunds : [];
    const matchedRefund = refundsList.find((item) =>
      item && typeof item === "object" && (item as Record<string, unknown>).id === refund.provider_refund_reference
    ) as Record<string, unknown> | undefined;

    if (!matchedRefund) {
      const res = await dependencies.rpc("cbbs_apply_provider_refund_reconciliation", {
        p_refund_id: refund.refund_id,
        p_actor_user_id: ownerAuth.userId,
        p_provider_outcome: "rejected",
        p_provider_refund_status: "refund_not_found_at_provider",
        p_note: "Refund reference was not found on the provider checkout record.",
      });
      return jsonResponse(422, { code: "refund_not_found_at_provider", status: "rejected", result: res.data ?? null });
    }

    const providerRefundStatus = typeof matchedRefund.status === "string"
      ? matchedRefund.status.trim().toLowerCase()
      : "";
    const verifiedRefundZar = parseMinorUnitsToZar(matchedRefund.amount, false);
    const verifiedRefundableZar = parseMinorUnitsToZar(providerData.refundableAmount, true);
    const completedAt = typeof matchedRefund.completedAt === "string" ? matchedRefund.completedAt : null;

    if (providerRefundStatus === "failed") {
      const res = await dependencies.rpc("cbbs_apply_provider_refund_reconciliation", {
        p_refund_id: refund.refund_id,
        p_actor_user_id: ownerAuth.userId,
        p_provider_outcome: "verified_failed",
        p_provider_refund_status: "failed",
        p_note: "Yoco API confirmed this refund failed.",
      });
      return jsonResponse(200, { ok: true, status: "failed", result: res.data ?? null });
    }

    if (providerRefundStatus !== "succeeded" || verifiedRefundZar === null || verifiedRefundableZar === null) {
      const note = `Yoco refund status '${providerRefundStatus || "unknown"}' is not conclusively settled; refund remains unresolved.`;
      const res = await dependencies.rpc("cbbs_apply_provider_refund_reconciliation", {
        p_refund_id: refund.refund_id,
        p_actor_user_id: ownerAuth.userId,
        p_provider_outcome: "unresolved",
        p_provider_refund_status: providerRefundStatus || "unknown",
        p_note: note,
      });
      return jsonResponse(202, { ok: false, status: "unresolved", limitation: note, result: res.data ?? null });
    }

    const expectedRemaining = Number(
      (Number(refund.original_payment_amount) - (Number(refund.cumulative_succeeded_refunds) + Number(refund.refund_amount))).toFixed(2),
    );
    if (verifiedRefundZar !== Number(refund.refund_amount) || verifiedRefundableZar !== expectedRemaining) {
      const note = `Yoco API values (refund=${verifiedRefundZar}, refundable=${verifiedRefundableZar}) conflict with expected ledger values (refund=${refund.refund_amount}, expected_remaining=${expectedRemaining}).`;
      const res = await dependencies.rpc("cbbs_apply_provider_refund_reconciliation", {
        p_refund_id: refund.refund_id,
        p_actor_user_id: ownerAuth.userId,
        p_provider_outcome: "rejected",
        p_provider_refund_status: "amount_mismatch",
        p_note: note,
      });
      return jsonResponse(422, { code: "provider_balance_mismatch", status: "rejected", limitation: note, result: res.data ?? null });
    }

    const applyRes = await dependencies.rpc("cbbs_apply_provider_refund_reconciliation", {
      p_refund_id: refund.refund_id,
      p_actor_user_id: ownerAuth.userId,
      p_provider_outcome: "verified_succeeded",
      p_provider_refund_status: "succeeded",
      p_verified_refund_amount: verifiedRefundZar,
      p_verified_refundable_amount: verifiedRefundableZar,
      p_provider_completed_at: completedAt,
      p_note: "Independently verified against Yoco Checkout API.",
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
