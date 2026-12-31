export type RpcName =
  | "cbbs_allow_public_event_enquiry"
  | "cbbs_submit_public_event_enquiry";

export type RpcResult = {
  data: unknown;
  error: { message?: string; code?: string } | null;
};

export type EventEnquiryDependencies = {
  env: (name: string) => string;
  rpc: (name: RpcName, args: Record<string, unknown>) => Promise<RpcResult>;
  fetcher?: typeof fetch;
};

type EventEnquiryPayload = {
  fullName: string;
  contact: string;
  eventType: string;
  eventDate: string;
  venueName: string | null;
  venueAddress: string | null;
  groupSize: number;
  preferredCompletionTime: string | null;
  requestedServices: string[];
  customerMessage: string | null;
  idempotencyKey: string;
};

const TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const EVENT_ACTION = "cbbs_event_enquiry";
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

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
  // Supabase-hosted Edge Functions are behind Supabase's Cloudflare ingress.
  // Trust only the edge-overwritten CF header, never caller-controlled forwarding headers.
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

function parseEventEnquiryPayload(value: unknown): EventEnquiryPayload | null {
  if (!isRecord(value)) return null;

  const fullName = typeof value.fullName === "string" ? value.fullName.trim() : "";
  const contact = typeof value.contact === "string" ? value.contact.trim() : "";
  const eventType = typeof value.eventType === "string" ? value.eventType.trim() : "";
  const eventDate = typeof value.eventDate === "string" ? value.eventDate : "";
  const venueName = value.venueName === null || value.venueName === undefined
    ? null
    : typeof value.venueName === "string" ? value.venueName.trim() : null;
  const venueAddress = value.venueAddress === null || value.venueAddress === undefined
    ? null
    : typeof value.venueAddress === "string" ? value.venueAddress.trim() : null;
  const groupSize = value.groupSize;
  const preferredCompletionTime = value.preferredCompletionTime === null
    || value.preferredCompletionTime === undefined
    ? null
    : typeof value.preferredCompletionTime === "string"
      ? value.preferredCompletionTime
      : "";
  const requestedServices = value.requestedServices;
  const customerMessage = value.customerMessage === null || value.customerMessage === undefined
    ? null
    : typeof value.customerMessage === "string" ? value.customerMessage.trim() : null;
  const idempotencyKey = typeof value.idempotencyKey === "string" ? value.idempotencyKey : "";

  if (fullName.length < 2 || fullName.length > 160) return null;
  if (contact.length < 1 || contact.length > 254) return null;
  if (eventType.length < 2 || eventType.length > 120) return null;
  if (!DATE_PATTERN.test(eventDate)) return null;
  const parsedDate = new Date(eventDate + "T00:00:00.000Z");
  if (!Number.isFinite(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== eventDate) return null;
  if (venueName !== null && venueName.length > 160) return null;
  if (venueAddress !== null && venueAddress.length > 500) return null;
  if (!Number.isSafeInteger(groupSize) || Number(groupSize) < 1) return null;
  if (preferredCompletionTime !== null && !TIME_PATTERN.test(preferredCompletionTime)) return null;
  if (customerMessage !== null && customerMessage.length > 2000) return null;
  if (value.customerMessage !== null && value.customerMessage !== undefined
      && typeof value.customerMessage !== "string") return null;
  if (value.venueName !== null && value.venueName !== undefined
      && typeof value.venueName !== "string") return null;
  if (value.venueAddress !== null && value.venueAddress !== undefined
      && typeof value.venueAddress !== "string") return null;
  if (!Array.isArray(requestedServices) || requestedServices.length < 1 || requestedServices.length > 20) return null;
  if (!requestedServices.every((item) => typeof item === "string"
      && item.trim().length >= 1 && item.trim().length <= 120)) return null;
  const normalizedServices = requestedServices.map((item: string) => item.trim());
  if (new Set(normalizedServices.map((item: string) => item.toLowerCase())).size !== normalizedServices.length) return null;
  if (!UUID_PATTERN.test(idempotencyKey)) return null;

  return {
    fullName,
    contact,
    eventType,
    eventDate,
    venueName: venueName || null,
    venueAddress: venueAddress || null,
    groupSize: Number(groupSize),
    preferredCompletionTime,
    requestedServices: normalizedServices,
    customerMessage,
    idempotencyKey,
  };
}

export function createHandler(dependencies: EventEnquiryDependencies) {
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
      return jsonResponse(origin, { message: "Event enquiry submission is unavailable in this execution region." }, 503);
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
      return jsonResponse(origin, { message: "Event enquiry submission is temporarily unavailable." }, 503);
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
      return jsonResponse(origin, { message: "The event enquiry is invalid." }, 400);
    }
    const enquiry = parseEventEnquiryPayload(body.request);
    const turnstileToken = typeof body.turnstileToken === "string" ? body.turnstileToken : "";
    if (!enquiry || turnstileToken.length < 1 || turnstileToken.length > 2048) {
      return jsonResponse(origin, { message: "Check the event details and complete the security check." }, 400);
    }

    const clientIp = trustedClientIp(request);
    if (!clientIp) {
      return jsonResponse(origin, { message: "Event enquiry submission is temporarily unavailable." }, 503);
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
        || verification.action !== EVENT_ACTION
      ) {
        return jsonResponse(origin, { message: "The security check expired or could not be verified. Please complete it again." }, 403);
      }

      const fingerprint = await hmacFingerprint(clientIp, hmacSecret);
      const rateResult = await dependencies.rpc(
        "cbbs_allow_public_event_enquiry",
        { p_request_fingerprint: fingerprint },
      );
      if (rateResult.error) {
        return jsonResponse(origin, { message: "Event enquiry submission is temporarily unavailable." }, 503);
      }
      if (rateResult.data !== true) {
        const limited = jsonResponse(origin, {
          message: "Too many verified event enquiries were sent from this network. Please try again later.",
        }, 429);
        limited.headers.set("Retry-After", "3600");
        return limited;
      }

      const submission = await dependencies.rpc("cbbs_submit_public_event_enquiry", {
        p_full_name: enquiry.fullName,
        p_contact: enquiry.contact,
        p_event_type: enquiry.eventType,
        p_event_date: enquiry.eventDate,
        p_venue_name: enquiry.venueName,
        p_venue_address: enquiry.venueAddress,
        p_group_size: enquiry.groupSize,
        p_preferred_completion_time: enquiry.preferredCompletionTime,
        p_requested_services: enquiry.requestedServices,
        p_customer_message: enquiry.customerMessage,
        p_idempotency_key: enquiry.idempotencyKey,
      });

      if (submission.error) {
        const code = submission.error.code ?? "";
        if (["22001", "22023", "23514"].includes(code)) {
          return jsonResponse(origin, {
            message: "The studio could not accept those details. Review the event date, contact details and selected services.",
          }, 422);
        }
        return jsonResponse(origin, { message: "Event enquiry submission is temporarily unavailable." }, 503);
      }

      if (typeof submission.data !== "string" || !UUID_PATTERN.test(submission.data)) {
        return jsonResponse(origin, { message: "Event enquiry submission is temporarily unavailable." }, 502);
      }

      return jsonResponse(origin, { eventEnquiryId: submission.data }, 200);
    } catch {
      // Do not log request bodies, contact details, tokens, IP addresses or secrets.
      return jsonResponse(origin, { message: "Event enquiry submission is temporarily unavailable." }, 503);
    }
  };
}
