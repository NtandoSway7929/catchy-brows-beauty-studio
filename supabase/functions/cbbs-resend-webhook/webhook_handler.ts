type RpcResult = {
  data: unknown;
  error: { message?: string; code?: string } | null;
};

export type WebhookDependencies = {
  env: (name: string) => string;
  rpc: (name: "cbbs_record_resend_delivery_event", args: Record<string, unknown>) => Promise<RpcResult>;
  now?: () => number;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SVIX_ID = /^[a-zA-Z0-9_-]{1,128}$/;
const MAX_BODY = 8_192;
const REPLAY_TOLERANCE_SECONDS = 300;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function response(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Cache-Control": "no-store",
      "Content-Type": "application/json; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function decodeBase64(value: string): Uint8Array | null {
  try {
    const binary = atob(value);
    return Uint8Array.from(binary, (character) => character.charCodeAt(0));
  } catch {
    return null;
  }
}

function toArrayBuffer(value: Uint8Array): ArrayBuffer {
  const buffer = new ArrayBuffer(value.byteLength);
  new Uint8Array(buffer).set(value);
  return buffer;
}

async function verifySignature(
  rawBody: string,
  secret: string,
  messageId: string,
  timestamp: string,
  signatureHeader: string,
): Promise<boolean> {
  if (!secret.startsWith("whsec_") || secret.length > 256) return false;
  if (!SVIX_ID.test(messageId) || !/^\\d{1,12}$/.test(timestamp)) return false;

  const secretBytes = decodeBase64(secret.slice("whsec_".length));
  if (!secretBytes || secretBytes.length < 16) return false;

  let key: CryptoKey;
  try {
    key = await crypto.subtle.importKey(
      "raw",
      toArrayBuffer(secretBytes),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"],
    );
  } catch {
    return false;
  }

  const signedPayload = new TextEncoder().encode(`${messageId}.${timestamp}.${rawBody}`);
  const candidates = signatureHeader.trim().split(/\\s+/);
  for (const candidate of candidates) {
    if (!candidate.startsWith("v1,")) continue;
    const signature = decodeBase64(candidate.slice(3));
    if (!signature) continue;
    try {
      if (
        await crypto.subtle.verify(
          "HMAC",
          key,
          toArrayBuffer(signature),
          toArrayBuffer(signedPayload),
        )
      ) return true;
    } catch {
      // Continue through any other v1 signature in the header.
    }
  }
  return false;
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function normalizeEvent(value: string): string | null {
  const allowed: Record<string, string> = {
    "email.sent": "sent",
    "email.delivered": "delivered",
    "email.delivery_delayed": "deferred",
    "email.bounced": "hard_bounced",
    "email.complained": "spam",
    "email.failed": "error",
    "email.suppressed": "blocked",
  };
  return allowed[value] ?? null;
}

function eventTimestamp(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 64) return null;
  const milliseconds = Date.parse(value);
  if (!Number.isFinite(milliseconds)) return null;
  try {
    return new Date(milliseconds).toISOString();
  } catch {
    return null;
  }
}

/** Authenticated Resend webhook. Raw event bodies and recipient details are never logged or stored. */
export function createResendWebhookHandler(dependencies: WebhookDependencies) {
  return async (request: Request): Promise<Response> => {
    if (request.method !== "POST") return response(405, { code: "method_not_allowed" });

    const secret = dependencies.env("CBBS_RESEND_WEBHOOK_SECRET");
    if (secret.length < 32) return response(503, { code: "webhook_not_configured" });

    const messageId = request.headers.get("svix-id") ?? "";
    const timestamp = request.headers.get("svix-timestamp") ?? "";
    const signature = request.headers.get("svix-signature") ?? "";
    const timestampSeconds = Number(timestamp);
    const nowSeconds = Math.floor((dependencies.now ?? Date.now)() / 1000);
    if (
      !SVIX_ID.test(messageId)
      || !/^\\d{1,12}$/.test(timestamp)
      || !Number.isSafeInteger(timestampSeconds)
      || Math.abs(nowSeconds - timestampSeconds) > REPLAY_TOLERANCE_SECONDS
    ) {
      return response(401, { code: "invalid_webhook_signature" });
    }

    const declaredLength = Number(request.headers.get("content-length") ?? "0");
    if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY) {
      return response(413, { code: "payload_too_large" });
    }
    if (!(request.headers.get("content-type") ?? "").toLowerCase().includes("application/json")) {
      return response(415, { code: "unsupported_media_type" });
    }

    let rawBody: string;
    try {
      rawBody = await request.text();
    } catch {
      return response(400, { code: "invalid_payload" });
    }
    if (new TextEncoder().encode(rawBody).length > MAX_BODY) {
      return response(413, { code: "payload_too_large" });
    }

    if (!await verifySignature(rawBody, secret, messageId, timestamp, signature)) {
      return response(401, { code: "invalid_webhook_signature" });
    }

    let payload: unknown;
    try {
      payload = JSON.parse(rawBody);
    } catch {
      return response(400, { code: "invalid_payload" });
    }
    if (!isRecord(payload) || typeof payload.type !== "string" || !isRecord(payload.data)) {
      return response(400, { code: "invalid_payload" });
    }

    const eventType = normalizeEvent(payload.type);
    if (!eventType) return response(202, { status: "ignored" });

    const data = payload.data;
    const tags = data.tags;
    const notificationId = isRecord(tags) && typeof tags.cbbs_notification_id === "string"
      ? tags.cbbs_notification_id
      : "";
    const emailId = data.email_id;
    const occurredAt = eventTimestamp(payload.created_at);

    if (
      !UUID.test(notificationId)
      || typeof emailId !== "string"
      || !UUID.test(emailId)
      || !occurredAt
    ) {
      return response(400, { code: "invalid_event" });
    }

    // Only opaque correlation and provider metadata are sent to the database.
    // Do not persist recipient addresses, subject lines, or the raw webhook.
    const eventKey = await sha256Hex(messageId);
    let result: RpcResult;
    try {
      result = await dependencies.rpc("cbbs_record_resend_delivery_event", {
        p_notification_id: notificationId,
        p_event_key: eventKey,
        p_provider_message_id: emailId,
        p_event_type: eventType,
        p_occurred_at: occurredAt,
      });
    } catch {
      return response(503, { code: "event_recording_unavailable" });
    }
    if (result.error) return response(503, { code: "event_recording_unavailable" });

    return response(202, {
      status: result.data === true ? "recorded" : "duplicate_or_unmatched",
    });
  };
}
