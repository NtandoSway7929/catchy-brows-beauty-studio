import { SessionVault } from "./session-vault";
import type { BrokerEnv, ProviderSession, SessionLookup, SessionUser } from "./types";

export { SessionVault };

const SESSION_COOKIE = "__Secure-cbbs_session";
const COOKIE_MAX_AGE_SECONDS = 12 * 60 * 60;
const MAX_BODY_BYTES = 16 * 1024;
const UPSTREAM_TIMEOUT_MS = 8 * 1000;

type SessionVaultStub = Pick<
  SessionVault,
  "createSession" | "readSession" | "finishRefresh" | "releaseRefresh" | "deleteSession"
>;

export type BrokerExecutionContext = Omit<ExecutionContext, "exports"> & {
  exports: ExecutionContext["exports"] & {
    SessionVault: {
      jurisdiction(region: "eu"): {
        getByName(name: string): SessionVaultStub;
      };
      getByName(name: string): SessionVaultStub;
    };
  };
};

interface SupabaseAuthResponse {
  access_token?: unknown;
  refresh_token?: unknown;
  expires_in?: unknown;
  expires_at?: unknown;
  user?: unknown;
}

function securityHeaders(extra?: HeadersInit): Headers {
  const headers = new Headers(extra);
  headers.set("Cache-Control", "no-store, max-age=0");
  headers.set("Pragma", "no-cache");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "no-referrer");
  headers.set("Vary", "Cookie, Origin");
  return headers;
}

function jsonResponse(body: unknown, status = 200, extra?: HeadersInit): Response {
  const headers = securityHeaders(extra);
  headers.set("Content-Type", "application/json; charset=utf-8");
  return new Response(JSON.stringify(body), { status, headers });
}

function emptyResponse(status: number, extra?: HeadersInit): Response {
  return new Response(null, { status, headers: securityHeaders(extra) });
}

function encodeBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function decodeCookie(request: Request): string | null {
  const header = request.headers.get("Cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0) continue;
    if (part.slice(0, separator).trim() !== SESSION_COOKIE) continue;
    const value = part.slice(separator + 1).trim();
    return /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null;
  }
  return null;
}

function sessionCookie(value: string): string {
  return SESSION_COOKIE + "=" + value +
    "; Path=/api; Max-Age=" + COOKIE_MAX_AGE_SECONDS +
    "; Secure; HttpOnly; SameSite=Strict";
}

function clearSessionCookie(): string {
  return SESSION_COOKIE + "=; Path=/api; Max-Age=0; Secure; HttpOnly; SameSite=Strict";
}

function isConfigured(env: BrokerEnv): boolean {
  try {
    const origin = new URL(env.APP_ORIGIN);
    const supabase = new URL(env.SUPABASE_URL);
    return origin.protocol === "https:" &&
      origin.origin === env.APP_ORIGIN &&
      supabase.protocol === "https:" &&
      Boolean(env.SUPABASE_ANON_KEY) &&
      Boolean(env.SESSION_ENCRYPTION_KEY);
  } catch {
    return false;
  }
}

function hasExactOrigin(request: Request, env: BrokerEnv): boolean {
  return Boolean(env.APP_ORIGIN) && request.headers.get("Origin") === env.APP_ORIGIN;
}

function isSafeReadRequest(request: Request, env: BrokerEnv): boolean {
  const origin = request.headers.get("Origin");
  const fetchSite = request.headers.get("Sec-Fetch-Site");
  return (origin === null || origin === env.APP_ORIGIN) && fetchSite !== "cross-site";
}

async function readJsonLimited(request: Request): Promise<Record<string, unknown> | null> {
  const contentLength = request.headers.get("Content-Length");
  if (contentLength !== null && Number(contentLength) > MAX_BODY_BYTES) return null;
  if (!request.body) return null;

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const result = await reader.read();
      if (result.done) break;
      total += result.value.byteLength;
      if (total > MAX_BODY_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(result.value);
    }
  } finally {
    reader.releaseLock();
  }

  try {
    const body = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      body.set(chunk, offset);
      offset += chunk.byteLength;
    }
    const parsed: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null;
  } catch {
    return null;
  }
}

function sessionFromProvider(
  value: SupabaseAuthResponse,
  now: number,
  previousUser?: SessionUser
): ProviderSession | null {
  if (
    typeof value.access_token !== "string" ||
    value.access_token.length < 10 ||
    value.access_token.length > 16_384 ||
    typeof value.refresh_token !== "string" ||
    value.refresh_token.length < 10 ||
    value.refresh_token.length > 16_384
  ) return null;

  const user = value.user && typeof value.user === "object"
    ? value.user as Record<string, unknown>
    : null;
  const userId = typeof user?.id === "string" ? user.id : previousUser?.id;
  if (!userId || userId.length > 128) return null;

  const email = typeof user?.email === "string" && user.email.length <= 254
    ? user.email
    : previousUser?.email;
  const expiresAt = typeof value.expires_at === "number" && Number.isFinite(value.expires_at)
    ? value.expires_at * 1000
    : now + (
      typeof value.expires_in === "number" && Number.isFinite(value.expires_in)
        ? Math.max(0, value.expires_in) * 1000
        : 60 * 60 * 1000
    );

  return {
    accessToken: value.access_token,
    refreshToken: value.refresh_token,
    expiresAt,
    user: { id: userId, ...(email ? { email } : {}) }
  };
}

async function hashSessionId(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return encodeBase64Url(new Uint8Array(digest));
}

type SessionVaultResolver = (ctx: BrokerExecutionContext, hash: string) => SessionVaultStub;

export interface BrokerHandler {
  fetch(request: Request, env: BrokerEnv, executionContext: ExecutionContext): Promise<Response>;
}

function getEuVault(ctx: BrokerExecutionContext, hash: string): SessionVaultStub {
  return ctx.exports.SessionVault.jurisdiction("eu").getByName(hash);
}

function supabaseEndpoint(env: BrokerEnv, path: string): URL {
  return new URL(path, env.SUPABASE_URL);
}

async function passwordSignIn(
  request: Request,
  env: BrokerEnv,
  ctx: BrokerExecutionContext,
  resolveVault: SessionVaultResolver
): Promise<Response> {
  if (!hasExactOrigin(request, env)) {
    return jsonResponse({ error: "origin_not_allowed" }, 403);
  }
  if (request.headers.get("Sec-Fetch-Site") === "cross-site") {
    return jsonResponse({ error: "origin_not_allowed" }, 403);
  }
  if (request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return jsonResponse({ error: "json_required" }, 415);
  }

  const body = await readJsonLimited(request);
  if (!body) return jsonResponse({ error: "invalid_request" }, 400);

  const email = typeof body.email === "string" ? body.email.trim() : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (
    !email ||
    email.length > 254 ||
    !password ||
    password.length > 4096
  ) return jsonResponse({ error: "invalid_credentials" }, 400);

  let upstream: Response;
  try {
    upstream = await fetch(supabaseEndpoint(env, "/auth/v1/token?grant_type=password"), {
      method: "POST",
      headers: {
        apikey: env.SUPABASE_ANON_KEY,
        "Content-Type": "application/json",
        Accept: "application/json"
      },
      body: JSON.stringify({ email, password }),
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      redirect: "error"
    });
  } catch {
    return jsonResponse({ error: "authentication_unavailable" }, 503);
  }

  if (!upstream.ok) {
    if (upstream.status === 429) return jsonResponse({ error: "authentication_temporarily_limited" }, 429);
    if (upstream.status >= 500) return jsonResponse({ error: "authentication_unavailable" }, 503);
    return jsonResponse({ error: "invalid_credentials" }, 401);
  }

  const providerData = await upstream.json().catch(() => null) as SupabaseAuthResponse | null;
  const now = Date.now();
  const session = providerData ? sessionFromProvider(providerData, now) : null;
  if (!session) return jsonResponse({ error: "authentication_unavailable" }, 503);

  const sid = encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  const vault = resolveVault(ctx, await hashSessionId(sid));
  try {
    await vault.createSession(session, now);
  } catch {
    return jsonResponse({ error: "session_unavailable" }, 503);
  }

  return jsonResponse(
    { user: session.user },
    200,
    { "Set-Cookie": sessionCookie(sid) }
  );
}

async function readBrowserSession(
  request: Request,
  env: BrokerEnv,
  ctx: BrokerExecutionContext,
  resolveVault: SessionVaultResolver
): Promise<Response> {
  if (!isSafeReadRequest(request, env)) {
    return jsonResponse({ error: "origin_not_allowed" }, 403);
  }

  const sid = decodeCookie(request);
  if (!sid) {
    return jsonResponse({ error: "not_authenticated" }, 401);
  }

  const vault = resolveVault(ctx, await hashSessionId(sid));
  let lookup: SessionLookup;
  try {
    lookup = await vault.readSession(Date.now());
  } catch {
    return jsonResponse({ error: "session_unavailable" }, 503);
  }

  if (lookup.status === "missing") {
    return jsonResponse(
      { error: "not_authenticated" },
      401,
      { "Set-Cookie": clearSessionCookie() }
    );
  }
  if (lookup.status === "refreshing") {
    return jsonResponse({ error: "session_refreshing" }, 503, { "Retry-After": "1" });
  }

  let session = lookup.session;
  if (lookup.status === "refresh") {
    let upstream: Response;
    try {
      upstream = await fetch(supabaseEndpoint(env, "/auth/v1/token?grant_type=refresh_token"), {
        method: "POST",
        headers: {
          apikey: env.SUPABASE_ANON_KEY,
          "Content-Type": "application/json",
          Accept: "application/json"
        },
        body: JSON.stringify({ refresh_token: session.refreshToken }),
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      redirect: "error"
      });
    } catch {
      await vault.releaseRefresh();
      return jsonResponse({ error: "session_refresh_unavailable" }, 503);
    }

    if (!upstream.ok) {
      if (upstream.status >= 500 || upstream.status === 429) {
        await vault.releaseRefresh();
        return jsonResponse({ error: "session_refresh_unavailable" }, 503);
      }
      await vault.deleteSession();
      return jsonResponse(
        { error: "not_authenticated" },
        401,
        { "Set-Cookie": clearSessionCookie() }
      );
    }

    const providerData = await upstream.json().catch(() => null) as SupabaseAuthResponse | null;
    const refreshed = providerData
      ? sessionFromProvider(providerData, Date.now(), session.user)
      : null;
    if (!refreshed) {
      await vault.deleteSession();
      return jsonResponse(
        { error: "not_authenticated" },
        401,
        { "Set-Cookie": clearSessionCookie() }
      );
    }

    try {
      const saved = await vault.finishRefresh(refreshed, Date.now());
      if (!saved) {
        return jsonResponse(
          { error: "not_authenticated" },
          401,
          { "Set-Cookie": clearSessionCookie() }
        );
      }
      session = refreshed;
    } catch {
      await vault.releaseRefresh();
      return jsonResponse({ error: "session_refresh_unavailable" }, 503);
    }
  }

  return jsonResponse({ user: session.user });
}

async function signOut(
  request: Request,
  env: BrokerEnv,
  ctx: BrokerExecutionContext,
  resolveVault: SessionVaultResolver
): Promise<Response> {
  if (!hasExactOrigin(request, env)) {
    return jsonResponse({ error: "origin_not_allowed" }, 403);
  }
  if (request.headers.get("Sec-Fetch-Site") === "cross-site") {
    return jsonResponse({ error: "origin_not_allowed" }, 403);
  }

  const sid = decodeCookie(request);
  if (sid) {
    const vault = resolveVault(ctx, await hashSessionId(sid));
    const session = await vault.deleteSession().catch(() => null);
    if (session) {
      try {
        await fetch(supabaseEndpoint(env, "/auth/v1/logout"), {
          method: "POST",
          headers: {
            apikey: env.SUPABASE_ANON_KEY,
            Authorization: "Bearer " + session.accessToken
          },
          signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      redirect: "error"
        });
      } catch {
        // The local session is already destroyed; provider logout is best-effort.
      }
    }
  }

  return emptyResponse(204, { "Set-Cookie": clearSessionCookie() });
}

export function createSessionBroker(
  resolveVault: SessionVaultResolver = getEuVault
): BrokerHandler {
  return {
    async fetch(
      request: Request,
      env: BrokerEnv,
      executionContext: ExecutionContext
    ): Promise<Response> {
      const url = new URL(request.url);
      if (url.pathname !== "/api/session") {
        return jsonResponse({ error: "not_found" }, 404);
      }
      if (!isConfigured(env)) {
        return jsonResponse({ error: "session_broker_not_configured" }, 503);
      }

      const ctx = executionContext as BrokerExecutionContext;
      if (request.method === "POST") return passwordSignIn(request, env, ctx, resolveVault);
      if (request.method === "GET") return readBrowserSession(request, env, ctx, resolveVault);
      if (request.method === "DELETE") return signOut(request, env, ctx, resolveVault);
      return jsonResponse({ error: "method_not_allowed" }, 405, { Allow: "GET, POST, DELETE" });
    }
  };
}

export default createSessionBroker();
