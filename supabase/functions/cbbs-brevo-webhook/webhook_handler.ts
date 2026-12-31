type RpcResult = {
  data: unknown;
  error: { message?: string; code?: string } | null;
};

export type WebhookDependencies = {
  env: (name: string) => string;
  rpc: (name: "cbbs_record_brevo_delivery_event", args: Record<string, unknown>) => Promise<RpcResult>;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MESSAGE_ID = /^<?[a-z0-9._+-]{1,150}@[a-z0-9.-]{1,80}>?$/i;
const MAX_BODY = 8_192;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function matchesSecret(candidate: string, expected: string): Promise<boolean> {
  if (!candidate || candidate.length > 512 || expected.length < 32) return false;
  const encoder = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(candidate)),
    crypto.subtle.digest("SHA-256", encoder.encode(expected)),
  ]);
  const left = new Uint8Array(a);
  const right = new Uint8Array(b);
  let difference = 0;
  for (let i = 0; i < right.length; i += 1) difference |= left[i] ^ right[i];
  return difference === 0;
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

function normalizeEvent(value: string): string | null {
  const key = value.toLowerCase().replace(/[^a-z]/g, "");
  const allowed: Record<string, string> = {
    request: "sent",
    sent: "sent",
    delivered: "delivered",
    deferred: "deferred",
    softbounce: "soft_bounced",
    hardbounce: "hard_bounced",
    invalidemail: "invalid_email",
    blocked: "blocked",
    spam: "spam",
    error: "error",
  };
  return allowed[key] ?? null;
}

function occurredAt(payload: Record<string, unknown>): string | null {
  const seconds = payload.ts_event;
  const milliseconds = payload.ts_epoch;
  const timestamp = typeof seconds === "number" && Number.isSafeInteger(seconds) && seconds > 0
    ? seconds * 1000
    : typeof milliseconds === "number" && Number.isSafeInteger(milliseconds) && milliseconds > 0
    ? milliseconds
    : null;
  if (timestamp === null || !Number.isFinite(timestamp)) return null;
  try {
    return new Date(timestamp).toISOString();
  } catch {
    return null;
  }
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Authenticated, size-bounded Brevo webhook. Raw event bodies are never logged or stored. */
export function createBrevoWebhookHandler(dependencies: WebhookDependencies) {
  return async (request: Request): Promise<Response> => {
    if (request.method !== "POST") return response(405, { code: "method_not_allowed" });

    const secret = dependencies.env("CBBS_BREVO_WEBHOOK_BEARER_TOKEN");
    if (secret.length < 32) return response(503, { code: "webhook_not_configured" });
    const authorization = request.headers.get("authorization") ?? "";
    const supplied = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
    if (!await matchesSecret(supplied, secret)) return response(401, { code: "unauthorized" });

    const declaredLength = Number(request.headers.get("content-length") ?? "0");
    if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY) {
      return response(413, { code: "payload_too_large" });
    }
    if (!(request.headers.get("content-type") ?? "").toLowerCase().includes("application/json")) {
      return response(415, { code: "unsupported_media_type" });
    }

    let raw: string;
    try {
      raw = await request.text();
    } catch {
      return response(400, { code: "invalid_payload" });
    }
    if (new TextEncoder().encode(raw).length > MAX_BODY) return response(413, { code: "payload_too_large" });

    let payload: unknown;
    try {
      payload = JSON.parse(raw);
    } catch {
      return response(400, { code: "invalid_payload" });
    }
    if (!isRecord(payload) || typeof payload.event !== "string") {
      return response(400, { code: "invalid_payload" });
    }

    const eventType = normalizeEvent(payload.event);
    if (!eventType) return response(202, { status: "ignored" });

    const correlation = payload["X-Mailin-custom"];
    const match = typeof correlation === "string"
      ? /^cbbs_notification_id=([0-9a-f-]{36})$/i.exec(correlation.trim())
      : null;
    const notificationId = match?.[1] ?? "";
    const providerMessageId = payload["message-id"];
    const timestamp = occurredAt(payload);

    if (
      !match
      || !UUID.test(notificationId)
      || typeof providerMessageId !== "string"
      || !MESSAGE_ID.test(providerMessageId.trim())
      || !timestamp
    ) {
      return response(400, { code: "invalid_event" });
    }

    const normalizedMessageId = providerMessageId.trim().replace(/^<|>$/g, "");
    const eventKey = await sha256Hex(
      [notificationId, eventType, normalizedMessageId, timestamp].join("|"),
    );

    let result: RpcResult;
    try {
      result = await dependencies.rpc("cbbs_record_brevo_delivery_event", {
        p_notification_id: notificationId,
        p_event_key: eventKey,
        p_provider_message_id: normalizedMessageId,
        p_event_type: eventType,
        p_occurred_at: timestamp,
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
