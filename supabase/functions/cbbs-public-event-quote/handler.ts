export type RpcName =
  | "cbbs_allow_public_event_quote_request"
  | "cbbs_public_get_event_quote"
  | "cbbs_public_respond_to_event_quote";

export type RpcResult = {
  data: unknown;
  error: { message?: string; code?: string } | null;
};

export type EventQuoteDependencies = {
  env: (name: string) => string;
  rpc: (name: RpcName, args: Record<string, unknown>) => Promise<RpcResult>;
  fetcher?: typeof fetch;
};

type QuoteRequest = {
  action: "view" | "respond";
  token: string;
  decision?: "accepted" | "declined";
  customerNote: string | null;
  turnstileToken: string;
};

const TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const TOKEN_PATTERN = /^[0-9a-f]{64}$/;
const ACTIONS = {
  view: "cbbs_event_quote_view",
  respond: "cbbs_event_quote_response",
} as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function responseHeaders(origin: string) {
  return new Headers({
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "apikey, content-type, x-client-info",
    "Access-Control-Max-Age": "86400",
    "Cache-Control": "no-store, private",
    "Content-Type": "application/json; charset=utf-8",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "Vary": "Origin",
  });
}

function jsonResponse(origin: string, payload: Record<string, unknown>, status: number) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: responseHeaders(origin),
  });
}

function trustedClientIp(request: Request): string | null {
  // Trust only the ingress-provided CF header; never caller-controlled forwarding headers.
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

async function hashQuoteToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(token),
  );
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function parseRequest(value: unknown): QuoteRequest | null {
  if (!isRecord(value)) return null;

  const action = value.action;
  const token = typeof value.token === "string" ? value.token.toLowerCase() : "";
  const decision = value.decision;
  const customerNote = value.customerNote === null || value.customerNote === undefined
    ? null
    : typeof value.customerNote === "string" ? value.customerNote.trim() : null;
  const turnstileToken = typeof value.turnstileToken === "string" ? value.turnstileToken : "";

  if (action !== "view" && action !== "respond") return null;
  if (!TOKEN_PATTERN.test(token)) return null;
  if (turnstileToken.length < 1 || turnstileToken.length > 2048) return null;
  if (value.customerNote !== null && value.customerNote !== undefined
      && typeof value.customerNote !== "string") return null;
  if (customerNote !== null && customerNote.length > 1000) return null;

  if (action === "respond" && decision !== "accepted" && decision !== "declined") return null;

  return {
    action,
    token,
    decision: action === "respond" ? decision as "accepted" | "declined" : undefined,
    customerNote,
    turnstileToken,
  };
}

export function createHandler(dependencies: EventQuoteDependencies) {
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
      return jsonResponse(origin, { message: "The quote service is unavailable in this execution region." }, 503);
    }

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: responseHeaders(origin) });
    }
    if (request.method !== "POST") {
      return jsonResponse(origin, { message: "Method not allowed." }, 405);
    }
    if (!(request.headers.get("content-type") ?? "").toLowerCase().includes("application/json")) {
      return jsonResponse(origin, { message: "A JSON request is required." }, 415);
    }

    const contentLength = Number(request.headers.get("content-length") ?? 0);
    if (contentLength > 8192) {
      return jsonResponse(origin, { message: "The request is too large." }, 413);
    }

    const turnstileSecret = dependencies.env("TURNSTILE_SECRET_KEY");
    const expectedHostname = dependencies.env("CBBS_TURNSTILE_EXPECTED_HOSTNAME").toLowerCase();
    const hmacSecret = dependencies.env("CBBS_RATE_LIMIT_HMAC_SECRET");
    if (!turnstileSecret || !expectedHostname || hmacSecret.length < 32) {
      return jsonResponse(origin, { message: "The quote service is temporarily unavailable." }, 503);
    }

    let body: unknown;
    try {
      const rawBody = await request.text();
      if (new TextEncoder().encode(rawBody).byteLength > 8192) {
        return jsonResponse(origin, { message: "The request is too large." }, 413);
      }
      body = JSON.parse(rawBody);
    } catch {
      return jsonResponse(origin, { message: "The request body is not valid JSON." }, 400);
    }

    const input = parseRequest(body);
    if (!input) {
      return jsonResponse(origin, { message: "The quote response request is invalid." }, 400);
    }

    const clientIp = trustedClientIp(request);
    if (!clientIp) {
      return jsonResponse(origin, { message: "The quote service is temporarily unavailable." }, 503);
    }

    try {
      // Rate-limit before the external challenge verifier to protect both services.
      const fingerprint = await hmacFingerprint(clientIp, hmacSecret);
      const rate = await dependencies.rpc("cbbs_allow_public_event_quote_request", {
        p_request_fingerprint: fingerprint,
      });
      if (rate.error) {
        return jsonResponse(origin, { message: "The quote service is temporarily unavailable." }, 503);
      }
      if (rate.data !== true) {
        const limited = jsonResponse(origin, {
          message: "Too many quote-link requests were made from this network. Try again later.",
        }, 429);
        limited.headers.set("Retry-After", "3600");
        return limited;
      }

      const verifyForm = new FormData();
      verifyForm.set("secret", turnstileSecret);
      verifyForm.set("response", input.turnstileToken);
      verifyForm.set("remoteip", clientIp);
      const verifyResponse = await fetcher(TURNSTILE_VERIFY_URL, {
        method: "POST",
        body: verifyForm,
      });
      if (!verifyResponse.ok) {
        return jsonResponse(origin, { message: "The security check is temporarily unavailable. Please try again." }, 503);
      }

      const verification = await verifyResponse.json().catch(() => null) as
        | { success?: boolean; hostname?: string; action?: string }
        | null;
      if (
        verification?.success !== true
        || verification.hostname?.toLowerCase() !== expectedHostname
        || verification.action !== ACTIONS[input.action]
      ) {
        return jsonResponse(origin, {
          message: "The security check expired or could not be verified. Complete it again.",
        }, 403);
      }

      const tokenHash = await hashQuoteToken(input.token);
      if (input.action === "view") {
        const result = await dependencies.rpc("cbbs_public_get_event_quote", {
          p_token_hash: tokenHash,
        });
        if (result.error || !isRecord(result.data) || typeof result.data.status !== "string") {
          return jsonResponse(origin, { message: "This quote link is unavailable or has expired." }, 404);
        }
        return jsonResponse(origin, { quote: result.data }, 200);
      }

      const result = await dependencies.rpc("cbbs_public_respond_to_event_quote", {
        p_token_hash: tokenHash,
        p_decision: input.decision,
        p_customer_note: input.customerNote,
      });
      if (result.error || !isRecord(result.data) || typeof result.data.status !== "string") {
        return jsonResponse(origin, { message: "The quote response could not be recorded. The link may have expired." }, 409);
      }
      return jsonResponse(origin, { result: result.data }, 200);
    } catch {
      // Do not log quote tokens, request bodies, contact details, IP addresses or secrets.
      return jsonResponse(origin, { message: "The quote service is temporarily unavailable." }, 503);
    }
  };
}
