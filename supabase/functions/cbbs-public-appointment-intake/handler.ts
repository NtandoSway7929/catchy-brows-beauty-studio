export type RpcName =
  | "cbbs_allow_public_appointment_intake"
  | "cbbs_submit_appointment_request";

export type RpcResult = {
  data: unknown;
  error: { message?: string; code?: string } | null;
};

export type IntakeDependencies = {
  env: (name: string) => string;
  rpc: (name: RpcName, args: Record<string, unknown>) => Promise<RpcResult>;
  fetcher?: typeof fetch;
};

type AppointmentPayload = {
  fullName: string;
  contact: string;
  requestedStartAt: string;
  locationType: "studio" | "house_call";
  address: string | null;
  customerMessage: string | null;
  serviceSlugs: string[];
  idempotencyKey: string;
};

const TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const APPOINTMENT_ACTION = "cbbs_appointment_request";
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,79}$/;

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

function jsonResponse(
  origin: string,
  payload: Record<string, unknown>,
  status: number,
) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: responseHeaders(origin),
  });
}

function trustedClientIp(request: Request): string | null {
  // Supabase-hosted Edge Functions are served behind Supabase's Cloudflare
  // ingress. Trust only the CF header that the edge overwrites; never fall
  // back to caller-controlled X-Forwarded-For or X-Real-IP values.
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
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(ip),
  );
  return Array.from(new Uint8Array(signature))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function parseAppointmentPayload(value: unknown): AppointmentPayload | null {
  if (!isRecord(value)) return null;

  const fullName = typeof value.fullName === "string" ? value.fullName.trim() : "";
  const contact = typeof value.contact === "string" ? value.contact.trim() : "";
  const requestedStartAt = typeof value.requestedStartAt === "string"
    ? value.requestedStartAt
    : "";
  const locationType = value.locationType;
  const address = value.address === null || value.address === undefined
    ? null
    : typeof value.address === "string" ? value.address.trim() : null;
  const customerMessage = value.customerMessage === null || value.customerMessage === undefined
    ? null
    : typeof value.customerMessage === "string" ? value.customerMessage.trim() : null;
  const serviceSlugs = value.serviceSlugs;
  const idempotencyKey = typeof value.idempotencyKey === "string"
    ? value.idempotencyKey
    : "";

  if (fullName.length < 2 || fullName.length > 160) return null;
  if (contact.length < 1 || contact.length > 254) return null;
  if (!Number.isFinite(Date.parse(requestedStartAt))) return null;
  if (locationType !== "studio" && locationType !== "house_call") return null;
  if (locationType === "house_call" && (!address || address.length > 500)) return null;
  if (address !== null && address.length > 500) return null;
  if (customerMessage !== null && customerMessage.length > 2000) return null;
  if (value.customerMessage !== null && value.customerMessage !== undefined
      && typeof value.customerMessage !== "string") return null;
  if (!Array.isArray(serviceSlugs) || serviceSlugs.length < 1 || serviceSlugs.length > 20) return null;
  if (!serviceSlugs.every((slug) => typeof slug === "string" && SLUG_PATTERN.test(slug))) return null;
  if (new Set(serviceSlugs).size !== serviceSlugs.length) return null;
  if (!UUID_PATTERN.test(idempotencyKey)) return null;

  return {
    fullName,
    contact,
    requestedStartAt: new Date(requestedStartAt).toISOString(),
    locationType,
    address,
    customerMessage,
    serviceSlugs: [...serviceSlugs],
    idempotencyKey,
  };
}

export function createHandler(dependencies: IntakeDependencies) {
  const fetcher = dependencies.fetcher ?? fetch;

  return async (request: Request): Promise<Response> => {
    const allowedOrigin = dependencies.env("CBBS_ALLOWED_ORIGIN");
    const origin = request.headers.get("origin");

    if (!allowedOrigin || !origin || origin !== allowedOrigin) {
      return new Response(JSON.stringify({ message: "This request origin is not allowed." }), {
        status: 403,
        headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
      });
    }

    // Supabase injects SB_REGION from the hosted runtime; never use a client header here.
    if (dependencies.env("SB_REGION") !== "eu-west-1") {
      return jsonResponse(origin, { message: "Appointment submission is unavailable in this execution region." }, 503);
    }

    const headers = responseHeaders(origin);
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers });
    }
    if (request.method !== "POST") {
      return jsonResponse(origin, { message: "Method not allowed." }, 405);
    }

    const turnstileSecret = dependencies.env("TURNSTILE_SECRET_KEY");
    const expectedHostname = dependencies.env("CBBS_TURNSTILE_EXPECTED_HOSTNAME").toLowerCase();
    const hmacSecret = dependencies.env("CBBS_RATE_LIMIT_HMAC_SECRET");
    if (!turnstileSecret || !expectedHostname || hmacSecret.length < 32) {
      return jsonResponse(origin, { message: "Appointment submission is temporarily unavailable." }, 503);
    }

    if (!(request.headers.get("content-type") ?? "").toLowerCase().includes("application/json")) {
      return jsonResponse(origin, { message: "A JSON request is required." }, 415);
    }

    const contentLength = Number(request.headers.get("content-length") ?? 0);
    if (contentLength > 16_384) {
      return jsonResponse(origin, { message: "The request is too large." }, 413);
    }

    let body: unknown;
    try {
      const rawBody = await request.text();
      if (new TextEncoder().encode(rawBody).byteLength > 16_384) {
        return jsonResponse(origin, { message: "The request is too large." }, 413);
      }
      body = JSON.parse(rawBody);
    } catch {
      return jsonResponse(origin, { message: "The request body is not valid JSON." }, 400);
    }

    if (!isRecord(body)) {
      return jsonResponse(origin, { message: "The appointment request is invalid." }, 400);
    }
    const appointment = parseAppointmentPayload(body.request);
    const turnstileToken = typeof body.turnstileToken === "string" ? body.turnstileToken : "";
    if (!appointment || turnstileToken.length < 1 || turnstileToken.length > 2048) {
      return jsonResponse(origin, { message: "Check the appointment details and complete the security check." }, 400);
    }

    const clientIp = trustedClientIp(request);
    if (!clientIp) {
      return jsonResponse(origin, { message: "Appointment submission is temporarily unavailable." }, 503);
    }

    try {
      const verificationForm = new FormData();
      verificationForm.set("secret", turnstileSecret);
      verificationForm.set("response", turnstileToken);
      verificationForm.set("remoteip", clientIp);
      const verificationResponse = await fetcher(TURNSTILE_VERIFY_URL, {
        method: "POST",
        body: verificationForm,
      });
      if (!verificationResponse.ok) {
        return jsonResponse(origin, { message: "The security check is temporarily unavailable. Please try again." }, 503);
      }

      const verification = await verificationResponse.json().catch(() => null) as
        | { success?: boolean; hostname?: string; action?: string }
        | null;
      if (
        verification?.success !== true
        || verification.hostname?.toLowerCase() !== expectedHostname
        || verification.action !== APPOINTMENT_ACTION
      ) {
        return jsonResponse(origin, { message: "The security check expired or could not be verified. Please complete it again." }, 403);
      }

      // Count only requests that have passed single-use Turnstile verification.
      // This prevents callers with fake tokens from exhausting a shared IP limit.
      const fingerprint = await hmacFingerprint(clientIp, hmacSecret);
      const rateResult = await dependencies.rpc(
        "cbbs_allow_public_appointment_intake",
        { p_request_fingerprint: fingerprint },
      );
      if (rateResult.error) {
        return jsonResponse(origin, { message: "Appointment submission is temporarily unavailable." }, 503);
      }
      if (rateResult.data !== true) {
        const limited = jsonResponse(origin, {
          message: "Too many verified appointment requests were sent from this network. Please try again later.",
        }, 429);
        limited.headers.set("Retry-After", "3600");
        return limited;
      }

      const submission = await dependencies.rpc("cbbs_submit_appointment_request", {
        p_full_name: appointment.fullName,
        p_contact: appointment.contact,
        p_requested_start_at: appointment.requestedStartAt,
        p_location_type: appointment.locationType,
        p_address: appointment.address,
        p_customer_message: appointment.customerMessage,
        p_service_slugs: appointment.serviceSlugs,
        p_idempotency_key: appointment.idempotencyKey,
      });

      if (submission.error) {
        const code = submission.error.code ?? "";
        if (["22001", "22023", "23514"].includes(code)) {
          return jsonResponse(origin, {
            message: "The studio could not accept those details. Review the date, location and selected services.",
          }, 422);
        }
        return jsonResponse(origin, { message: "Appointment submission is temporarily unavailable." }, 503);
      }

      if (typeof submission.data !== "string" || !UUID_PATTERN.test(submission.data)) {
        return jsonResponse(origin, { message: "Appointment submission is temporarily unavailable." }, 502);
      }

      return jsonResponse(origin, { appointmentId: submission.data }, 200);
    } catch {
      // Do not log request bodies, contact details, tokens, IP addresses or secrets.
      return jsonResponse(origin, { message: "Appointment submission is temporarily unavailable." }, 503);
    }
  };
}
