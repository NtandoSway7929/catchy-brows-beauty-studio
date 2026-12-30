import { buildPayFastSignature } from "../cbbs-payment-checkout/payfast.ts";

export type RpcName = "cbbs_record_verified_payment_provider_event";

export type RpcResult = {
  data: unknown;
  error: { message?: string; code?: string } | null;
};

export type PayFastItnDependencies = {
  env: (name: string) => string;
  rpc: (name: RpcName, args: Record<string, unknown>) => Promise<RpcResult>;
  fetcher?: typeof fetch;
};

const MAX_BODY_BYTES = 32 * 1024;
const TIMEOUT_MS = 10_000;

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

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function constantTimeEquals(a: string, b: string): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export function createHandler(dependencies: PayFastItnDependencies) {
  const fetcher = dependencies.fetcher ?? fetch;

  return async (request: Request): Promise<Response> => {
    if (request.method !== "POST") {
      return jsonResponse(405, { code: "method_not_allowed" });
    }

    const expectedMerchantId = dependencies.env("CBBS_PAYFAST_MERCHANT_ID").trim();
    const passphrase = dependencies.env("CBBS_PAYFAST_PASSPHRASE").trim();
    const mode = dependencies.env("CBBS_PAYFAST_MODE").trim().toLowerCase() === "live" ? "live" : "sandbox";

    if (!expectedMerchantId) {
      return jsonResponse(503, { code: "payfast_not_configured" });
    }

    const rawBody = await request.text();
    if (!rawBody || rawBody.length > MAX_BODY_BYTES) {
      return jsonResponse(400, { code: "invalid_payload_size" });
    }

    const params = new URLSearchParams(rawBody);
    const orderedPairs: Array<[string, string]> = [];
    for (const [k, v] of params.entries()) {
      orderedPairs.push([k, v]);
    }

    const suppliedSignature = (params.get("signature") ?? "").trim().toLowerCase();
    const expectedSignature = buildPayFastSignature(orderedPairs, passphrase).toLowerCase();
    if (!constantTimeEquals(suppliedSignature, expectedSignature)) {
      return jsonResponse(401, { code: "invalid_signature" });
    }

    const merchantId = (params.get("merchant_id") ?? "").trim();
    if (!constantTimeEquals(merchantId, expectedMerchantId)) {
      return jsonResponse(403, { code: "merchant_mismatch" });
    }

    // PayFast server-to-server ITN validation
    const validateUrl = mode === "live"
      ? "https://www.payfast.co.za/eng/query/validate"
      : "https://sandbox.payfast.co.za/eng/query/validate";

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
    let validationText = "";
    try {
      const validateRes = await fetcher(validateUrl, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: rawBody,
        signal: controller.signal,
      });
      if (!validateRes.ok) {
        return jsonResponse(502, { code: "payfast_validation_unavailable" });
      }
      validationText = (await validateRes.text()).trim();
    } catch {
      return jsonResponse(502, { code: "payfast_validation_timeout" });
    } finally {
      clearTimeout(timeout);
    }

    if (validationText !== "VALID") {
      return jsonResponse(401, { code: "payfast_validation_rejected" });
    }

    const paymentStatus = (params.get("payment_status") ?? "").trim().toUpperCase();
    const pfPaymentId = (params.get("pf_payment_id") ?? "").trim();
    const mPaymentId = (params.get("m_payment_id") ?? "").trim();
    const amountGross = Number(params.get("amount_gross") ?? "");

    if (!pfPaymentId || !mPaymentId || !Number.isFinite(amountGross) || amountGross <= 0) {
      return jsonResponse(400, { code: "incomplete_itn_fields" });
    }

    const payloadSha256 = await sha256Hex(rawBody);
    const eventKey = `${pfPaymentId}:${paymentStatus}`;

    const rpcResult = await dependencies.rpc("cbbs_record_verified_payment_provider_event", {
      p_provider_name: "payfast",
      p_provider_event_key: eventKey,
      p_provider_transaction_reference: mPaymentId,
      p_event_type: paymentStatus,
      p_payload_sha256: payloadSha256,
      p_verified_amount: Number(amountGross.toFixed(2)),
      p_verified_currency: "ZAR",
      p_verified_completed_at: new Date().toISOString(),
    });

    if (rpcResult.error) {
      return jsonResponse(500, { code: "reconciliation_failed" });
    }

    return jsonResponse(200, { ok: true, result: rpcResult.data });
  };
}
