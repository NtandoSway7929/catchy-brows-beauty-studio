import { env, exports as workerExports } from "cloudflare:workers";
import { createExecutionContext, runInDurableObject } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SessionVault } from "../src/session-vault";
import type { BrokerEnv } from "../src/types";
import { createSessionBroker, type BrokerExecutionContext } from "../src/index";

const testEnv = env as BrokerEnv;
// workerd intentionally does not simulate jurisdiction pinning. Tests inject the
// unpinned local namespace; the exported production handler always selects EU.
const worker = createSessionBroker(
  (ctx, name) => ctx.exports.SessionVault.getByName(name)
);

const allowedOrigin = "https://cbbs.example.test";

function makeContext(): BrokerExecutionContext {
  return createExecutionContext() as unknown as BrokerExecutionContext;
}

function makeRequest(path: string, init: RequestInit = {}): Request {
  const headers = new Headers(init.headers);
  if (!headers.has("Origin")) headers.set("Origin", allowedOrigin);
  if (!headers.has("Sec-Fetch-Site")) headers.set("Sec-Fetch-Site", "same-origin");
  return new Request("https://cbbs.example.test" + path, { ...init, headers });
}

async function signIn(options: { expiresIn?: number } = {}) {
  const accessToken = "synthetic-access-token";
  const refreshToken = "synthetic-refresh-token";
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("grant_type=password")) {
      return Response.json({
        access_token: accessToken,
        refresh_token: refreshToken,
        expires_in: options.expiresIn ?? 3600,
        user: { id: "synthetic-user-id", email: "customer@example.test" }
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
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "customer@example.test", password: "synthetic-password" })
    }),
    testEnv,
    ctx
  );
  return { response, ctx, fetchMock, accessToken, refreshToken };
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
    const { response, ctx, accessToken, refreshToken } = await signIn();
    expect(response.status).toBe(200);
    const cookie = response.headers.get("Set-Cookie") ?? "";
    expect(cookie).toContain("Path=/api");
    expect(cookie).toContain("Secure");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Strict");
    expect(cookie).not.toMatch(/Domain=/i);

    const body = await response.text();
    expect(body).toContain("synthetic-user-id");
    expect(body).toContain("customer@example.test");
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
    const { response: login, fetchMock } = await signIn();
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
      user: { id: "synthetic-user-id", email: "customer@example.test" }
    });
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    expect(fetchMock).toHaveBeenCalledTimes(1);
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
});
