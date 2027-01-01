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
  reserveImage?: (appointmentId: string, objectPath: string, contentType: string, sizeBytes: number) => Promise<{ inserted: boolean; error: { message?: string; code?: string } | null }>;
  uploadImage?: (objectPath: string, bytes: Uint8Array, contentType: string) => Promise<{ error: { message?: string } | null }>;
  markImageReady?: (appointmentId: string) => Promise<{ error: { message?: string } | null }>;
  deleteImage?: (objectPath: string) => Promise<{ error: { message?: string } | null }>;
  deleteImageMetadata?: (appointmentId: string) => Promise<{ error: { message?: string } | null }>;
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
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_MULTIPART_BYTES = MAX_IMAGE_BYTES + 96 * 1024;
const TURNSTILE_EXPECTED_HOSTNAME = "catchybrowsbeautystudio.co.za";

type ParsedBody = {
  body: unknown;
  turnstileToken: string;
  image: { bytes: Uint8Array; contentType: string } | null;
};

function imageTypeFromSignature(bytes: Uint8Array): string | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
      && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return "image/png";
  if (bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === "RIFF"
      && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP") return "image/webp";
  return null;
}

async function parseRequestBody(request: Request): Promise<{ parsed: ParsedBody | null; status?: number; message?: string }> {
  const contentType = (request.headers.get("content-type") ?? "").toLowerCase();
  const contentLengthHeader = request.headers.get("content-length");
  const contentLength = contentLengthHeader === null ? 0 : Number(contentLengthHeader);
  if (!Number.isFinite(contentLength) || contentLength < 0 || contentLength > MAX_MULTIPART_BYTES) {
    return { parsed: null, status: 413, message: "The request is too large." };
  }

  if (contentType.includes("application/json")) {
    let body: unknown;
    try {
      const rawBody = await request.text();
      if (new TextEncoder().encode(rawBody).byteLength > 16_384) {
        return { parsed: null, status: 413, message: "The request is too large." };
      }
      body = JSON.parse(rawBody);
    } catch {
      return { parsed: null, status: 400, message: "The request body is not valid JSON." };
    }
    if (!isRecord(body)) return { parsed: null, status: 400, message: "The appointment request is invalid." };
    return { parsed: { body: body.request, turnstileToken: typeof body.turnstileToken === "string" ? body.turnstileToken : "", image: null } };
  }

  if (!contentType.includes("multipart/form-data")) {
    return { parsed: null, status: 415, message: "A JSON or multipart form request is required." };
  }

  try {
    // Enforce the multipart limit even when the upstream omits Content-Length.
    const reader = request.body?.getReader();
    if (!reader) return { parsed: null, status: 400, message: "The multipart request body is missing." };
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > MAX_MULTIPART_BYTES) {
        await reader.cancel();
        return { parsed: null, status: 413, message: "The request is too large." };
      }
      chunks.push(value);
    }
    const bodyBytes = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      bodyBytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    const boundedRequest = new Request(request.url, {
      method: "POST",
      headers: request.headers,
      body: bodyBytes,
    });
    const form = await boundedRequest.formData();
    const rawRequest = form.get("request");
    const token = form.get("turnstileToken");
    if (typeof rawRequest !== "string" || typeof token !== "string") {
      return { parsed: null, status: 400, message: "The appointment request is invalid." };
    }
    let body: unknown;
    try { body = JSON.parse(rawRequest); } catch {
      return { parsed: null, status: 400, message: "The appointment request is invalid." };
    }
    if (!isRecord(body)) return { parsed: null, status: 400, message: "The appointment request is invalid." };
    const file = form.get("referenceImage");
    if (file === null) return { parsed: { body, turnstileToken: token, image: null } };
    if (!(file instanceof File)) return { parsed: null, status: 400, message: "The reference image is invalid." };
    if (file.size < 1 || file.size > MAX_IMAGE_BYTES) {
      return { parsed: null, status: 413, message: "The reference image must be 5 MiB or smaller." };
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    const detectedType = imageTypeFromSignature(bytes);
    if (!detectedType || detectedType !== file.type.toLowerCase()) {
      return { parsed: null, status: 415, message: "Upload a valid JPEG, PNG or WebP image." };
    }
    return { parsed: { body, turnstileToken: token, image: { bytes, contentType: detectedType } } };
  } catch {
    return { parsed: null, status: 400, message: "The multipart request could not be read." };
  }
}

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

function getSupabaseServerSecretKey(env: (name: string) => string): string {
  // Supabase injects server-only API keys into Edge Functions. Prefer the
  // current named secret-key map; retain legacy fallbacks for older projects.
  try {
    const parsed: unknown = JSON.parse(env("SUPABASE_SECRET_KEYS"));
    if (isRecord(parsed) && typeof parsed.default === "string" && parsed.default.length >= 32) {
      return parsed.default;
    }
  } catch {
    // Fall through to the legacy environment variables.
  }

  const legacyKey = env("SUPABASE_SERVICE_ROLE_KEY");
  if (legacyKey.length >= 32) return legacyKey;
  const singleKey = env("SUPABASE_SECRET_KEY");
  return singleKey.length >= 32 ? singleKey : "";
}

async function hmacFingerprint(ip: string, serverSecret: string): Promise<string> {
  // Derive a purpose-specific HMAC key from Supabase's server-only key. This
  // avoids storing a second manually managed secret while keeping the rate
  // limit fingerprint key cryptographically separated from API-key use.
  const masterKey = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(serverSecret),
    "HKDF",
    false,
    ["deriveKey"],
  );
  const signingKey = await crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: new TextEncoder().encode("cbbs-public-appointment-intake"),
      info: new TextEncoder().encode("rate-limit-fingerprint:v1"),
    },
    masterKey,
    { name: "HMAC", hash: "SHA-256", length: 256 },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    signingKey,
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
    // The public website has a single canonical production origin. Keep this
    // exact allowlist in code so a stale Edge Function secret cannot block
    // bookings after a domain migration. Do not accept wildcard/subdomain origins.
    const origin = request.headers.get("origin");
    const allowedOrigins = new Set(["https://catchybrowsbeautystudio.co.za"]);

    if (!origin || !allowedOrigins.has(origin)) {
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
    const supabaseServerSecret = getSupabaseServerSecretKey(dependencies.env);
    if (!turnstileSecret || !supabaseServerSecret) {
      return jsonResponse(origin, { message: "Appointment submission is temporarily unavailable." }, 503);
    }

    const parsedBody = await parseRequestBody(request);
    if (!parsedBody.parsed) {
      return jsonResponse(origin, { message: parsedBody.message ?? "The appointment request is invalid." }, parsedBody.status ?? 400);
    }
    const appointment = parseAppointmentPayload(parsedBody.parsed.body);
    const turnstileToken = parsedBody.parsed.turnstileToken;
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
        || verification.hostname?.toLowerCase() !== TURNSTILE_EXPECTED_HOSTNAME
        || verification.action !== APPOINTMENT_ACTION
      ) {
        return jsonResponse(origin, { message: "The security check expired or could not be verified. Please complete it again." }, 403);
      }

      // Count only requests that have passed single-use Turnstile verification.
      // This prevents callers with fake tokens from exhausting a shared IP limit.
      const fingerprint = await hmacFingerprint(clientIp, supabaseServerSecret);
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

      const appointmentId = submission.data;
      const image = parsedBody.parsed.image;
      if (!image) return jsonResponse(origin, { appointmentId, referenceImage: "not_provided" }, 200);

      const reserveImage = dependencies.reserveImage;
      const uploadImage = dependencies.uploadImage;
      const markImageReady = dependencies.markImageReady;
      const deleteImage = dependencies.deleteImage;
      const deleteImageMetadata = dependencies.deleteImageMetadata;
      if (!reserveImage || !uploadImage || !markImageReady || !deleteImage || !deleteImageMetadata) {
        return jsonResponse(origin, {
          appointmentId,
          referenceImage: "not_attached",
          message: "Your appointment request was received, but the reference image could not be attached. Contact the studio and quote your appointment reference.",
        }, 503);
      }

      const extension = image.contentType === "image/jpeg" ? "jpg" : image.contentType === "image/png" ? "png" : "webp";
      const objectPath = `${appointmentId}/${crypto.randomUUID()}.${extension}`;
      const reservation = await reserveImage(appointmentId, objectPath, image.contentType, image.bytes.byteLength);
      if (reservation.error) {
        return jsonResponse(origin, {
          appointmentId,
          referenceImage: reservation.error.code === "23505" ? "already_attached" : "not_attached",
          message: reservation.error.code === "23505"
            ? "Your appointment request was received. A reference image is already attached to this request and was not replaced."
            : "Your appointment request was received, but the reference image could not be attached. Contact the studio and quote your appointment reference.",
        }, reservation.error.code === "23505" ? 200 : 503);
      }
      if (!reservation.inserted) {
        return jsonResponse(origin, { appointmentId, referenceImage: "already_attached" }, 200);
      }

      let uploaded: { error: { message?: string } | null };
      try {
        uploaded = await uploadImage(objectPath, image.bytes, image.contentType);
      } catch {
        const removed = await deleteImage(objectPath).catch(() => ({ error: { message: "cleanup failed" } }));
        if (!removed.error) {
          await deleteImageMetadata(appointmentId).catch(() => ({ error: { message: "cleanup failed" } }));
        }
        return jsonResponse(origin, {
          appointmentId,
          referenceImage: "not_attached",
          message: "Your appointment request was received, but the reference image could not be attached. Contact the studio and quote your appointment reference.",
        }, 502);
      }
      if (uploaded.error) {
        const removed = await deleteImage(objectPath).catch(() => ({ error: { message: "cleanup failed" } }));
        if (!removed.error) {
          await deleteImageMetadata(appointmentId).catch(() => ({ error: { message: "cleanup failed" } }));
        }
        return jsonResponse(origin, {
          appointmentId,
          referenceImage: "not_attached",
          message: "Your appointment request was received, but the reference image could not be attached. Contact the studio and quote your appointment reference.",
        }, 502);
      }

      let ready: { error: { message?: string } | null };
      try {
        ready = await markImageReady(appointmentId);
      } catch {
        ready = { error: { message: "Image metadata could not be finalised." } };
      }
      if (ready.error) {
        const removed = await deleteImage(objectPath).catch(() => ({ error: { message: "cleanup failed" } }));
        if (!removed.error) {
          await deleteImageMetadata(appointmentId).catch(() => ({ error: { message: "cleanup failed" } }));
        }
        return jsonResponse(origin, {
          appointmentId,
          referenceImage: "not_attached",
          message: "Your appointment request was received, but the reference image could not be finalised. Contact the studio and quote your appointment reference.",
        }, 502);
      }

      return jsonResponse(origin, { appointmentId, referenceImage: "attached" }, 200);
    } catch {
      // Do not log request bodies, contact details, tokens, IP addresses or secrets.
      return jsonResponse(origin, { message: "Appointment submission is temporarily unavailable." }, 503);
    }
  };
}
