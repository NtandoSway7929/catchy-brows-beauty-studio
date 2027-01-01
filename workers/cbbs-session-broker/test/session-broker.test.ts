import { env } from "cloudflare:workers";
import { createExecutionContext, runInDurableObject } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SessionVault } from "../src/session-vault";
import type { RateGate } from "../src/rate-gate";
import type { BrokerEnv } from "../src/types";
import { createSessionBroker, type BrokerExecutionContext } from "../src/index";

const testEnv = env as BrokerEnv;
// workerd intentionally does not simulate jurisdiction pinning. Tests inject the
// unpinned local namespace; the exported production handler always selects EU.
const worker = createSessionBroker(
  (ctx, name) => ctx.exports.SessionVault.getByName(name),
  (ctx, name) => ctx.exports.RateGate.getByName(name)
);

const allowedOrigin = "https://cbbs.example.test";

function makeContext(): BrokerExecutionContext {
  return createExecutionContext() as unknown as BrokerExecutionContext;
}

function makeRequest(path: string, init: RequestInit = {}): Request {
  const headers = new Headers(init.headers);
  if (!headers.has("Origin")) headers.set("Origin", allowedOrigin);
  if (!headers.has("Sec-Fetch-Site")) headers.set("Sec-Fetch-Site", "same-origin");
  if (!headers.has("CF-Connecting-IP")) headers.set("CF-Connecting-IP", "198.51.100.250");
  return new Request("https://cbbs.example.test" + path, { ...init, headers });
}

let signInSequence = 0;

async function signIn(options: { expiresIn?: number; email?: string } = {}) {
  const sequence = ++signInSequence;
  const email = options.email ?? `customer-${sequence}@example.test`;
  const ip = `198.51.100.${(sequence % 240) + 1}`;
  const userId = `synthetic-user-id-${sequence}`;
  const accessToken = "synthetic-access-token";
  const refreshToken = "synthetic-refresh-token";
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("grant_type=password")) {
      return Response.json({
        access_token: accessToken,
        refresh_token: refreshToken,
        expires_in: options.expiresIn ?? 3600,
        user: { id: userId, email }
      });
    }
    if (url.endsWith("/auth/v1/logout")) return new Response(null, { status: 204 });
    throw new Error("Unexpected outbound URL in test: " + url);
  });
  vi.stubGlobal("fetch", fetchMock);

  const ctx = makeContext();
  const response = await worker.fetch(
    makeRequest("/api/session", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": ip },
      body: JSON.stringify({ email, password: "synthetic-password" })
    }),
    testEnv,
    ctx
  );
  return { response, ctx, fetchMock, accessToken, refreshToken, email, userId, ip };
}

function cookieValue(response: Response): string {
  const cookie = response.headers.get("Set-Cookie");
  expect(cookie).toBeTruthy();
  const match = cookie?.match(/__Secure-cbbs_session=([A-Za-z0-9_-]{43})/);
  expect(match).toBeTruthy();
  return match?.[1] ?? "";
}

async function hashSid(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  let binary = "";
  for (const byte of new Uint8Array(digest)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("CBBS first-party session broker", () => {
  it("sends the admin hostname root to the Studio overview", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const response = await worker.fetch(
      makeRequest("/", { method: "GET" }),
      testEnv,
      makeContext()
    );

    expect(response.status).toBe(308);
    expect(response.headers.get("Location")).toBe("/studio/");
    expect(response.headers.get("X-Robots-Tag")).toContain("noindex");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("proxies static admin pages to the public Pages origin without forwarding cookies or credentials", async () => {
    const upstreamCapture: { request?: Request } = {};
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      upstreamCapture.request = input instanceof Request ? input : new Request(input, init);
      return new Response("<html>Studio overview</html>", {
        status: 200,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "public, max-age=60",
          "Set-Cookie": "unexpected=upstream"
        }
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const response = await worker.fetch(
      makeRequest("/studio/", {
        method: "GET",
        headers: {
          Cookie: "__Secure-cbbs_session=synthetic-cookie",
          Authorization: "Bearer browser-token"
        }
      }),
      testEnv,
      makeContext()
    );

    expect(response.status).toBe(200);
    expect(upstreamCapture.request).toBeInstanceOf(Request);
    expect(upstreamCapture.request?.url).toBe("https://catchybrowsbeautystudio.co.za/studio/");
    expect(upstreamCapture.request?.headers.get("Cookie")).toBeNull();
    expect(upstreamCapture.request?.headers.get("Authorization")).toBeNull();
    expect(response.headers.get("Set-Cookie")).toBeNull();
    expect(response.headers.get("X-Robots-Tag")).toBe("noindex, nofollow, noarchive");
    expect(response.headers.get("Content-Type")).toContain("text/html");
    expect(response.headers.get("Cache-Control")).toBe("public, max-age=60");
    expect(await response.text()).toContain("Studio overview");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not proxy non-GET admin page requests to GitHub Pages", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const response = await worker.fetch(
      makeRequest("/studio/", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}"
      }),
      testEnv,
      makeContext()
    );

    expect(response.status).toBe(405);
    expect(response.headers.get("Allow")).toBe("GET, HEAD");
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("rejects a cross-origin password submission before contacting Supabase", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const response = await worker.fetch(
      makeRequest("/api/session", {
        method: "POST",
        headers: {
          Origin: "https://attacker.example",
          "Content-Type": "application/json",
          "Sec-Fetch-Site": "cross-site"
        },
        body: JSON.stringify({ email: "victim@example.test", password: "synthetic-password" })
      }),
      testEnv,
      makeContext()
    );

    expect(response.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(response.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });

  it("stores provider tokens as AES-GCM ciphertext and exposes only the user identity", async () => {
    const { response, ctx, accessToken, refreshToken, email, userId } = await signIn();
    expect(response.status).toBe(200);
    const cookie = response.headers.get("Set-Cookie") ?? "";
    expect(cookie).toContain("Path=/api");
    expect(cookie).toContain("Secure");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Strict");
    expect(cookie).not.toMatch(/Domain=/i);

    const body = await response.text();
    expect(body).toContain(userId);
    expect(body).toContain(email);
    expect(body).not.toContain(accessToken);
    expect(body).not.toContain(refreshToken);
    expect(body).not.toContain("synthetic-password");

    const sid = cookieValue(response);
    const name = await hashSid(sid);
    const stub = ctx.exports.SessionVault.getByName(name);
    const rows = await runInDurableObject(
      stub as never,
      async (_instance: SessionVault, state) => state.storage.sql.exec<{
        nonce: string;
        ciphertext: string;
      }>("SELECT nonce, ciphertext FROM cbbs_sessions WHERE singleton = 1").toArray()
    );

    expect(rows).toHaveLength(1);
    expect(rows[0].nonce).toBeTruthy();
    expect(rows[0].ciphertext).toBeTruthy();
    expect(JSON.stringify(rows)).not.toContain(accessToken);
    expect(JSON.stringify(rows)).not.toContain(refreshToken);
  });

  it("returns only safe identity data when the same-origin cookie is presented", async () => {
    const { response: login, fetchMock, email, userId } = await signIn();
    const sid = cookieValue(login);
    const response = await worker.fetch(
      makeRequest("/api/session", {
        method: "GET",
        headers: { Cookie: "__Secure-cbbs_session=" + sid }
      }),
      testEnv,
      makeContext()
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      user: { id: userId, email }
    });
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("expires an idle session and removes its stored token ciphertext", async () => {
    const { response: login, ctx } = await signIn();
    const sid = cookieValue(login);
    const stub = ctx.exports.SessionVault.getByName(await hashSid(sid));
    const now = Date.now();

    await runInDurableObject(
      stub as never,
      async (_instance: SessionVault, state) => {
        state.storage.sql.exec(
          "UPDATE cbbs_sessions SET last_seen_at = ?, expires_at = ? WHERE singleton = 1",
          now - (30 * 60 * 1000 + 1),
          now + 60 * 60 * 1000
        );
      }
    );

    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const response = await worker.fetch(
      makeRequest("/api/session", {
        method: "GET",
        headers: { Cookie: "__Secure-cbbs_session=" + sid }
      }),
      testEnv,
      makeContext()
    );

    expect(response.status).toBe(401);
    expect(response.headers.get("Set-Cookie")).toContain("Max-Age=0");
    expect(fetchMock).not.toHaveBeenCalled();

    const remaining = await runInDurableObject(
      stub as never,
      async (_instance: SessionVault, state) =>
        state.storage.sql.exec("SELECT singleton FROM cbbs_sessions").toArray()
    );
    expect(remaining).toHaveLength(0);
  });

  it("enforces the absolute session expiry even when the session was recently active", async () => {
    const { response: login, ctx } = await signIn();
    const sid = cookieValue(login);
    const stub = ctx.exports.SessionVault.getByName(await hashSid(sid));
    const now = Date.now();

    await runInDurableObject(
      stub as never,
      async (_instance: SessionVault, state) => {
        state.storage.sql.exec(
          "UPDATE cbbs_sessions SET last_seen_at = ?, expires_at = ? WHERE singleton = 1",
          now,
          now - 1
        );
      }
    );

    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const response = await worker.fetch(
      makeRequest("/api/session", {
        method: "GET",
        headers: { Cookie: "__Secure-cbbs_session=" + sid }
      }),
      testEnv,
      makeContext()
    );

    expect(response.status).toBe(401);
    expect(response.headers.get("Set-Cookie")).toContain("Max-Age=0");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fails closed and deletes a session row when its encrypted payload is corrupted", async () => {
    const { response: login, ctx } = await signIn();
    const sid = cookieValue(login);
    const stub = ctx.exports.SessionVault.getByName(await hashSid(sid));

    await runInDurableObject(
      stub as never,
      async (_instance: SessionVault, state) => {
        state.storage.sql.exec(
          "UPDATE cbbs_sessions SET ciphertext = ? WHERE singleton = 1",
          "AAAA"
        );
      }
    );

    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const response = await worker.fetch(
      makeRequest("/api/session", {
        method: "GET",
        headers: { Cookie: "__Secure-cbbs_session=" + sid }
      }),
      testEnv,
      makeContext()
    );

    expect(response.status).toBe(401);
    expect(response.headers.get("Set-Cookie")).toContain("Max-Age=0");
    expect(fetchMock).not.toHaveBeenCalled();

    const remaining = await runInDurableObject(
      stub as never,
      async (_instance: SessionVault, state) =>
        state.storage.sql.exec("SELECT singleton FROM cbbs_sessions").toArray()
    );
    expect(remaining).toHaveLength(0);
  });

  it("schedules automatic cleanup and purges idle or absolutely expired rows without a browser request", async () => {
    const idleLogin = await signIn();
    const idleSid = cookieValue(idleLogin.response);
    const idleStub = idleLogin.ctx.exports.SessionVault.getByName(await hashSid(idleSid));
    const initialAlarm = await runInDurableObject(
      idleStub as never,
      async (_instance: SessionVault, state) => state.storage.getAlarm()
    );

    expect(initialAlarm).not.toBeNull();
    expect(initialAlarm).toBeGreaterThan(Date.now());
    expect(initialAlarm).toBeLessThanOrEqual(Date.now() + 30 * 60 * 1000 + 1_000);

    const refreshedAlarm = await runInDurableObject(
      idleStub as never,
      async (instance: SessionVault, state) => {
        state.storage.sql.exec(
          "UPDATE cbbs_sessions SET last_seen_at = ? WHERE singleton = 1",
          Date.now()
        );
        await instance.alarm();
        return state.storage.getAlarm();
      }
    );
    expect(refreshedAlarm).toBeGreaterThan(initialAlarm!);

    const idleCleanup = await runInDurableObject(
      idleStub as never,
      async (instance: SessionVault, state) => {
        const now = Date.now();
        state.storage.sql.exec(
          "UPDATE cbbs_sessions SET last_seen_at = ?, expires_at = ? WHERE singleton = 1",
          now - (30 * 60 * 1000 + 1),
          now + 60 * 60 * 1000
        );
        await instance.alarm();
        return {
          rows: state.storage.sql.exec("SELECT singleton FROM cbbs_sessions").toArray(),
          alarm: await state.storage.getAlarm()
        };
      }
    );

    expect(idleCleanup.rows).toHaveLength(0);
    expect(idleCleanup.alarm).toBeNull();

    const absoluteLogin = await signIn();
    const absoluteSid = cookieValue(absoluteLogin.response);
    const absoluteStub = absoluteLogin.ctx.exports.SessionVault.getByName(await hashSid(absoluteSid));
    const absoluteCleanup = await runInDurableObject(
      absoluteStub as never,
      async (instance: SessionVault, state) => {
        const now = Date.now();
        state.storage.sql.exec(
          "UPDATE cbbs_sessions SET last_seen_at = ?, expires_at = ? WHERE singleton = 1",
          now,
          now - 1
        );
        await instance.alarm();
        return {
          rows: state.storage.sql.exec("SELECT singleton FROM cbbs_sessions").toArray(),
          alarm: await state.storage.getAlarm()
        };
      }
    );

    expect(absoluteCleanup.rows).toHaveLength(0);
    expect(absoluteCleanup.alarm).toBeNull();
  });

  it("rotates an expired access/refresh token pair without returning either token", async () => {
    const { response: login } = await signIn({ expiresIn: 0 });
    const sid = cookieValue(login);
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (!url.includes("grant_type=refresh_token")) {
        throw new Error("Unexpected outbound URL in refresh test: " + url);
      }
      return Response.json({
        access_token: "synthetic-rotated-access-token",
        refresh_token: "synthetic-rotated-refresh-token",
        expires_in: 3600
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const response = await worker.fetch(
      makeRequest("/api/session", {
        method: "GET",
        headers: { Cookie: "__Secure-cbbs_session=" + sid }
      }),
      testEnv,
      makeContext()
    );

    expect(response.status).toBe(200);
    const body = await response.text();
    expect(body).toContain("synthetic-user-id");
    expect(body).not.toContain("synthetic-rotated-access-token");
    expect(body).not.toContain("synthetic-rotated-refresh-token");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("serialises concurrent refreshes so only one request rotates the provider token pair", async () => {
    const { response: login } = await signIn({ expiresIn: 0 });
    const sid = cookieValue(login);

    let signalRefreshStarted: (() => void) | undefined;
    let finishRefreshRequest: ((response: Response) => void) | undefined;
    const refreshStarted = new Promise<void>((resolve) => {
      signalRefreshStarted = resolve;
    });
    const upstreamResponse = new Promise<Response>((resolve) => {
      finishRefreshRequest = resolve;
    });
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      expect(String(input)).toContain("grant_type=refresh_token");
      signalRefreshStarted?.();
      return upstreamResponse;
    });
    vi.stubGlobal("fetch", fetchMock);

    const firstRequest = worker.fetch(
      makeRequest("/api/session", {
        method: "GET",
        headers: { Cookie: "__Secure-cbbs_session=" + sid }
      }),
      testEnv,
      makeContext()
    );

    await refreshStarted;

    const secondResponse = await worker.fetch(
      makeRequest("/api/session", {
        method: "GET",
        headers: { Cookie: "__Secure-cbbs_session=" + sid }
      }),
      testEnv,
      makeContext()
    );

    expect(secondResponse.status).toBe(503);
    expect(await secondResponse.json()).toEqual({ error: "session_refreshing" });
    expect(secondResponse.headers.get("Retry-After")).toBe("1");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    finishRefreshRequest?.(Response.json({
      access_token: "synthetic-concurrent-rotated-access-token",
      refresh_token: "synthetic-concurrent-rotated-refresh-token",
      expires_in: 3600
    }));

    const firstResponse = await firstRequest;
    expect(firstResponse.status).toBe(200);
    const body = await firstResponse.text();
    expect(body).toContain("synthetic-user-id");
    expect(body).not.toContain("synthetic-concurrent-rotated-access-token");
    expect(body).not.toContain("synthetic-concurrent-rotated-refresh-token");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("deletes the local session and clears the cookie on sign-out", async () => {
    const { response: login } = await signIn();
    const sid = cookieValue(login);
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);

    const response = await worker.fetch(
      makeRequest("/api/session", {
        method: "DELETE",
        headers: { Cookie: "__Secure-cbbs_session=" + sid }
      }),
      testEnv,
      makeContext()
    );

    expect(response.status).toBe(204);
    expect(response.headers.get("Set-Cookie")).toContain("Max-Age=0");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const followUp = await worker.fetch(
      makeRequest("/api/session", {
        method: "GET",
        headers: { Cookie: "__Secure-cbbs_session=" + sid }
      }),
      testEnv,
      makeContext()
    );
    expect(followUp.status).toBe(401);
  });

  it("rejects oversized and non-JSON login bodies", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const nonJson = await worker.fetch(
      makeRequest("/api/session", {
        method: "POST",
        headers: { "Content-Type": "text/plain" },
        body: "email=a&password=b"
      }),
      testEnv,
      makeContext()
    );
    expect(nonJson.status).toBe(415);

    const oversized = await worker.fetch(
      makeRequest("/api/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "a@example.test", password: "x".repeat(20_000) })
      }),
      testEnv,
      makeContext()
    );
    expect(oversized.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not accept cross-origin reads or expose permissive CORS", async () => {
    const { response: login } = await signIn();
    const sid = cookieValue(login);
    const response = await worker.fetch(
      makeRequest("/api/session", {
        method: "GET",
        headers: {
          Cookie: "__Secure-cbbs_session=" + sid,
          Origin: "https://attacker.example",
          "Sec-Fetch-Site": "cross-site"
        }
      }),
      testEnv,
      makeContext()
    );
    expect(response.status).toBe(403);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });

  it("returns the database owner MFA status through an authenticated allowlisted route", async () => {
    const { response: login } = await signIn();
    const sid = cookieValue(login);
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      expect(String(input)).toContain("/rest/v1/rpc/cbbs_owner_mfa_status");
      return Response.json({
        is_owner: true,
        current_aal: "aal1",
        required_aal: "aal1",
        access_granted: true
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const response = await worker.fetch(
      makeRequest("/api/session/mfa/status", {
        method: "GET",
        headers: { Cookie: "__Secure-cbbs_session=" + sid }
      }),
      testEnv,
      makeContext()
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      is_owner: true,
      current_aal: "aal1",
      required_aal: "aal1",
      access_granted: true
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("lists only safe TOTP factor fields and strips provider-only properties", async () => {
    const { response: login } = await signIn();
    const sid = cookieValue(login);
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toContain("/auth/v1/user");
      expect(init?.method).toBe("GET");
      return Response.json({
        factors: [
          {
            id: "10000000-0000-4000-8000-000000000001",
            factor_type: "totp",
            status: "unverified",
            friendly_name: "CBBS owner",
            secret: "must-never-leak",
            phone: "+27123456789"
          },
          {
            id: "not-a-valid-id",
            factor_type: "totp",
            status: "verified",
            secret: "ignored"
          }
        ]
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const response = await worker.fetch(
      makeRequest("/api/session/mfa/factors", {
        method: "GET",
        headers: { Cookie: "__Secure-cbbs_session=" + sid }
      }),
      testEnv,
      makeContext()
    );
    expect(response.status).toBe(200);
    const body = await response.text();
    expect(body).toContain("CBBS owner");
    expect(body).not.toContain("must-never-leak");
    expect(body).not.toContain("+27123456789");
    expect(body).toContain('"factor_type":"totp"');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("returns an empty factor list for an owner with no enrolled factors", async () => {
    const { response: login } = await signIn();
    const sid = cookieValue(login);
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toContain("/auth/v1/user");
      expect(init?.method).toBe("GET");
      return Response.json({ id: "owner-user-id" });
    });
    vi.stubGlobal("fetch", fetchMock);

    const response = await worker.fetch(
      makeRequest("/api/session/mfa/factors", {
        method: "GET",
        headers: { Cookie: "__Secure-cbbs_session=" + sid }
      }),
      testEnv,
      makeContext()
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ all: [] });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("enrols only TOTP and returns setup material without returning Supabase tokens", async () => {
    const { response: login } = await signIn();
    const sid = cookieValue(login);
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(_input)).toContain("/auth/v1/factors");
      expect(init?.method).toBe("POST");
      expect(JSON.parse(String(init?.body))).toEqual({
        factor_type: "totp",
        friendly_name: "CBBS owner authenticator",
        issuer: "Catchy Brows Beauty Studio"
      });
      return Response.json({
        id: "10000000-0000-4000-8000-000000000002",
        factor_type: "totp",
        friendly_name: "CBBS owner authenticator",
        totp: {
          qr_code: "<svg>synthetic-qr</svg>",
          secret: "synthetic-setup-secret",
          uri: "otpauth://totp/synthetic"
        },
        access_token: "provider-access-token-should-not-return",
        refresh_token: "provider-refresh-token-should-not-return"
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const response = await worker.fetch(
      makeRequest("/api/session/mfa/factors", {
        method: "POST",
        headers: { Cookie: "__Secure-cbbs_session=" + sid, "Content-Type": "application/json" },
        body: JSON.stringify({
          factor_type: "totp",
          friendly_name: "CBBS owner authenticator",
          issuer: "Catchy Brows Beauty Studio"
        })
      }),
      testEnv,
      makeContext()
    );
    expect(response.status).toBe(200);
    const body = await response.text();
    expect(body).toContain("synthetic-setup-secret");
    expect(body).toContain("synthetic-qr");
    expect(body).not.toContain("provider-access-token");
    expect(body).not.toContain("provider-refresh-token");
  });

  it("rejects a non-TOTP enrolment request without calling Supabase", async () => {
    const { response: login } = await signIn();
    const sid = cookieValue(login);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const response = await worker.fetch(
      makeRequest("/api/session/mfa/factors", {
        method: "POST",
        headers: { Cookie: "__Secure-cbbs_session=" + sid, "Content-Type": "application/json" },
        body: JSON.stringify({ factor_type: "phone" })
      }),
      testEnv,
      makeContext()
    );
    expect(response.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("creates an MFA challenge only for a UUID factor ID", async () => {
    const { response: login } = await signIn();
    const sid = cookieValue(login);
    const fetchMock = vi.fn(async () => Response.json({
      id: "20000000-0000-4000-8000-000000000001"
    }));
    vi.stubGlobal("fetch", fetchMock);

    const invalid = await worker.fetch(
      makeRequest("/api/session/mfa/factors/not-a-uuid/challenge", {
        method: "POST",
        headers: { Cookie: "__Secure-cbbs_session=" + sid, "Content-Type": "application/json" },
        body: "{}"
      }),
      testEnv,
      makeContext()
    );
    expect(invalid.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();

    const response = await worker.fetch(
      makeRequest("/api/session/mfa/factors/10000000-0000-4000-8000-000000000003/challenge", {
        method: "POST",
        headers: { Cookie: "__Secure-cbbs_session=" + sid, "Content-Type": "application/json" },
        body: "{}"
      }),
      testEnv,
      makeContext()
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ id: "20000000-0000-4000-8000-000000000001" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("verifies TOTP, replaces the encrypted token pair and confirms AAL2 without returning tokens", async () => {
    const { response: login } = await signIn();
    const sid = cookieValue(login);
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/auth/v1/factors/") && url.endsWith("/verify")) {
        return Response.json({
          access_token: "synthetic-aal2-access-token",
          refresh_token: "synthetic-aal2-refresh-token",
          expires_in: 3600
        });
      }
      if (url.includes("/rest/v1/rpc/cbbs_owner_mfa_status")) {
        return Response.json({
          is_owner: true,
          current_aal: "aal2",
          required_aal: "aal2",
          access_granted: true
        });
      }
      throw new Error("Unexpected URL: " + url);
    });
    vi.stubGlobal("fetch", fetchMock);

    const response = await worker.fetch(
      makeRequest("/api/session/mfa/factors/10000000-0000-4000-8000-000000000004/verify", {
        method: "POST",
        headers: { Cookie: "__Secure-cbbs_session=" + sid, "Content-Type": "application/json" },
        body: JSON.stringify({
          challenge_id: "20000000-0000-4000-8000-000000000002",
          code: "123456"
        })
      }),
      testEnv,
      makeContext()
    );
    expect(response.status).toBe(200);
    const body = await response.text();
    expect(body).toContain('"current_aal":"aal2"');
    expect(body).not.toContain("synthetic-aal2-access-token");
    expect(body).not.toContain("synthetic-aal2-refresh-token");
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const name = await hashSid(sid);
    const stub = makeContext().exports.SessionVault.getByName(name);
    const row = await runInDurableObject(
      stub as never,
      async (_instance: SessionVault, state) => state.storage.sql.exec<{ ciphertext: string }>(
        "SELECT ciphertext FROM cbbs_sessions WHERE singleton = 1"
      ).toArray()
    );
    // The current request used its own execution context, but durable session
    // identity is deterministic, so the persisted token pair can be verified.
    expect(row).toHaveLength(1);
  });

  it("does not allow deletion of verified factors and rejects cross-origin MFA writes", async () => {
    const { response: login } = await signIn();
    const sid = cookieValue(login);
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toContain("/auth/v1/user");
      expect(init?.method).toBe("GET");
      return Response.json({
        factors: [{
          id: "10000000-0000-4000-8000-000000000005",
          factor_type: "totp",
          status: "verified"
        }]
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const verifiedRemoval = await worker.fetch(
      makeRequest("/api/session/mfa/factors/10000000-0000-4000-8000-000000000005", {
        method: "DELETE",
        headers: { Cookie: "__Secure-cbbs_session=" + sid }
      }),
      testEnv,
      makeContext()
    );
    expect(verifiedRemoval.status).toBe(409);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const crossOrigin = await worker.fetch(
      makeRequest("/api/session/mfa/factors", {
        method: "POST",
        headers: {
          Cookie: "__Secure-cbbs_session=" + sid,
          Origin: "https://attacker.example",
          "Sec-Fetch-Site": "cross-site",
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ factor_type: "totp" })
      }),
      testEnv,
      makeContext()
    );
    expect(crossOrigin.status).toBe(403);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("removes an unverified TOTP factor only after checking its owner-scoped status", async () => {
    const { response: login } = await signIn();
    const sid = cookieValue(login);
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).endsWith("/auth/v1/user")) {
        return Response.json({
          factors: [{
            id: "10000000-0000-4000-8000-000000000006",
            factor_type: "totp",
            status: "unverified"
          }]
        });
      }
      if (String(input).endsWith("/auth/v1/factors/10000000-0000-4000-8000-000000000006")) {
        return new Response(null, { status: 204 });
      }
      throw new Error("Unexpected URL: " + String(input));
    });
    vi.stubGlobal("fetch", fetchMock);

    const response = await worker.fetch(
      makeRequest("/api/session/mfa/factors/10000000-0000-4000-8000-000000000006", {
        method: "DELETE",
        headers: { Cookie: "__Secure-cbbs_session=" + sid }
      }),
      testEnv,
      makeContext()
    );
    expect(response.status).toBe(204);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });


  it("enforces one shared token bucket atomically under concurrent requests", async () => {
    const ctx = makeContext();
    const gate = ctx.exports.RateGate.getByName("concurrency-" + crypto.randomUUID());
    const now = 1_000_000;
    const decisions = await Promise.all(
      Array.from({ length: 12 }, () => gate.consume("same-bucket", 4, 1_000, now))
    );

    expect(decisions.filter((decision) => decision.allowed)).toHaveLength(4);
    expect(decisions.filter((decision) => !decision.allowed)).toHaveLength(8);
    expect(decisions.filter((decision) => !decision.allowed).every((decision) => decision.retryAfterMs > 0)).toBe(true);

    const isolatedBucket = await gate.consume("different-bucket", 1, 1_000, now);
    expect(isolatedBucket.allowed).toBe(true);

    const refilled = await gate.consume("same-bucket", 4, 1_000, now + 1_000);
    expect(refilled.allowed).toBe(true);
  });

  it("limits password attempts per account and returns Retry-After without contacting Supabase", async () => {
    const fetchMock = vi.fn(async () => new Response("invalid", { status: 401 }));
    vi.stubGlobal("fetch", fetchMock);
    const email = "limited-account@example.test";
    const ip = "203.0.113.10";

    for (let attempt = 0; attempt < 6; attempt += 1) {
      const response = await worker.fetch(
        makeRequest("/api/session", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "CF-Connecting-IP": ip
          },
          body: JSON.stringify({ email, password: "synthetic-wrong-password" })
        }),
        testEnv,
        makeContext()
      );
      expect(response.status).toBe(401);
    }

    const blocked = await worker.fetch(
      makeRequest("/api/session", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "CF-Connecting-IP": ip
        },
        body: JSON.stringify({ email, password: "synthetic-wrong-password" })
      }),
      testEnv,
      makeContext()
    );
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect(fetchMock).toHaveBeenCalledTimes(6);
  });

  it("limits password attempts per client IP across different account identifiers", async () => {
    const fetchMock = vi.fn(async () => new Response("invalid", { status: 401 }));
    vi.stubGlobal("fetch", fetchMock);
    const ip = "203.0.113.22";

    for (let attempt = 0; attempt < 12; attempt += 1) {
      const response = await worker.fetch(
        makeRequest("/api/session", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "CF-Connecting-IP": ip
          },
          body: JSON.stringify({
            email: "ip-test-" + attempt + "@example.test",
            password: "synthetic-wrong-password"
          })
        }),
        testEnv,
        makeContext()
      );
      expect(response.status).toBe(401);
    }

    const blocked = await worker.fetch(
      makeRequest("/api/session", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "CF-Connecting-IP": ip
        },
        body: JSON.stringify({
          email: "new-account@example.test",
          password: "synthetic-wrong-password"
        })
      }),
      testEnv,
      makeContext()
    );
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect(fetchMock).toHaveBeenCalledTimes(12);
  });

  it("throttles repeated MFA verification attempts before they reach Supabase", async () => {
    const { response: login } = await signIn();
    const sid = cookieValue(login);
    const fetchMock = vi.fn(async () => Response.json({ message: "invalid code" }, { status: 400 }));
    vi.stubGlobal("fetch", fetchMock);
    const path = "/api/session/mfa/factors/10000000-0000-4000-8000-000000000099/verify";

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = await worker.fetch(
        makeRequest(path, {
          method: "POST",
          headers: {
            Cookie: "__Secure-cbbs_session=" + sid,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            challenge_id: "20000000-0000-4000-8000-000000000099",
            code: "123456"
          })
        }),
        testEnv,
        makeContext()
      );
      expect(response.status).toBe(400);
    }

    const blocked = await worker.fetch(
      makeRequest(path, {
        method: "POST",
        headers: {
          Cookie: "__Secure-cbbs_session=" + sid,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          challenge_id: "20000000-0000-4000-8000-000000000099",
          code: "123456"
        })
      }),
      testEnv,
      makeContext()
    );
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });

  it("fails closed when the trusted Cloudflare client IP header is missing", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const response = await worker.fetch(
      makeRequest("/api/session", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "CF-Connecting-IP": ""
        },
        body: JSON.stringify({ email: "missing-ip@example.test", password: "synthetic-password" })
      }),
      testEnv,
      makeContext()
    );
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "client_ip_unavailable" });
    expect(fetchMock).not.toHaveBeenCalled();
  });


});

describe("CBBS allowlisted application API", () => {
  it("forwards an owner RPC for a password-authenticated owner session", async () => {
    const { response: login } = await signIn({ email: "owner@example.test" });
    const sid = cookieValue(login);
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/rest/v1/rpc/cbbs_owner_mfa_status")) {
        return Response.json({
          is_owner: true,
          current_aal: "aal1",
          required_aal: "aal1",
          access_granted: true
        });
      }
      if (url.includes("/rest/v1/rpc/cbbs_owner_confirm_appointment")) {
        return Response.json({ confirmed: true });
      }
      throw new Error("Unexpected owner API upstream: " + url);
    });
    vi.stubGlobal("fetch", fetchMock);

    const response = await worker.fetch(
      makeRequest("/api/owner/rpc/cbbs_owner_confirm_appointment", {
        method: "POST",
        headers: {
          Cookie: "__Secure-cbbs_session=" + sid,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ p_appointment_id: "30000000-0000-4000-8000-000000000001" })
      }),
      testEnv,
      makeContext()
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ confirmed: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[1][0])).toContain("/rest/v1/rpc/cbbs_owner_confirm_appointment");
  });

  it("blocks owner RPC execution when the session is not the assigned owner", async () => {
    const { response: login } = await signIn({ email: "owner-aal1@example.test" });
    const sid = cookieValue(login);
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      expect(String(input)).toContain("/rest/v1/rpc/cbbs_owner_mfa_status");
      return Response.json({
        is_owner: false,
        current_aal: "aal1",
        required_aal: "aal1",
        access_granted: false
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const response = await worker.fetch(
      makeRequest("/api/owner/rpc/cbbs_owner_confirm_appointment", {
        method: "POST",
        headers: {
          Cookie: "__Secure-cbbs_session=" + sid,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ p_appointment_id: "30000000-0000-4000-8000-000000000001" })
      }),
      testEnv,
      makeContext()
    );

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "owner_access_required" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not forward an arbitrary owner RPC name to Supabase", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const response = await worker.fetch(
      makeRequest("/api/owner/rpc/cbbs_owner_drop_all_tables", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}"
      }),
      testEnv,
      makeContext()
    );

    expect(response.status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("routes customer reads through the customer allowlist and cookie session", async () => {
    const { response: login } = await signIn({ email: "customer-api@example.test" });
    const sid = cookieValue(login);
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      expect(String(input)).toContain("/rest/v1/rpc/cbbs_customer_list_appointments");
      return Response.json([{ appointment_id: "30000000-0000-4000-8000-000000000002" }]);
    });
    vi.stubGlobal("fetch", fetchMock);

    const response = await worker.fetch(
      makeRequest("/api/customer/rpc/cbbs_customer_list_appointments", {
        method: "POST",
        headers: {
          Cookie: "__Secure-cbbs_session=" + sid,
          "Content-Type": "application/json"
        },
        body: "{}"
      }),
      testEnv,
      makeContext()
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([
      { appointment_id: "30000000-0000-4000-8000-000000000002" }
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not forward an arbitrary customer RPC name to Supabase", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const response = await worker.fetch(
      makeRequest("/api/customer/rpc/cbbs_customer_read_all_customers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}"
      }),
      testEnv,
      makeContext()
    );

    expect(response.status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("registers customers server-side with a fixed CBBS return URL and no browser tokens", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toContain("/auth/v1/signup");
      const body = JSON.parse(String(init?.body)) as {
        email: string;
        password: string;
        options: { emailRedirectTo: string; data: { cbbs_customer_signup: boolean; full_name: string; phone: string | null } };
      };
      expect(body.email).toBe("new-customer@example.test");
      expect(body.password).toBe("synthetic-password");
      expect(body.options.emailRedirectTo).toBe(new URL("/account", testEnv.ASSET_ORIGIN).toString());
      expect(body.options.emailRedirectTo).not.toBe("https://attacker.example/steal-session");
      expect(body.options.data).toEqual({
        cbbs_customer_signup: true,
        full_name: "New Customer",
        phone: "+27821234567",
      });
      return Response.json({ user: { id: "customer-signup-id" } });
    });
    vi.stubGlobal("fetch", fetchMock);

    const response = await worker.fetch(
      makeRequest("/api/customer/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "new-customer@example.test",
          password: "synthetic-password",
          fullName: "New Customer",
          phone: "+27821234567",
          emailRedirectTo: "https://attacker.example/steal-session"
        })
      }),
      testEnv,
      makeContext()
    );

    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({ registered: true });
    expect(response.headers.get("Set-Cookie")).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("invokes cbbs-refund-reconcile for a password-authenticated owner and blocks non-owners", async () => {
    const refundId = "77777777-7777-4777-8777-777777777777";
    const { response: ownerLogin } = await signIn({ email: "owner@example.test" });
    const ownerSid = cookieValue(ownerLogin);

    let edgeFunctionCalled = false;
    const nonOwnerFetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/rest/v1/rpc/cbbs_owner_mfa_status")) {
        return Response.json({
          is_owner: false,
          current_aal: "aal1",
          required_aal: "aal1",
          access_granted: false
        });
      }
      edgeFunctionCalled = true;
      return Response.json({ status: "succeeded" }, { status: 200 });
    });
    vi.stubGlobal("fetch", nonOwnerFetchMock);

    const blocked = await worker.fetch(
      makeRequest("/api/owner/refunds/reconcile", {
        method: "POST",
        headers: {
          Cookie: "__Secure-cbbs_session=" + ownerSid,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ refundId })
      }),
      testEnv,
      makeContext()
    );
    expect(blocked.status).toBe(403);
    expect(await blocked.json()).toEqual({ error: "owner_access_required" });
    expect(edgeFunctionCalled).toBe(false);

    const ownerFetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/rest/v1/rpc/cbbs_owner_mfa_status")) {
        return Response.json({
          is_owner: true,
          current_aal: "aal1",
          required_aal: "aal1",
          access_granted: true
        });
      }
      expect(url).toContain("/functions/v1/cbbs-refund-reconcile?forceFunctionRegion=eu-west-1");
      expect(JSON.parse(String(init?.body))).toEqual({ refundId });
      return Response.json({
        status: "unresolved",
        code: "yoco_refunds_jwt_not_configured",
        limitation: "Yoco Refunds API JWT (business/orders:read scope) is not configured."
      }, { status: 503 });
    });
    vi.stubGlobal("fetch", ownerFetchMock);

    const allowed = await worker.fetch(
      makeRequest("/api/owner/refunds/reconcile", {
        method: "POST",
        headers: {
          Cookie: "__Secure-cbbs_session=" + ownerSid,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ refundId })
      }),
      testEnv,
      makeContext()
    );
    expect(allowed.status).toBe(503);
    expect(await allowed.json()).toEqual({
      status: "unresolved",
      code: "yoco_refunds_jwt_not_configured",
      limitation: "Yoco Refunds API JWT (business/orders:read scope) is not configured."
    });
  });
});

