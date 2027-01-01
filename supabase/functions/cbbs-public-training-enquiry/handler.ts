export type RpcName =
  | "cbbs_allow_public_training_enquiry"
  | "cbbs_submit_public_training_enquiry";

export type RpcResult = {
  data: unknown;
  error: { message?: string; code?: string } | null;
};

export type TrainingEnquiryDependencies = {
  env: (name: string) => string;
  rpc: (name: RpcName, args: Record<string, unknown>) => Promise<RpcResult>;
  fetcher?: typeof fetch;
};

type TrainingEnquiryPayload = {
  fullName: string;
  contact: string;
  trainingInterest: string;
  preferredDate: string | null;
  customerMessage: string | null;
  idempotencyKey: string;
};

const TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const TRAINING_ACTION = "cbbs_training_enquiry";
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const ALLOWED_EU_REGIONS = new Set(["eu-west-1", "eu-central-1", "eu-west-2", "eu-west-3", "eu-north-1"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function responseHeaders(origin: string) {
  return new Headers({
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "apikey, content-type, x-client-info",
    "Access-Control-Max-Age": "86400",
    "Cache-Control": "no-store",
    "Content-Type": "application/json; charset=utf-8",
    "Vary": "Origin",
    "X-Content-Type-Options": "nosniff",
  });
}

function jsonResponse(origin: string, payload: Record<string, unknown>, status: number) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: responseHeaders(origin),
  });
}

function trustedClientIp(request: Request): string | null {
  const value = request.headers.get("cf-connecting-ip")?.trim() ?? "";
  if (!value || value.length > 64 || !/^[0-9a-f:.]+$/i.test(value)) return null;
  return value.toLowerCase();
}

async function hmacFingerprint(ip: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode("cbbs-training-enquiry:v1:" + ip));
  return Array.from(new Uint8Array(signature)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function parseTrainingPayload(value: unknown): TrainingEnquiryPayload | null {
  if (!isRecord(value)) return null;
  const fullName = typeof value.fullName === "string" ? value.fullName.trim() : "";
  const contact = typeof value.contact === "string" ? value.contact.trim() : "";
  const trainingInterest = typeof value.trainingInterest === "string" ? value.trainingInterest.trim() : "";
  const preferredDate = value.preferredDate === null || value.preferredDate === undefined || value.preferredDate === ""
    ? null
    : typeof value.preferredDate === "string" ? value.preferredDate.trim() : "";
  const customerMessage = value.customerMessage === null || value.customerMessage === undefined
    ? null
    : typeof value.customerMessage === "string" ? value.customerMessage.trim() : null;
  const idempotencyKey = typeof value.idempotencyKey === "string" ? value.idempotencyKey : "";

  if (fullName.length < 2 || fullName.length > 160) return null;
  if (contact.length < 1 || contact.length > 254) return null;
  if (trainingInterest.length < 2 || trainingInterest.length > 240) return null;
  if (preferredDate !== null) {
    if (!DATE_PATTERN.test(preferredDate)) return null;
    const parsedDate = new Date(preferredDate + "T00:00:00.000Z");
    if (!Number.isFinite(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== preferredDate) return null;
  }
  if (customerMessage !== null && customerMessage.length > 2000) return null;
  if (!UUID_PATTERN.test(idempotencyKey)) return null;

  return {
    fullName,
    contact,
    trainingInterest,
    preferredDate,
    customerMessage: customerMessage || null,
    idempotencyKey,
  };
}

export function createHandler(dependencies: TrainingEnquiryDependencies) {
  const fetcher = dependencies.fetcher ?? fetch;

  return async (request: Request): Promise<Response> => {
    const allowedOrigin = dependencies.env("CBBS_ALLOWED_ORIGIN");
    const origin = request.headers.get("origin");

    if (!allowedOrigin || !origin || origin !== allowedOrigin) {
      return new Response(JSON.stringify({ message: "This request origin is not allowed." }), {
        status: 403,
        headers: {
          "Cache-Control": "no-store",
          "Content-Type": "application/json; charset=utf-8",
          "Vary": "Origin",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: responseHeaders(allowedOrigin) });
    }
    if (request.method !== "POST") {
      return jsonResponse(allowedOrigin, { message: "Only POST requests are accepted." }, 405);
    }

    const runtimeRegion = dependencies.env("SB_REGION").trim().toLowerCase();
    if (runtimeRegion && !ALLOWED_EU_REGIONS.has(runtimeRegion)) {
      return jsonResponse(allowedOrigin, { message: "Request rejected outside permitted EU runtime region." }, 503);
    }

    const turnstileSecret = dependencies.env("CBBS_TURNSTILE_SECRET_KEY").trim()
      || dependencies.env("TURNSTILE_SECRET_KEY").trim();
    const rateLimitSalt = dependencies.env("CBBS_INTAKE_RATE_LIMIT_SALT").trim()
      || dependencies.env("CBBS_RATE_LIMIT_HMAC_SECRET").trim();
    if (!turnstileSecret || rateLimitSalt.length < 32) {
      return jsonResponse(allowedOrigin, { message: "Online training enquiry submission is not configured yet." }, 503);
    }

    const clientIp = trustedClientIp(request);
    if (!clientIp) {
      return jsonResponse(allowedOrigin, { message: "Request network metadata could not be verified." }, 400);
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return jsonResponse(allowedOrigin, { message: "Enter valid enquiry details and try again." }, 400);
    }

    if (!isRecord(body)) {
      return jsonResponse(allowedOrigin, { message: "Enter valid enquiry details and try again." }, 400);
    }

    const turnstileToken = typeof body.turnstileToken === "string" ? body.turnstileToken.trim() : "";
    if (!turnstileToken || turnstileToken.length > 2048) {
      return jsonResponse(allowedOrigin, { message: "Complete the security check before submitting." }, 400);
    }

    const payload = parseTrainingPayload(body.request);
    if (!payload) {
      return jsonResponse(allowedOrigin, { message: "Review your training enquiry details and try again." }, 400);
    }

    const fingerprint = await hmacFingerprint(clientIp, rateLimitSalt);
    const rateCheck = await dependencies.rpc("cbbs_allow_public_training_enquiry", {
      p_request_fingerprint: fingerprint,
    });
    if (rateCheck.error) {
      return jsonResponse(allowedOrigin, { message: "The studio could not check request limits right now." }, 503);
    }
    if (rateCheck.data !== true) {
      return jsonResponse(allowedOrigin, { message: "Too many enquiries from this connection. Try again later." }, 429);
    }

    const form = new URLSearchParams({
      secret: turnstileSecret,
      response: turnstileToken,
      remoteip: clientIp,
    });
    let verifyResponse: Response;
    try {
      verifyResponse = await fetcher(TURNSTILE_VERIFY_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: form.toString(),
      });
    } catch {
      return jsonResponse(allowedOrigin, { message: "Security verification could not be reached. Try again." }, 503);
    }

    const verifyJson = await verifyResponse.json().catch(() => null);
    const expectedHostname = new URL(allowedOrigin).hostname;
    if (
      !verifyResponse.ok
      || !isRecord(verifyJson)
      || verifyJson.success !== true
      || verifyJson.action !== TRAINING_ACTION
      || verifyJson.hostname !== expectedHostname
    ) {
      return jsonResponse(allowedOrigin, { message: "Security verification failed. Refresh the challenge and try again." }, 403);
    }

    const submitResult = await dependencies.rpc("cbbs_submit_public_training_enquiry", {
      p_full_name: payload.fullName,
      p_contact: payload.contact,
      p_training_interest: payload.trainingInterest,
      p_preferred_date: payload.preferredDate,
      p_customer_message: payload.customerMessage,
      p_idempotency_key: payload.idempotencyKey,
    });

    if (submitResult.error || typeof submitResult.data !== "string") {
      return jsonResponse(
        allowedOrigin,
        { message: submitResult.error?.message || "The studio could not save your training enquiry." },
        422,
      );
    }

    return jsonResponse(allowedOrigin, { trainingEnquiryId: submitResult.data }, 201);
  };
}
