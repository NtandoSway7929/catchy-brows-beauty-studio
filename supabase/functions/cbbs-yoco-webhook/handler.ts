// Yoco Checkout API Webhook handler.
// Verifies official Svix-format HMAC-SHA256 signature headers:
// webhook-id, webhook-timestamp, webhook-signature (v1,<base64>).
// Supports payment.* events and refund.succeeded / refund.failed events.
//
// IMPORTANT: Yoco's documented full and partial refund webhooks put the same
// evt_... identifier in both top-level event.id and nested payload.id, and do NOT
// expose the separate Refunds API resource ID (^[A-Za-z0-9:-]+$).
// We therefore:
// - Use webhook-id (Svix header) as p_provider_event_key for delivery idempotency.
// - Persist event.id / payload.id as p_provider_event_reference for auditability.
// - Leave p_provider_refund_reference as NULL until independently mapped via Yoco's
//   documented List Refunds + Fetch Refund APIs during server-side reconciliation.

export type RpcName =
  | "cbbs_record_verified_payment_provider_event"
  | "cbbs_record_payment_refund_event";

export type RpcResult = {
  data: unknown;
  error: { message?: string; code?: string } | null;
};

export type YocoWebhookDependencies = {
  env: (name: string) => string;
  rpc: (name: RpcName, args: Record<string, unknown>) => Promise<RpcResult>;
  now?: () => number;
};

const MAX_BODY_BYTES = 64 * 1024;
const REPLAY_WINDOW_SECONDS = 180;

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

function decodeBase64(value: string): Uint8Array {
  const binary = atob(value);
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

function encodeBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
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

export async function signYocoWebhookPayload(
  secret: string,
  webhookId: string,
  webhookTimestamp: string,
  rawBody: string,
): Promise<string> {
  const rawSecret = secret.startsWith("whsec_") ? secret.slice("whsec_".length) : secret;
  const keyBytes = decodeBase64(rawSecret);
  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes.buffer as ArrayBuffer,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signedContent = `${webhookId}.${webhookTimestamp}.${rawBody}`;
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(signedContent));
  return `v1,${encodeBase64(new Uint8Array(sig))}`;
}

function parseMinorUnitsToZar(value: unknown, allowZero: boolean): number | null {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) return null;
  if (allowZero ? value < 0 : value <= 0) return null;
  return Number((value / 100).toFixed(2));
}

export function createHandler(dependencies: YocoWebhookDependencies) {
  const now = dependencies.now ?? (() => Date.now());

  return async (request: Request): Promise<Response> => {
    if (request.method !== "POST") {
      return jsonResponse(405, { code: "method_not_allowed" });
    }

    const webhookSecret = dependencies.env("CBBS_YOCO_WEBHOOK_SECRET").trim();
    if (!webhookSecret) {
      return jsonResponse(503, { code: "yoco_webhook_not_configured" });
    }

    const webhookId = request.headers.get("webhook-id")?.trim() ?? "";
    const webhookTimestamp = request.headers.get("webhook-timestamp")?.trim() ?? "";
    const webhookSignatureHeader = request.headers.get("webhook-signature")?.trim() ?? "";

    if (!webhookId || !webhookTimestamp || !webhookSignatureHeader) {
      return jsonResponse(401, { code: "missing_webhook_headers" });
    }

    const tsSeconds = Number(webhookTimestamp);
    const nowSeconds = Math.floor(now() / 1000);
    if (!Number.isSafeInteger(tsSeconds) || Math.abs(nowSeconds - tsSeconds) > REPLAY_WINDOW_SECONDS) {
      return jsonResponse(401, { code: "webhook_timestamp_out_of_window" });
    }

    const rawBody = await request.text();
    if (!rawBody || rawBody.length > MAX_BODY_BYTES) {
      return jsonResponse(400, { code: "invalid_payload_size" });
    }

    let expectedSignature: string;
    try {
      expectedSignature = await signYocoWebhookPayload(
        webhookSecret,
        webhookId,
        webhookTimestamp,
        rawBody,
      );
    } catch {
      return jsonResponse(503, { code: "invalid_webhook_secret_format" });
    }

    const candidates = webhookSignatureHeader.split(/\s+/).filter(Boolean);
    const matched = candidates.some((candidate) => constantTimeEquals(candidate, expectedSignature));
    if (!matched) {
      return jsonResponse(401, { code: "invalid_signature" });
    }

    let event: Record<string, unknown>;
    try {
      const parsed = JSON.parse(rawBody);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return jsonResponse(400, { code: "invalid_json" });
      }
      event = parsed as Record<string, unknown>;
    } catch {
      return jsonResponse(400, { code: "invalid_json" });
    }

    const eventType = typeof event.type === "string" ? event.type.trim() : "";
    const payload = event.payload && typeof event.payload === "object" && !Array.isArray(event.payload)
      ? event.payload as Record<string, unknown>
      : null;

    if (!eventType || !payload) {
      return jsonResponse(400, { code: "incomplete_event_payload" });
    }

    const metadata = payload.metadata && typeof payload.metadata === "object" && !Array.isArray(payload.metadata)
      ? payload.metadata as Record<string, unknown>
      : null;
    const currency = typeof payload.currency === "string" ? payload.currency.trim().toUpperCase() : "";
    const createdDate = typeof payload.createdDate === "string" && payload.createdDate.trim()
      ? payload.createdDate.trim()
      : typeof event.createdDate === "string" && event.createdDate.trim()
      ? event.createdDate.trim()
      : new Date(now()).toISOString();
    const payloadSha256 = await sha256Hex(rawBody);

    // Refund events: accept Yoco's documented payload where event.id and payload.id may be identical
    // (e.g. evt_1234567890). Store the webhook event reference separately and leave
    // p_provider_refund_reference NULL until mapped via Yoco's Refunds API.
    if (eventType === "refund.succeeded" || eventType === "refund.failed") {
      const eventId = typeof event.id === "string" ? event.id.trim() : "";
      const payloadId = typeof payload.id === "string" ? payload.id.trim() : "";
      const payloadType = typeof payload.type === "string" ? payload.type.trim().toLowerCase() : "";
      const originalCheckoutId = typeof metadata?.checkoutId === "string"
        ? metadata.checkoutId.trim()
        : "";
      const refundAmountZar = parseMinorUnitsToZar(payload.amount, false);

      let reportedRefundableZar: number | null = null;
      if (payload.refundableAmount !== undefined && payload.refundableAmount !== null) {
        reportedRefundableZar = parseMinorUnitsToZar(payload.refundableAmount, true);
        if (reportedRefundableZar === null) {
          return jsonResponse(400, { code: "invalid_refundable_amount" });
        }
      }

      const webhookEventReference = eventId || payloadId || webhookId;

      if (
        !webhookEventReference
        || !originalCheckoutId
        || refundAmountZar === null
        || currency !== "ZAR"
        || (payloadType && payloadType !== "refund")
      ) {
        return jsonResponse(400, { code: "invalid_refund_fields" });
      }

      const rpcResult = await dependencies.rpc("cbbs_record_payment_refund_event", {
        p_provider_name: "yoco",
        p_provider_event_key: webhookId,
        p_provider_refund_reference: null,
        p_original_payment_reference: originalCheckoutId,
        p_event_type: eventType,
        p_refund_amount: refundAmountZar,
        p_currency: currency,
        p_reported_refundable_amount: reportedRefundableZar,
        p_payload_sha256: payloadSha256,
        p_provider_completed_at: createdDate,
        p_provider_event_reference: webhookEventReference,
      });

      if (rpcResult.error) {
        const status = rpcResult.error.code === "23514" || rpcResult.error.code === "22023" ? 422 : 500;
        return jsonResponse(status, {
          code: "refund_reconciliation_failed",
          message: rpcResult.error.message ?? "Could not record refund event.",
        });
      }

      return jsonResponse(200, { ok: true, result: rpcResult.data });
    }

    // Standard payment events
    const checkoutId = typeof metadata?.checkoutId === "string"
      ? metadata.checkoutId.trim()
      : typeof payload.id === "string" ? payload.id.trim() : "";
    const amountZar = parseMinorUnitsToZar(payload.amount, false);

    if (!checkoutId || amountZar === null || currency !== "ZAR") {
      return jsonResponse(400, { code: "invalid_payment_fields" });
    }

    const rpcResult = await dependencies.rpc("cbbs_record_verified_payment_provider_event", {
      p_provider_name: "yoco",
      p_provider_event_key: webhookId,
      p_provider_transaction_reference: checkoutId,
      p_event_type: eventType,
      p_payload_sha256: payloadSha256,
      p_verified_amount: amountZar,
      p_verified_currency: currency,
      p_verified_completed_at: createdDate,
    });

    if (rpcResult.error) {
      return jsonResponse(500, { code: "reconciliation_failed" });
    }

    return jsonResponse(200, { ok: true, result: rpcResult.data });
  };
}
