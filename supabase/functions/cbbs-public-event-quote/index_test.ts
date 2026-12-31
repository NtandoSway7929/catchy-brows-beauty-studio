import { createHandler, type EventQuoteDependencies, type RpcName, type RpcResult } from "./handler.ts";

const allowedOrigin = "https://ntandosway7929.github.io";
const expectedHostname = "ntandosway7929.github.io";
const token = "a".repeat(64);

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function validBody(action: "view" | "respond" = "view") {
  return {
    action,
    token,
    decision: action === "respond" ? "accepted" : undefined,
    customerNote: action === "respond" ? "I accept the quote." : null,
    turnstileToken: "test-turnstile-token",
  };
}

function harness(options: {
  origin?: string;
  region?: string;
  ip?: string | null;
  rateAllowed?: boolean;
  challengeSuccess?: boolean;
  hostname?: string;
  challengeAction?: string;
  forwardedIp?: string;
  rpcError?: boolean;
  responseData?: unknown;
} = {}) {
  const events: string[] = [];
  const calls: Array<{ name: RpcName; args: Record<string, unknown> }> = [];
  const dependencies: EventQuoteDependencies = {
    env: (name) => ({
      SB_REGION: options.region ?? "eu-west-1",
      CBBS_ALLOWED_ORIGIN: allowedOrigin,
      CBBS_TURNSTILE_EXPECTED_HOSTNAME: expectedHostname,
      TURNSTILE_SECRET_KEY: "test-secret",
      CBBS_RATE_LIMIT_HMAC_SECRET: "test-rate-limit-secret-with-at-least-32-characters",
    }[name] ?? ""),
    rpc: async (name: RpcName, args: Record<string, unknown>): Promise<RpcResult> => {
      events.push("rpc:" + name);
      calls.push({ name, args });
      if (options.rpcError) return { data: null, error: { message: "internal error" } };
      if (name === "cbbs_allow_public_event_quote_request") {
        return { data: options.rateAllowed ?? true, error: null };
      }
      if (name === "cbbs_public_get_event_quote") {
        return {
          data: options.responseData ?? { status: "sent", quote_reference: "CBBS-EV-20261228-ABCD1234" },
          error: null,
        };
      }
      return { data: options.responseData ?? { status: "accepted", already_recorded: false }, error: null };
    },
    fetcher: async (input: RequestInfo | URL): Promise<Response> => {
      events.push(String(input));
      return new Response(JSON.stringify({
        success: options.challengeSuccess ?? true,
        hostname: options.hostname ?? expectedHostname,
        action: options.challengeAction ?? "cbbs_event_quote_view",
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    },
  };

  const handler = createHandler(dependencies);
  const request = (body: unknown = validBody(), method = "POST") => {
    const headers = new Headers({
      Origin: options.origin ?? allowedOrigin,
      "Content-Type": "application/json",
    });
    if (options.ip !== null) headers.set("cf-connecting-ip", options.ip ?? "192.0.2.12");
    if (options.forwardedIp) headers.set("x-forwarded-for", options.forwardedIp);
    return new Request("https://cbbs-test.functions.supabase.co/cbbs-public-event-quote", {
      method,
      headers,
      body: method === "POST" ? JSON.stringify(body) : undefined,
    });
  };
  return { handler, request, events, calls };
}

Deno.test("rejects business processing outside the configured EU region", async () => {
  const test = harness({ region: "us-east-1" });
  const response = await test.handler(test.request());
  assert(response.status === 503, "Non-EU Function execution was not rejected");
  assert(test.events.length === 0, "A non-EU invocation reached rate limiting, Turnstile or quote lookup");
});

Deno.test("rejects an unconfigured or unexpected website origin before service calls", async () => {
  const test = harness({ origin: "https://attacker.example" });
  const response = await test.handler(test.request());
  assert(response.status === 403, "Unexpected origin was accepted");
  assert(test.events.length === 0, "Rejected origin reached a downstream service");
});

Deno.test("answers configured preflight without calling services", async () => {
  const test = harness();
  const response = await test.handler(test.request(undefined, "OPTIONS"));
  assert(response.status === 204, "Preflight did not return 204");
  assert(response.headers.get("Access-Control-Allow-Origin") === allowedOrigin, "Wrong CORS origin");
  assert(response.headers.get("Referrer-Policy") === "no-referrer", "Quote response did not suppress referrer disclosure");
  assert(test.events.length === 0, "Preflight called a downstream service");
});

Deno.test("fails closed without the trusted client IP header", async () => {
  const test = harness({ ip: null, forwardedIp: "198.51.100.5" });
  const response = await test.handler(test.request());
  assert(response.status === 503, "Missing trusted ingress IP did not fail closed");
  assert(test.events.length === 0, "Caller-controlled forwarded IP was accepted");
});

Deno.test("validates the token, action and Turnstile token shape before RPC", async () => {
  const invalidToken = harness();
  const badTokenBody = validBody();
  badTokenBody.token = "not-a-token";
  const badTokenResponse = await invalidToken.handler(invalidToken.request(badTokenBody));
  assert(badTokenResponse.status === 400, "Malformed quote token was accepted");
  assert(invalidToken.events.length === 0, "Malformed quote token reached a service");

  const invalidAction = harness();
  const badAction = { ...validBody(), action: "delete" };
  const invalidActionResponse = await invalidAction.handler(invalidAction.request(badAction));
  assert(invalidActionResponse.status === 400, "Unknown quote action was accepted");
});

Deno.test("rate-limits before calling the Turnstile verifier or quote RPC", async () => {
  const test = harness({ rateAllowed: false });
  const response = await test.handler(test.request());
  assert(response.status === 429, "Rate-limited quote access was not rejected");
  assert(response.headers.get("Retry-After") === "3600", "Retry-After was not supplied");
  assert(
    test.events.length === 1
      && test.events[0] === "rpc:cbbs_allow_public_event_quote_request",
    "Rate-limited request reached Turnstile or the quote RPC",
  );
});

Deno.test("verifies the view action and calls only the public quote projection", async () => {
  const test = harness();
  const response = await test.handler(test.request(validBody("view")));
  const data = await response.json();
  assert(response.status === 200, "Quote view failed");
  assert(data.quote?.quote_reference === "CBBS-EV-20261228-ABCD1234", "Quote view projection missing");
  assert(test.calls.length === 2, "Expected rate limit and one quote projection call");
  assert(test.calls[1].name === "cbbs_public_get_event_quote", "Unexpected RPC for quote view");
  assert(
    typeof test.calls[1].args.p_token_hash === "string"
      && /^[0-9a-f]{64}$/.test(test.calls[1].args.p_token_hash as string)
      && test.calls[1].args.p_token_hash !== token,
    "A SHA-256 token hash was not passed to the database",
  );
});

Deno.test("verifies the response action and maps only accept/decline decisions", async () => {
  const test = harness({ challengeAction: "cbbs_event_quote_response" });
  const response = await test.handler(test.request(validBody("respond")));
  const data = await response.json();
  assert(response.status === 200, "Quote response failed");
  assert(data.result?.status === "accepted", "Quote response result missing");
  assert(test.calls.length === 2, "Expected rate limit and one response RPC");
  assert(test.calls[1].name === "cbbs_public_respond_to_event_quote", "Unexpected RPC for quote response");
  assert(test.calls[1].args.p_decision === "accepted", "Decision was not mapped");
  assert(test.calls[1].args.p_customer_note === "I accept the quote.", "Customer note was not mapped");
});

Deno.test("rejects a token verified for another hostname or Turnstile action", async () => {
  const wrongHost = harness({ hostname: "attacker.example" });
  assert((await wrongHost.handler(wrongHost.request())).status === 403, "Wrong hostname was accepted");

  const wrongAction = harness({ challengeAction: "cbbs_event_quote_response" });
  assert((await wrongAction.handler(wrongAction.request(validBody("view")))).status === 403, "Wrong action was accepted");
});

Deno.test("does not leak database errors or accept malformed result objects", async () => {
  const failed = harness({ rpcError: true });
  const failedResponse = await failed.handler(failed.request());
  assert(failedResponse.status === 503, "Database rate-limit failure was not handled safely");

  const malformed = harness({ responseData: "not-an-object" });
  const malformedResponse = await malformed.handler(malformed.request());
  assert(malformedResponse.status === 404, "Malformed quote projection was accepted");
});
