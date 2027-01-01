import { RateGate } from "./rate-gate";
import { SessionVault } from "./session-vault";
import type { BrokerEnv, ProviderSession, SessionLookup, SessionUser } from "./types";

export { RateGate, SessionVault };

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
    RateGate: {
      jurisdiction(region: "eu"): {
        getByName(name: string): RateGateStub;
      };
      getByName(name: string): RateGateStub;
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

function decodeBase64Url(value: string): Uint8Array {
  const normalised = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalised + "=".repeat((4 - (normalised.length % 4)) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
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


function configuredAssetOrigin(env: BrokerEnv): URL | null {
  try {
    const origin = new URL(env.ASSET_ORIGIN);
    if (
      origin.protocol !== "https:" ||
      origin.origin !== env.ASSET_ORIGIN ||
      origin.hostname !== "catchybrowsbeautystudio.co.za"
    ) {
      return null;
    }
    return origin;
  } catch {
    return null;
  }
}

async function proxyAdminAsset(request: Request, env: BrokerEnv): Promise<Response> {
  const requestUrl = new URL(request.url);

  if (requestUrl.pathname === "/") {
    return new Response(null, {
      status: 308,
      headers: {
        "Location": "/studio/",
        "Cache-Control": "no-store",
        "X-Robots-Tag": "noindex, nofollow, noarchive"
      }
    });
  }

  if (request.method !== "GET" && request.method !== "HEAD") {
    return jsonResponse({ error: "method_not_allowed" }, 405, { Allow: "GET, HEAD" });
  }

  const assetOrigin = configuredAssetOrigin(env);
  if (!assetOrigin) {
    return jsonResponse({ error: "admin_assets_not_configured" }, 503);
  }

  const assetUrl = new URL(requestUrl.pathname + requestUrl.search, assetOrigin);
  const assetHeaders = new Headers();
  for (const name of ["Accept", "Accept-Language", "Range", "If-None-Match", "If-Modified-Since"]) {
    const value = request.headers.get(name);
    if (value) assetHeaders.set(name, value);
  }

  let upstream: Response;
  try {
    upstream = await fetch(new Request(assetUrl, {
      method: request.method,
      headers: assetHeaders,
      redirect: "manual"
    }));
  } catch {
    return jsonResponse({ error: "admin_assets_unavailable" }, 502);
  }

  const responseHeaders = new Headers(upstream.headers);
  responseHeaders.set("X-Robots-Tag", "noindex, nofollow, noarchive");
  responseHeaders.set("X-Content-Type-Options", "nosniff");
  responseHeaders.set("Referrer-Policy", "no-referrer");
  responseHeaders.delete("Set-Cookie");
  responseHeaders.delete("Access-Control-Allow-Origin");
  responseHeaders.delete("Access-Control-Allow-Credentials");

  const location = responseHeaders.get("Location");
  if (location) {
    try {
      const target = new URL(location, assetOrigin);
      if (target.origin === assetOrigin.origin) {
        responseHeaders.set(
          "Location",
          new URL(target.pathname + target.search + target.hash, requestUrl.origin).toString()
        );
      }
    } catch {
      // Preserve an upstream Location header that is not a valid URL.
    }
  }

  return new Response(request.method === "HEAD" ? null : upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: responseHeaders
  });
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
type RateGateStub = Pick<RateGate, "consume">;
type RateGateResolver = (ctx: BrokerExecutionContext, hash: string) => RateGateStub;

const RATE_POLICIES = {
  signInIp: { capacity: 12, refillIntervalMs: 75_000 },
  signInAccount: { capacity: 6, refillIntervalMs: 150_000 },
  mfaStatus: { capacity: 60, refillIntervalMs: 1_000 },
  mfaFactors: { capacity: 30, refillIntervalMs: 2_000 },
  mfaEnroll: { capacity: 3, refillIntervalMs: 1_200_000 },
  mfaChallenge: { capacity: 8, refillIntervalMs: 60_000 },
  mfaVerify: { capacity: 5, refillIntervalMs: 300_000 },
  mfaRemove: { capacity: 5, refillIntervalMs: 3_600_000 },
  ownerApi: { capacity: 90, refillIntervalMs: 1_000 },
  customerApi: { capacity: 60, refillIntervalMs: 1_000 },
  customerSignUpIp: { capacity: 5, refillIntervalMs: 3_600_000 },
  customerSignUpAccount: { capacity: 3, refillIntervalMs: 3_600_000 }
} as const;

export interface BrokerHandler {
  fetch(request: Request, env: BrokerEnv, executionContext: ExecutionContext): Promise<Response>;
}

function getEuVault(ctx: BrokerExecutionContext, hash: string): SessionVaultStub {
  return ctx.exports.SessionVault.jurisdiction("eu").getByName(hash);
}

function getEuRateGate(ctx: BrokerExecutionContext, hash: string): RateGateStub {
  return ctx.exports.RateGate.jurisdiction("eu").getByName(hash);
}

async function rateGateIdentity(
  env: BrokerEnv,
  scope: string,
  subject: string
): Promise<{ shardName: string; bucketKey: string }> {
  const rawSecret = decodeBase64Url(env.SESSION_ENCRYPTION_KEY);
  if (rawSecret.byteLength !== 32) throw new Error("Session key is not valid for rate-limit key derivation.");

  const baseKey = await crypto.subtle.importKey(
    "raw",
    toArrayBuffer(rawSecret),
    "HKDF",
    false,
    ["deriveKey"]
  );
  const hmacKey = await crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: toArrayBuffer(new TextEncoder().encode("cbbs-rate-limit-hkdf-salt-v1")),
      info: toArrayBuffer(new TextEncoder().encode("cbbs-rate-limit-identity-hmac-v1"))
    },
    baseKey,
    { name: "HMAC", hash: "SHA-256", length: 256 },
    false,
    ["sign"]
  );
  const identity = new TextEncoder().encode("cbbs-rate-limit:v1:" + scope + ":" + subject);
  const digest = new Uint8Array(await crypto.subtle.sign("HMAC", hmacKey, toArrayBuffer(identity)));
  const shard = digest[0].toString(16).padStart(2, "0");
  return {
    shardName: "cbbs-rate-v1-" + shard,
    bucketKey: encodeBase64Url(digest)
  };
}

async function enforceRateLimit(
  env: BrokerEnv,
  ctx: BrokerExecutionContext,
  resolveRateGate: RateGateResolver,
  scope: string,
  subject: string,
  policy: { capacity: number; refillIntervalMs: number }
): Promise<Response | null> {
  try {
    const identity = await rateGateIdentity(env, scope, subject);
    const decision = await resolveRateGate(ctx, identity.shardName).consume(
      identity.bucketKey,
      policy.capacity,
      policy.refillIntervalMs,
      Date.now()
    );
    if (decision.allowed) return null;
    const retrySeconds = Math.max(1, Math.ceil(decision.retryAfterMs / 1000));
    return jsonResponse(
      { error: "rate_limited", retry_after_seconds: retrySeconds },
      429,
      { "Retry-After": String(retrySeconds) }
    );
  } catch {
    // Authentication and MFA writes fail closed if the strict limiter is unavailable.
    return jsonResponse({ error: "rate_limit_unavailable" }, 503);
  }
}

async function enforceSessionRateLimit(
  request: Request,
  env: BrokerEnv,
  ctx: BrokerExecutionContext,
  resolveRateGate: RateGateResolver,
  scope: string,
  policy: { capacity: number; refillIntervalMs: number }
): Promise<Response | null> {
  const sid = decodeCookie(request);
  if (!sid) return null;
  return enforceRateLimit(env, ctx, resolveRateGate, scope + ":session", sid, policy);
}

async function enforceUserRateLimit(
  env: BrokerEnv,
  ctx: BrokerExecutionContext,
  resolveRateGate: RateGateResolver,
  scope: string,
  userId: string,
  policy: { capacity: number; refillIntervalMs: number }
): Promise<Response | null> {
  return enforceRateLimit(env, ctx, resolveRateGate, scope + ":user", userId, policy);
}

function supabaseEndpoint(env: BrokerEnv, path: string): URL {
  return new URL(path, env.SUPABASE_URL);
}

async function passwordSignIn(
  request: Request,
  env: BrokerEnv,
  ctx: BrokerExecutionContext,
  resolveVault: SessionVaultResolver,
  resolveRateGate: RateGateResolver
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

  const clientIp = request.headers.get("CF-Connecting-IP")?.trim() ?? "";
  if (!clientIp || clientIp.length > 64 || /[\s,]/.test(clientIp)) {
    return jsonResponse({ error: "client_ip_unavailable" }, 503);
  }
  const ipLimit = await enforceRateLimit(
    env,
    ctx,
    resolveRateGate,
    "signin:ip",
    clientIp,
    RATE_POLICIES.signInIp
  );
  if (ipLimit) return ipLimit;

  const accountLimit = await enforceRateLimit(
    env,
    ctx,
    resolveRateGate,
    "signin:account",
    email.normalize("NFKC").toLowerCase(),
    RATE_POLICIES.signInAccount
  );
  if (accountLimit) return accountLimit;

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

interface LoadedSession {
  session: ProviderSession;
  vault: SessionVaultStub;
}

type SessionLoadResult = { ok: true; value: LoadedSession } | { ok: false; response: Response };

type ProviderResult =
  | { ok: true; data: unknown; status: number }
  | { ok: false; status: number };

interface OwnerMfaStatus {
  is_owner: boolean;
  current_aal: string;
  required_aal: string;
  access_granted: boolean;
}

const FACTOR_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CHALLENGE_ID_PATTERN = FACTOR_ID_PATTERN;

function validFactorId(value: string): boolean {
  return FACTOR_ID_PATTERN.test(value);
}

function providerError(status: number, operation: string): Response {
  if (status === 401) return jsonResponse({ error: "not_authenticated" }, 401);
  if (status === 403) return jsonResponse({ error: "operation_not_allowed" }, 403);
  if (status === 404) return jsonResponse({ error: "factor_not_found" }, 404);
  if (status === 409) return jsonResponse({ error: "factor_conflict" }, 409);
  if (status === 422 || status === 400) return jsonResponse({ error: "invalid_mfa_request" }, 400);
  if (status === 429) return jsonResponse({ error: operation + "_temporarily_limited" }, 429);
  return jsonResponse({ error: operation + "_unavailable" }, 502);
}

async function callSupabase(
  env: BrokerEnv,
  session: ProviderSession,
  path: string,
  method: "GET" | "POST" | "DELETE",
  body?: unknown
): Promise<ProviderResult> {
  try {
    const response = await fetch(supabaseEndpoint(env, path), {
      method,
      headers: {
        apikey: env.SUPABASE_ANON_KEY,
        Authorization: "Bearer " + session.accessToken,
        Accept: "application/json",
        ...(body !== undefined ? { "Content-Type": "application/json" } : {})
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      redirect: "error"
    });
    if (!response.ok) return { ok: false, status: response.status };
    if (response.status === 204) return { ok: true, data: null, status: response.status };
    const data = await response.json().catch(() => null);
    return { ok: true, data, status: response.status };
  } catch {
    return { ok: false, status: 0 };
  }
}

async function loadAuthenticatedSession(
  request: Request,
  env: BrokerEnv,
  ctx: BrokerExecutionContext,
  resolveVault: SessionVaultResolver,
  access: "read" | "write"
): Promise<SessionLoadResult> {
  const allowed = access === "write"
    ? hasExactOrigin(request, env) && request.headers.get("Sec-Fetch-Site") !== "cross-site"
    : isSafeReadRequest(request, env);
  if (!allowed) {
    return { ok: false, response: jsonResponse({ error: "origin_not_allowed" }, 403) };
  }

  const sid = decodeCookie(request);
  if (!sid) {
    return { ok: false, response: jsonResponse({ error: "not_authenticated" }, 401) };
  }

  const vault = resolveVault(ctx, await hashSessionId(sid));
  let lookup: SessionLookup;
  try {
    lookup = await vault.readSession(Date.now());
  } catch {
    return { ok: false, response: jsonResponse({ error: "session_unavailable" }, 503) };
  }

  if (lookup.status === "missing") {
    return {
      ok: false,
      response: jsonResponse(
        { error: "not_authenticated" },
        401,
        { "Set-Cookie": clearSessionCookie() }
      )
    };
  }
  if (lookup.status === "refreshing") {
    return {
      ok: false,
      response: jsonResponse({ error: "session_refreshing" }, 503, { "Retry-After": "1" })
    };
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
      return { ok: false, response: jsonResponse({ error: "session_refresh_unavailable" }, 503) };
    }

    if (!upstream.ok) {
      if (upstream.status >= 500 || upstream.status === 429) {
        await vault.releaseRefresh();
        return { ok: false, response: jsonResponse({ error: "session_refresh_unavailable" }, 503) };
      }
      await vault.deleteSession();
      return {
        ok: false,
        response: jsonResponse(
          { error: "not_authenticated" },
          401,
          { "Set-Cookie": clearSessionCookie() }
        )
      };
    }

    const providerData = await upstream.json().catch(() => null) as SupabaseAuthResponse | null;
    const refreshed = providerData
      ? sessionFromProvider(providerData, Date.now(), session.user)
      : null;
    if (!refreshed) {
      await vault.deleteSession();
      return {
        ok: false,
        response: jsonResponse(
          { error: "not_authenticated" },
          401,
          { "Set-Cookie": clearSessionCookie() }
        )
      };
    }

    try {
      const saved = await vault.finishRefresh(refreshed, Date.now());
      if (!saved) {
        return {
          ok: false,
          response: jsonResponse(
            { error: "not_authenticated" },
            401,
            { "Set-Cookie": clearSessionCookie() }
          )
        };
      }
      session = refreshed;
    } catch {
      await vault.releaseRefresh();
      return { ok: false, response: jsonResponse({ error: "session_refresh_unavailable" }, 503) };
    }
  }

  return { ok: true, value: { session, vault } };
}

async function readOwnerMfaStatus(
  env: BrokerEnv,
  session: ProviderSession
): Promise<OwnerMfaStatus | null> {
  const result = await callSupabase(
    env,
    session,
    "/rest/v1/rpc/cbbs_owner_mfa_status",
    "POST",
    {}
  );
  if (!result.ok || !result.data || typeof result.data !== "object") return null;
  const value = result.data as Record<string, unknown>;
  if (
    typeof value.is_owner !== "boolean" ||
    typeof value.current_aal !== "string" ||
    typeof value.required_aal !== "string" ||
    typeof value.access_granted !== "boolean"
  ) return null;
  return {
    is_owner: value.is_owner,
    current_aal: value.current_aal,
    required_aal: value.required_aal,
    access_granted: value.access_granted
  };
}

interface SafeFactor {
  id: string;
  factor_type: "totp" | "phone";
  status: "verified" | "unverified";
  friendly_name?: string;
}

function safeFactors(value: unknown): SafeFactor[] {
  if (!value || typeof value !== "object") return [];
  const source = value as Record<string, unknown>;
  const all = Array.isArray(source.all)
    ? source.all
    : Array.isArray(source.factors)
      ? source.factors
      : [
        ...(Array.isArray(source.totp) ? source.totp : []),
        ...(Array.isArray(source.phone) ? source.phone : [])
      ];
  const result: SafeFactor[] = [];
  const seen = new Set<string>();
  for (const item of all) {
    if (!item || typeof item !== "object") continue;
    const factor = item as Record<string, unknown>;
    if (
      typeof factor.id !== "string" ||
      !validFactorId(factor.id) ||
      (factor.factor_type !== "totp" && factor.factor_type !== "phone") ||
      (factor.status !== "verified" && factor.status !== "unverified") ||
      seen.has(factor.id)
    ) continue;
    seen.add(factor.id);
    result.push({
      id: factor.id,
      factor_type: factor.factor_type,
      status: factor.status,
      ...(typeof factor.friendly_name === "string" && factor.friendly_name.length <= 120
        ? { friendly_name: factor.friendly_name }
        : {})
    });
  }
  return result;
}

async function listMfaFactors(env: BrokerEnv, session: ProviderSession): Promise<SafeFactor[] | Response> {
  // Supabase Auth exposes the signed-in user's MFA factors on GET /user.
  // The JavaScript Auth client implements listFactors() by reading user.factors.
  const result = await callSupabase(env, session, "/auth/v1/user", "GET");
  if (!result.ok) return providerError(result.status, "factor_list");
  if (!result.data || typeof result.data !== "object") {
    return jsonResponse({ error: "factor_list_unavailable" }, 502);
  }
  const factors = (result.data as Record<string, unknown>).factors;
  if (factors !== undefined && factors !== null && !Array.isArray(factors)) {
    return jsonResponse({ error: "factor_list_unavailable" }, 502);
  }
  return safeFactors({ factors: Array.isArray(factors) ? factors : [] });
}

async function readBrowserSession(
  request: Request,
  env: BrokerEnv,
  ctx: BrokerExecutionContext,
  resolveVault: SessionVaultResolver
): Promise<Response> {
  const loaded = await loadAuthenticatedSession(request, env, ctx, resolveVault, "read");
  if (!loaded.ok) return loaded.response;
  return jsonResponse({ user: loaded.value.session.user });
}

async function readMfaStatus(
  request: Request,
  env: BrokerEnv,
  ctx: BrokerExecutionContext,
  resolveVault: SessionVaultResolver,
  resolveRateGate: RateGateResolver
): Promise<Response> {
  const limited = await enforceSessionRateLimit(
    request, env, ctx, resolveRateGate, "mfa:status", RATE_POLICIES.mfaStatus
  );
  if (limited) return limited;
  const loaded = await loadAuthenticatedSession(request, env, ctx, resolveVault, "read");
  if (!loaded.ok) return loaded.response;

  const status = await readOwnerMfaStatus(env, loaded.value.session);
  if (!status) return jsonResponse({ error: "owner_status_unavailable" }, 503);
  return jsonResponse(status);
}

async function readMfaFactors(
  request: Request,
  env: BrokerEnv,
  ctx: BrokerExecutionContext,
  resolveVault: SessionVaultResolver,
  resolveRateGate: RateGateResolver
): Promise<Response> {
  const limited = await enforceSessionRateLimit(
    request, env, ctx, resolveRateGate, "mfa:factors", RATE_POLICIES.mfaFactors
  );
  if (limited) return limited;
  const loaded = await loadAuthenticatedSession(request, env, ctx, resolveVault, "read");
  if (!loaded.ok) return loaded.response;

  const factors = await listMfaFactors(env, loaded.value.session);
  return factors instanceof Response ? factors : jsonResponse({ all: factors });
}

function requireJson(request: Request): Response | null {
  return request.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() === "application/json"
    ? null
    : jsonResponse({ error: "json_required" }, 415);
}

async function enrolTotpFactor(
  request: Request,
  env: BrokerEnv,
  ctx: BrokerExecutionContext,
  resolveVault: SessionVaultResolver,
  resolveRateGate: RateGateResolver
): Promise<Response> {
  const sessionLimited = await enforceSessionRateLimit(
    request, env, ctx, resolveRateGate, "mfa:enrol", RATE_POLICIES.mfaEnroll
  );
  if (sessionLimited) return sessionLimited;
  const loaded = await loadAuthenticatedSession(request, env, ctx, resolveVault, "write");
  if (!loaded.ok) return loaded.response;
  const userLimited = await enforceUserRateLimit(
    env, ctx, resolveRateGate, "mfa:enrol", loaded.value.session.user.id, RATE_POLICIES.mfaEnroll
  );
  if (userLimited) return userLimited;
  const contentTypeError = requireJson(request);
  if (contentTypeError) return contentTypeError;

  const body = await readJsonLimited(request);
  if (!body || (body.factor_type !== undefined && body.factor_type !== "totp")) {
    return jsonResponse({ error: "totp_only" }, 400);
  }
  const friendlyName = typeof body.friendly_name === "string" ? body.friendly_name.trim() : "CBBS studio owner";
  if (!friendlyName || friendlyName.length > 80) return jsonResponse({ error: "invalid_friendly_name" }, 400);
  if (body.issuer !== undefined && body.issuer !== "Catchy Brows Beauty Studio") {
    return jsonResponse({ error: "invalid_issuer" }, 400);
  }

  const result = await callSupabase(env, loaded.value.session, "/auth/v1/factors", "POST", {
    factor_type: "totp",
    friendly_name: friendlyName,
    issuer: "Catchy Brows Beauty Studio"
  });
  if (!result.ok) return providerError(result.status, "factor_enrolment");
  if (!result.data || typeof result.data !== "object") {
    return jsonResponse({ error: "factor_enrolment_unavailable" }, 502);
  }

  const factor = result.data as Record<string, unknown>;
  const totp = factor.totp && typeof factor.totp === "object"
    ? factor.totp as Record<string, unknown>
    : null;
  if (
    typeof factor.id !== "string" ||
    !validFactorId(factor.id) ||
    !totp ||
    typeof totp.qr_code !== "string" ||
    typeof totp.secret !== "string" ||
    typeof totp.uri !== "string"
  ) return jsonResponse({ error: "factor_enrolment_unavailable" }, 502);

  // The TOTP seed is returned only to the signed-in user over this no-store,
  // same-origin response. It is never written to the Durable Object or logs.
  return jsonResponse({
    id: factor.id,
    type: "totp",
    friendly_name: typeof factor.friendly_name === "string" ? factor.friendly_name : friendlyName,
    totp: { qr_code: totp.qr_code, secret: totp.secret, uri: totp.uri }
  });
}

async function createMfaChallenge(
  request: Request,
  env: BrokerEnv,
  ctx: BrokerExecutionContext,
  resolveVault: SessionVaultResolver,
  resolveRateGate: RateGateResolver,
  factorId: string
): Promise<Response> {
  const sessionLimited = await enforceSessionRateLimit(
    request, env, ctx, resolveRateGate, "mfa:challenge", RATE_POLICIES.mfaChallenge
  );
  if (sessionLimited) return sessionLimited;
  const loaded = await loadAuthenticatedSession(request, env, ctx, resolveVault, "write");
  if (!loaded.ok) return loaded.response;
  const userLimited = await enforceUserRateLimit(
    env, ctx, resolveRateGate, "mfa:challenge",
    loaded.value.session.user.id, RATE_POLICIES.mfaChallenge
  );
  if (userLimited) return userLimited;
  const factorLimited = await enforceRateLimit(
    env, ctx, resolveRateGate, "mfa:challenge:factor",
    factorId, RATE_POLICIES.mfaChallenge
  );
  if (factorLimited) return factorLimited;
  if (!validFactorId(factorId)) return jsonResponse({ error: "invalid_factor_id" }, 400);
  const contentTypeError = requireJson(request);
  if (contentTypeError) return contentTypeError;
  const body = await readJsonLimited(request);
  if (!body || Object.keys(body).length !== 0) return jsonResponse({ error: "invalid_request" }, 400);

  const result = await callSupabase(
    env,
    loaded.value.session,
    "/auth/v1/factors/" + factorId + "/challenge",
    "POST",
    {}
  );
  if (!result.ok) return providerError(result.status, "mfa_challenge");
  const challenge = result.data && typeof result.data === "object"
    ? result.data as Record<string, unknown>
    : null;
  if (!challenge || typeof challenge.id !== "string" || !CHALLENGE_ID_PATTERN.test(challenge.id)) {
    return jsonResponse({ error: "mfa_challenge_unavailable" }, 502);
  }
  return jsonResponse({ id: challenge.id });
}

async function verifyMfaChallenge(
  request: Request,
  env: BrokerEnv,
  ctx: BrokerExecutionContext,
  resolveVault: SessionVaultResolver,
  resolveRateGate: RateGateResolver,
  factorId: string
): Promise<Response> {
  const sessionLimited = await enforceSessionRateLimit(
    request, env, ctx, resolveRateGate, "mfa:verify", RATE_POLICIES.mfaVerify
  );
  if (sessionLimited) return sessionLimited;
  const loaded = await loadAuthenticatedSession(request, env, ctx, resolveVault, "write");
  if (!loaded.ok) return loaded.response;
  const userLimited = await enforceUserRateLimit(
    env, ctx, resolveRateGate, "mfa:verify",
    loaded.value.session.user.id, RATE_POLICIES.mfaVerify
  );
  if (userLimited) return userLimited;
  const factorLimited = await enforceRateLimit(
    env, ctx, resolveRateGate, "mfa:verify:factor",
    factorId, RATE_POLICIES.mfaVerify
  );
  if (factorLimited) return factorLimited;
  if (!validFactorId(factorId)) return jsonResponse({ error: "invalid_factor_id" }, 400);
  const contentTypeError = requireJson(request);
  if (contentTypeError) return contentTypeError;
  const body = await readJsonLimited(request);
  if (
    !body ||
    typeof body.challenge_id !== "string" ||
    !CHALLENGE_ID_PATTERN.test(body.challenge_id) ||
    typeof body.code !== "string" ||
    !/^\d{6}$/.test(body.code)
  ) return jsonResponse({ error: "invalid_mfa_code" }, 400);

  const result = await callSupabase(
    env,
    loaded.value.session,
    "/auth/v1/factors/" + factorId + "/verify",
    "POST",
    { challenge_id: body.challenge_id, code: body.code }
  );
  if (!result.ok) return providerError(result.status, "mfa_verification");
  if (!result.data || typeof result.data !== "object") {
    return jsonResponse({ error: "mfa_verification_unavailable" }, 502);
  }

  const upgraded = sessionFromProvider(
    result.data as SupabaseAuthResponse,
    Date.now(),
    loaded.value.session.user
  );
  if (!upgraded) return jsonResponse({ error: "mfa_session_unavailable" }, 502);

  // Verification returns a newly elevated session. Replace the encrypted
  // server-side token pair before checking the database's authoritative status.
  try {
    const persisted = await loaded.value.vault.finishRefresh(upgraded, Date.now());
    if (!persisted) return jsonResponse({ error: "mfa_session_unavailable" }, 503);
  } catch {
    return jsonResponse({ error: "mfa_session_unavailable" }, 503);
  }

  const status = await readOwnerMfaStatus(env, upgraded);
  if (!status) return jsonResponse({ error: "owner_status_unavailable" }, 503);
  if (status.current_aal !== "aal2") {
    return jsonResponse({ error: "assurance_level_not_upgraded" }, 409);
  }
  return jsonResponse({ user: upgraded.user, status });
}

async function removePendingTotpFactor(
  request: Request,
  env: BrokerEnv,
  ctx: BrokerExecutionContext,
  resolveVault: SessionVaultResolver,
  resolveRateGate: RateGateResolver,
  factorId: string
): Promise<Response> {
  const sessionLimited = await enforceSessionRateLimit(
    request, env, ctx, resolveRateGate, "mfa:remove", RATE_POLICIES.mfaRemove
  );
  if (sessionLimited) return sessionLimited;
  const loaded = await loadAuthenticatedSession(request, env, ctx, resolveVault, "write");
  if (!loaded.ok) return loaded.response;
  const userLimited = await enforceUserRateLimit(
    env, ctx, resolveRateGate, "mfa:remove", loaded.value.session.user.id, RATE_POLICIES.mfaRemove
  );
  if (userLimited) return userLimited;
  if (!validFactorId(factorId)) return jsonResponse({ error: "invalid_factor_id" }, 400);

  const factors = await listMfaFactors(env, loaded.value.session);
  if (factors instanceof Response) return factors;
  const factor = factors.find((item) => item.id === factorId);
  if (!factor) return jsonResponse({ error: "factor_not_found" }, 404);
  if (factor.factor_type !== "totp" || factor.status !== "unverified") {
    return jsonResponse({ error: "only_pending_totp_factors_can_be_removed" }, 409);
  }

  const result = await callSupabase(
    env,
    loaded.value.session,
    "/auth/v1/factors/" + factorId,
    "DELETE"
  );
  if (!result.ok) return providerError(result.status, "factor_removal");
  return emptyResponse(204);
}

async function mfaRequest(
  request: Request,
  env: BrokerEnv,
  ctx: BrokerExecutionContext,
  resolveVault: SessionVaultResolver,
  resolveRateGate: RateGateResolver,
  path: string
): Promise<Response> {
  if (path === "/api/session/mfa/status" && request.method === "GET") {
    return readMfaStatus(request, env, ctx, resolveVault, resolveRateGate);
  }
  if (path === "/api/session/mfa/factors" && request.method === "GET") {
    return readMfaFactors(request, env, ctx, resolveVault, resolveRateGate);
  }
  if (path === "/api/session/mfa/factors" && request.method === "POST") {
    return enrolTotpFactor(request, env, ctx, resolveVault, resolveRateGate);
  }

  const factorRoute = path.match(/^\/api\/session\/mfa\/factors\/([^/]+)\/(challenge|verify)$/);
  if (factorRoute && request.method === "POST") {
    const [, factorId, action] = factorRoute;
    return action === "challenge"
      ? createMfaChallenge(request, env, ctx, resolveVault, resolveRateGate, factorId)
      : verifyMfaChallenge(request, env, ctx, resolveVault, resolveRateGate, factorId);
  }

  const removeRoute = path.match(/^\/api\/session\/mfa\/factors\/([^/]+)$/);
  if (removeRoute && request.method === "DELETE") {
    return removePendingTotpFactor(request, env, ctx, resolveVault, resolveRateGate, removeRoute[1]);
  }

  return jsonResponse({ error: "not_found" }, 404);
}



// Every browser-callable owner RPC has a stable route name and a fixed
// upstream target. The client cannot choose a schema, URL, HTTP method, or
// arbitrary function name. Database RLS and owner-role checks remain authoritative.
const OWNER_RPC_ALLOWLIST = new Set([
  "cbbs_owner_set_appointment_schedule",
  "cbbs_owner_confirm_appointment",
  "cbbs_owner_decline_appointment",
  "cbbs_owner_list_calendar_blocks",
  "cbbs_owner_week_calendar",
  "cbbs_owner_update_calendar_block",
  "cbbs_owner_create_calendar_block",
  "cbbs_owner_list_customers_pending_account_link",
  "cbbs_owner_link_customer_account_by_verified_email",
  "cbbs_owner_search_customers",
  "cbbs_owner_customer_appointment_history",
  "cbbs_owner_customer_audit_history",
  "cbbs_owner_customer_possible_matches",
  "cbbs_owner_customer_consent_history",
  "cbbs_owner_record_customer_marketing_consent",
  "cbbs_owner_update_customer_profile",
  "cbbs_owner_event_enquiry_workspace",
  "cbbs_owner_set_event_enquiry_status",
  "cbbs_owner_create_event_quote",
  "cbbs_owner_reissue_event_quote_link",
  "cbbs_owner_confirm_event_booking",
  "cbbs_owner_notification_backlog",
  "cbbs_owner_expire_notification_backlog",
  "cbbs_owner_notification_channel_review",
  "cbbs_owner_start_notification_channel_review",
  "cbbs_owner_decide_notification_channel_backlog",
  "cbbs_owner_approve_notification_channel",
  "cbbs_owner_notification_inbox",
  "cbbs_owner_mark_notification_read",
  "cbbs_owner_mark_all_notifications_read",
  "cbbs_owner_unread_notification_count",
  "cbbs_owner_list_appointment_reschedule_requests",
  "cbbs_owner_review_appointment_reschedule",
  "cbbs_owner_upcoming_confirmed_appointments",
  "cbbs_owner_operational_dashboard_summary",
  "cbbs_owner_studio_overview",
  "cbbs_owner_training_workspace",
  "cbbs_owner_update_training_programme",
  "cbbs_owner_create_training_programme",
  "cbbs_owner_update_training_session",
  "cbbs_owner_create_training_session",
  "cbbs_owner_confirm_training_enrolment",
  "cbbs_owner_decline_training_enrolment",
  "cbbs_owner_complete_booking",
  "cbbs_owner_list_loyalty_accounts",
  "cbbs_owner_customer_loyalty_ledger",
  "cbbs_owner_record_loyalty_transaction",
  "cbbs_owner_list_training_enquiries",
  "cbbs_owner_update_training_enquiry",
  "cbbs_owner_list_services_catalogue",
  "cbbs_owner_update_service",
  "cbbs_owner_list_payments",
  "cbbs_owner_list_pending_refunds",
  "cbbs_owner_record_manual_payment",
  "cbbs_owner_list_audit_events",
  "cbbs_owner_get_business_settings",
  "cbbs_owner_update_business_setting"
]);

const CUSTOMER_RPC_ALLOWLIST = new Set([
  "cbbs_customer_list_appointments",
  "cbbs_customer_request_appointment_reschedule",
  "cbbs_customer_loyalty_summary"
]);

function safeUpstreamFailure(status: number, operation: string): Response {
  if (status === 401) return jsonResponse({ error: "not_authenticated" }, 401);
  if (status === 403) return jsonResponse({ error: "operation_not_allowed" }, 403);
  if (status === 404) return jsonResponse({ error: "not_found" }, 404);
  if (status === 409) return jsonResponse({ error: "operation_conflict" }, 409);
  if (status === 400 || status === 422) return jsonResponse({ error: "invalid_request" }, 400);
  if (status === 429) return jsonResponse({ error: "temporarily_limited" }, 429);
  return jsonResponse({ error: operation + "_unavailable" }, 502);
}

async function requireOwnerAccess(
  env: BrokerEnv,
  session: ProviderSession
): Promise<OwnerMfaStatus | null> {
  const status = await readOwnerMfaStatus(env, session);
  return status && status.is_owner && status.access_granted
    ? status
    : null;
}

async function ownerRpcRequest(
  request: Request,
  env: BrokerEnv,
  ctx: BrokerExecutionContext,
  resolveVault: SessionVaultResolver,
  resolveRateGate: RateGateResolver,
  rpcName: string
): Promise<Response> {
  if (request.method !== "POST") {
    return jsonResponse({ error: "method_not_allowed" }, 405, { Allow: "POST" });
  }
  if (!OWNER_RPC_ALLOWLIST.has(rpcName)) return jsonResponse({ error: "not_found" }, 404);
  const sessionLimit = await enforceSessionRateLimit(
    request, env, ctx, resolveRateGate, "owner:api", RATE_POLICIES.ownerApi
  );
  if (sessionLimit) return sessionLimit;
  const loaded = await loadAuthenticatedSession(request, env, ctx, resolveVault, "write");
  if (!loaded.ok) return loaded.response;
  const ownerLimit = await enforceUserRateLimit(
    env, ctx, resolveRateGate, "owner:api", loaded.value.session.user.id, RATE_POLICIES.ownerApi
  );
  if (ownerLimit) return ownerLimit;
  if (!await requireOwnerAccess(env, loaded.value.session)) {
    return jsonResponse({ error: "owner_access_required" }, 403);
  }
  const contentTypeError = requireJson(request);
  if (contentTypeError) return contentTypeError;
  const body = await readJsonLimited(request);
  if (!body) return jsonResponse({ error: "invalid_request" }, 400);

  const result = await callSupabase(
    env, loaded.value.session, "/rest/v1/rpc/" + rpcName, "POST", body
  );
  if (!result.ok) return safeUpstreamFailure(result.status, "owner_operation");
  return jsonResponse(result.data);
}

async function ownerPendingAppointments(
  request: Request,
  env: BrokerEnv,
  ctx: BrokerExecutionContext,
  resolveVault: SessionVaultResolver,
  resolveRateGate: RateGateResolver
): Promise<Response> {
  if (request.method !== "GET") {
    return jsonResponse({ error: "method_not_allowed" }, 405, { Allow: "GET" });
  }
  const loaded = await loadAuthenticatedSession(request, env, ctx, resolveVault, "read");
  if (!loaded.ok) return loaded.response;
  const limited = await enforceUserRateLimit(
    env, ctx, resolveRateGate, "owner:api", loaded.value.session.user.id, RATE_POLICIES.ownerApi
  );
  if (limited) return limited;
  if (!await requireOwnerAccess(env, loaded.value.session)) {
    return jsonResponse({ error: "owner_access_required" }, 403);
  }

  const query = new URLSearchParams({
    select: "id,status,requested_start_at,requested_end_at,location_type,address,customer_message,created_at,customers(full_name,email,phone),appointment_items(service_name_snapshot,price_label_snapshot,minimum_amount_snapshot,maximum_amount_snapshot,quantity)",
    status: "in.(requested,awaiting_review)",
    order: "created_at.asc"
  });
  const result = await callSupabase(
    env, loaded.value.session, "/rest/v1/appointments?" + query.toString(), "GET"
  );
  if (!result.ok) return safeUpstreamFailure(result.status, "appointment_queue");
  return jsonResponse(Array.isArray(result.data) ? result.data : []);
}

async function ownerAppointmentReferenceImage(
  request: Request,
  env: BrokerEnv,
  ctx: BrokerExecutionContext,
  resolveVault: SessionVaultResolver,
  resolveRateGate: RateGateResolver,
  appointmentId: string
): Promise<Response> {
  if (request.method !== "GET") {
    return jsonResponse({ error: "method_not_allowed" }, 405, { Allow: "GET" });
  }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(appointmentId)) {
    return jsonResponse({ error: "invalid_appointment_id" }, 400);
  }
  const sessionLimit = await enforceSessionRateLimit(
    request, env, ctx, resolveRateGate, "owner:api", RATE_POLICIES.ownerApi
  );
  if (sessionLimit) return sessionLimit;
  const loaded = await loadAuthenticatedSession(request, env, ctx, resolveVault, "read");
  if (!loaded.ok) return loaded.response;
  const ownerLimit = await enforceUserRateLimit(
    env, ctx, resolveRateGate, "owner:api", loaded.value.session.user.id, RATE_POLICIES.ownerApi
  );
  if (ownerLimit) return ownerLimit;
  if (!await requireOwnerAccess(env, loaded.value.session)) {
    return jsonResponse({ error: "owner_access_required" }, 403);
  }

  const result = await callSupabase(
    env,
    loaded.value.session,
    "/functions/v1/cbbs-owner-appointment-reference-image?forceFunctionRegion=eu-west-1",
    "POST",
    { appointmentId }
  );
  if (!result.ok) return safeUpstreamFailure(result.status, "reference_image");
  if (!result.data || typeof result.data !== "object" || Array.isArray(result.data)) {
    return jsonResponse({ error: "reference_image_unavailable" }, 502);
  }
  const payload = result.data as Record<string, unknown>;
  if (
    payload.appointmentId !== appointmentId ||
    typeof payload.signedUrl !== "string" ||
    !payload.signedUrl.startsWith("https://") ||
    payload.expiresInSeconds !== 60
  ) {
    return jsonResponse({ error: "reference_image_unavailable" }, 502);
  }
  return jsonResponse({
    appointmentId,
    signedUrl: payload.signedUrl,
    expiresInSeconds: 60
  });
}

async function ownerReconcileRefund(
  request: Request,
  env: BrokerEnv,
  ctx: BrokerExecutionContext,
  resolveVault: SessionVaultResolver,
  resolveRateGate: RateGateResolver
): Promise<Response> {
  if (request.method !== "POST") {
    return jsonResponse({ error: "method_not_allowed" }, 405, { Allow: "POST" });
  }
  const sessionLimit = await enforceSessionRateLimit(
    request, env, ctx, resolveRateGate, "owner:api", RATE_POLICIES.ownerApi
  );
  if (sessionLimit) return sessionLimit;
  const loaded = await loadAuthenticatedSession(request, env, ctx, resolveVault, "write");
  if (!loaded.ok) return loaded.response;
  const ownerLimit = await enforceUserRateLimit(
    env, ctx, resolveRateGate, "owner:api", loaded.value.session.user.id, RATE_POLICIES.ownerApi
  );
  if (ownerLimit) return ownerLimit;
  if (!await requireOwnerAccess(env, loaded.value.session)) {
    return jsonResponse({ error: "owner_access_required" }, 403);
  }
  const contentTypeError = requireJson(request);
  if (contentTypeError) return contentTypeError;
  const body = await readJsonLimited(request);
  const refundId = typeof body?.refundId === "string" ? body.refundId.trim() : "";
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(refundId)) {
    return jsonResponse({ error: "invalid_request" }, 400);
  }

  let upstream: Response;
  try {
    upstream = await fetch(
      supabaseEndpoint(env, "/functions/v1/cbbs-refund-reconcile?forceFunctionRegion=eu-west-1"),
      {
        method: "POST",
        headers: {
          apikey: env.SUPABASE_ANON_KEY,
          Authorization: "Bearer " + loaded.value.session.accessToken,
          "Content-Type": "application/json",
          Accept: "application/json"
        },
        body: JSON.stringify({ refundId }),
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
        redirect: "error"
      }
    );
  } catch {
    return jsonResponse({ error: "refund_reconciliation_unavailable", status: "unresolved" }, 503);
  }

  const data: unknown = await upstream.json().catch(() => null);
  const record = data && typeof data === "object" && !Array.isArray(data)
    ? data as Record<string, unknown>
    : null;
  if (!record) {
    return jsonResponse({ error: "refund_reconciliation_unavailable", status: "unresolved" }, 502);
  }
  const allowedStatus = new Set(["succeeded", "failed", "rejected", "unresolved"]);
  const outcomeStatus = typeof record.status === "string" && allowedStatus.has(record.status)
    ? record.status
    : "unresolved";
  return jsonResponse({
    status: outcomeStatus,
    ...(typeof record.code === "string" ? { code: record.code } : {}),
    ...(typeof record.limitation === "string" ? { limitation: record.limitation } : {}),
    ...(record.result !== undefined ? { result: record.result } : {})
  }, upstream.status);
}

async function customerRpcRequest(
  request: Request,
  env: BrokerEnv,
  ctx: BrokerExecutionContext,
  resolveVault: SessionVaultResolver,
  resolveRateGate: RateGateResolver,
  rpcName: string
): Promise<Response> {
  if (request.method !== "POST") {
    return jsonResponse({ error: "method_not_allowed" }, 405, { Allow: "POST" });
  }
  if (!CUSTOMER_RPC_ALLOWLIST.has(rpcName)) return jsonResponse({ error: "not_found" }, 404);
  const loaded = await loadAuthenticatedSession(request, env, ctx, resolveVault, "write");
  if (!loaded.ok) return loaded.response;
  const limited = await enforceUserRateLimit(
    env, ctx, resolveRateGate, "customer:api", loaded.value.session.user.id, RATE_POLICIES.customerApi
  );
  if (limited) return limited;
  const contentTypeError = requireJson(request);
  if (contentTypeError) return contentTypeError;
  const body = await readJsonLimited(request);
  if (!body) return jsonResponse({ error: "invalid_request" }, 400);

  const result = await callSupabase(
    env, loaded.value.session, "/rest/v1/rpc/" + rpcName, "POST", body
  );
  if (!result.ok) return safeUpstreamFailure(result.status, "customer_operation");
  return jsonResponse(result.data);
}

async function customerSignUp(
  request: Request,
  env: BrokerEnv,
  ctx: BrokerExecutionContext,
  resolveRateGate: RateGateResolver
): Promise<Response> {
  if (!hasExactOrigin(request, env) || request.headers.get("Sec-Fetch-Site") === "cross-site") {
    return jsonResponse({ error: "origin_not_allowed" }, 403);
  }
  const contentTypeError = requireJson(request);
  if (contentTypeError) return contentTypeError;
  const body = await readJsonLimited(request);
  const email = typeof body?.email === "string" ? body.email.trim() : "";
  const password = typeof body?.password === "string" ? body.password : "";
  const fullName = typeof body?.fullName === "string" ? body.fullName.trim() : "";
  const phone = typeof body?.phone === "string" ? body.phone.trim() : "";
  const phoneDigits = phone.replace(/[^0-9]/g, "");
  if (
    !email || email.length > 254 || !email.includes("@") ||
    password.length < 8 || password.length > 4096 ||
    fullName.length < 2 || fullName.length > 160 ||
    (phone.length > 0 && (
      !/^[+0-9(). -]{7,24}$/.test(phone) ||
      phoneDigits.length < 7 || phoneDigits.length > 15
    ))
  ) {
    return jsonResponse({ error: "invalid_registration" }, 400);
  }

  const ip = request.headers.get("CF-Connecting-IP")?.trim() ?? "";
  if (!ip || ip.length > 64 || /[\s,]/.test(ip)) {
    return jsonResponse({ error: "client_ip_unavailable" }, 503);
  }
  const ipLimit = await enforceRateLimit(
    env, ctx, resolveRateGate, "signup:ip", ip, RATE_POLICIES.customerSignUpIp
  );
  if (ipLimit) return ipLimit;
  const accountLimit = await enforceRateLimit(
    env, ctx, resolveRateGate, "signup:account",
    email.normalize("NFKC").toLowerCase(), RATE_POLICIES.customerSignUpAccount
  );
  if (accountLimit) return accountLimit;

  let response: Response;
  try {
    response = await fetch(supabaseEndpoint(env, "/auth/v1/signup"), {
      method: "POST",
      headers: {
        apikey: env.SUPABASE_ANON_KEY,
        "Content-Type": "application/json",
        Accept: "application/json"
      },
      body: JSON.stringify({
        email,
        password,
        options: {
          emailRedirectTo: new URL("/account", env.ASSET_ORIGIN).toString(),
          data: {
            cbbs_customer_signup: true,
            full_name: fullName,
            phone: phone || null,
          },
        }
      }),
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      redirect: "error"
    });
  } catch {
    return jsonResponse({ error: "registration_unavailable" }, 503);
  }
  if (!response.ok) {
    if (response.status === 429) return jsonResponse({ error: "registration_temporarily_limited" }, 429);
    if (response.status >= 500) return jsonResponse({ error: "registration_unavailable" }, 503);
    // Do not relay provider text that could disclose whether an address exists.
    return jsonResponse({ error: "registration_not_accepted" }, 400);
  }

  // Signup never creates a browser session here. The customer must confirm
  // the email and sign in explicitly before the customer-scoped API is used.
  return jsonResponse({ registered: true }, 202);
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
  resolveVault: SessionVaultResolver = getEuVault,
  resolveRateGate: RateGateResolver = getEuRateGate
): BrokerHandler {
  return {
    async fetch(
      request: Request,
      env: BrokerEnv,
      executionContext: ExecutionContext
    ): Promise<Response> {
      const url = new URL(request.url);
      const isApiPath = url.pathname === "/api" || url.pathname.startsWith("/api/");
      if (!isApiPath) {
        return proxyAdminAsset(request, env);
      }
      if (url.pathname === "/api") {
        return jsonResponse({ error: "not_found" }, 404);
      }
      if (!isConfigured(env)) {
        return jsonResponse({ error: "session_broker_not_configured" }, 503);
      }

      const ctx = executionContext as BrokerExecutionContext;
      if (url.pathname === "/api/session") {
        if (request.method === "POST") return passwordSignIn(request, env, ctx, resolveVault, resolveRateGate);
        if (request.method === "GET") return readBrowserSession(request, env, ctx, resolveVault);
        if (request.method === "DELETE") return signOut(request, env, ctx, resolveVault);
        return jsonResponse({ error: "method_not_allowed" }, 405, { Allow: "GET, POST, DELETE" });
      }
      if (url.pathname.startsWith("/api/session/mfa/")) {
        return mfaRequest(request, env, ctx, resolveVault, resolveRateGate, url.pathname);
      }
      if (url.pathname === "/api/customer/register") {
        if (request.method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405, { Allow: "POST" });
        return customerSignUp(request, env, ctx, resolveRateGate);
      }
      if (url.pathname === "/api/owner/appointments/pending") {
        return ownerPendingAppointments(request, env, ctx, resolveVault, resolveRateGate);
      }
      if (url.pathname === "/api/owner/refunds/reconcile") {
        return ownerReconcileRefund(request, env, ctx, resolveVault, resolveRateGate);
      }
      const referenceImageRoute = url.pathname.match(/^\/api\/owner\/appointments\/([0-9a-f-]{36})\/reference-image$/i);
      if (referenceImageRoute) {
        return ownerAppointmentReferenceImage(
          request, env, ctx, resolveVault, resolveRateGate, referenceImageRoute[1]
        );
      }
      const ownerPrefix = "/api/owner/rpc/";
      if (url.pathname.startsWith(ownerPrefix)) {
        const rpcName = url.pathname.slice(ownerPrefix.length);
        if (!/^[a-z0-9_]{1,100}$/.test(rpcName)) return jsonResponse({ error: "not_found" }, 404);
        return ownerRpcRequest(request, env, ctx, resolveVault, resolveRateGate, rpcName);
      }
      const customerPrefix = "/api/customer/rpc/";
      if (url.pathname.startsWith(customerPrefix)) {
        const rpcName = url.pathname.slice(customerPrefix.length);
        if (!/^[a-z0-9_]{1,100}$/.test(rpcName)) return jsonResponse({ error: "not_found" }, 404);
        return customerRpcRequest(request, env, ctx, resolveVault, resolveRateGate, rpcName);
      }
      return jsonResponse({ error: "not_found" }, 404);
    }
  };
}

export default createSessionBroker();
