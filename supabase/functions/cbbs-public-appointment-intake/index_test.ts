import { createHandler, type IntakeDependencies, type RpcName, type RpcResult } from "./handler.ts";

const allowedOrigin = "https://ntandosway7929.github.io";
const expectedHostname = "ntandosway7929.github.io";
const appointmentId = "8c69b02f-1c18-4d74-9a8c-3f1d9a61b3c0";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function validBody() {
  return {
    turnstileToken: "test-turnstile-token",
    request: {
      fullName: "Test Customer",
      contact: "test.customer@example.invalid",
      requestedStartAt: "2027-01-10T10:00:00.000Z",
      locationType: "studio",
      address: null,
      customerMessage: "Test request",
      serviceSlugs: ["classic-manicure"],
      idempotencyKey: "8c69b02f-1c18-4d74-9a8c-3f1d9a61b3c0",
    },
  };
}

function harness(options: {
  origin?: string;
  region?: string;
  ip?: string | null;
  rateAllowed?: boolean;
  challengeSuccess?: boolean;
  hostname?: string;
  action?: string;
  forwardedIp?: string;
} = {}) {
  const events: string[] = [];
  const dependencies: IntakeDependencies = {
    env: (name) => ({
      SB_REGION: options.region ?? "eu-west-1",
      CBBS_ALLOWED_ORIGIN: allowedOrigin,
      CBBS_TURNSTILE_EXPECTED_HOSTNAME: expectedHostname,
      TURNSTILE_SECRET_KEY: "test-secret",
      CBBS_RATE_LIMIT_HMAC_SECRET: "test-rate-limit-secret-with-at-least-32-characters",
    }[name] ?? ""),
    rpc: async (name: RpcName, _args: Record<string, unknown>): Promise<RpcResult> => {
      events.push("rpc:" + name);
      if (name === "cbbs_allow_public_appointment_intake") {
        return { data: options.rateAllowed ?? true, error: null };
      }
      return { data: appointmentId, error: null };
    },
    fetcher: async (input: RequestInfo | URL, _init?: RequestInit): Promise<Response> => {
      events.push(String(input));
      return new Response(JSON.stringify({
        success: options.challengeSuccess ?? true,
        hostname: options.hostname ?? expectedHostname,
        action: options.action ?? "cbbs_appointment_request",
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    },
  };

  const handler = createHandler(dependencies);
  const request = (body: unknown = validBody(), method = "POST") => {
    const headers = new Headers({
      Origin: options.origin ?? allowedOrigin,
      "Content-Type": "application/json",
    });
    if (options.ip !== null) headers.set("cf-connecting-ip", options.ip ?? "192.0.2.10");
    if (options.forwardedIp) headers.set("x-forwarded-for", options.forwardedIp);
    return new Request("https://cbbs-test.functions.supabase.co/cbbs-public-appointment-intake", {
      method,
      headers,
      body: method === "POST" ? JSON.stringify(body) : undefined,
    });
  };
  return { handler, request, events };
}

Deno.test("rejects business processing outside the configured EU region", async () => {
  const test = harness({ region: "us-east-1" });
  const response = await test.handler(test.request());
  assert(response.status === 503, "Non-EU Function execution was not rejected");
  assert(test.events.length === 0, "A non-EU invocation reached Turnstile or the database");
});

Deno.test("allows only the configured website origin", async () => {
  const test = harness({ origin: "https://attacker.example" });
  const response = await test.handler(test.request());
  assert(response.status === 403, "Unexpected origin was accepted");
  assert(test.events.length === 0, "Rejected origin reached a downstream service");
});

Deno.test("answers the configured browser preflight without calling services", async () => {
  const test = harness();
  const response = await test.handler(test.request(undefined, "OPTIONS"));
  assert(response.status === 204, "Preflight did not return 204");
  assert(response.headers.get("Access-Control-Allow-Origin") === allowedOrigin, "Wrong CORS origin");
  assert(test.events.length === 0, "Preflight called a downstream service");
});

Deno.test("fails closed when the trusted edge IP header is absent", async () => {
  const test = harness({ ip: null, forwardedIp: "198.51.100.99" });
  const response = await test.handler(test.request());
  assert(response.status === 503, "Missing Cloudflare client IP did not fail closed");
  assert(test.events.length === 0, "Untrusted forwarded IP header was accepted");
});

Deno.test("enforces the database rate limit after Turnstile verification", async () => {
  const test = harness({ rateAllowed: false });
  const response = await test.handler(test.request());
  assert(response.status === 429, "Rate-limited request was not rejected");
  assert(response.headers.get("Retry-After") === "3600", "Retry-After was not supplied");
  assert(
    test.events.length === 2
      && test.events[0] === "https://challenges.cloudflare.com/turnstile/v0/siteverify"
      && test.events[1] === "rpc:cbbs_allow_public_appointment_intake",
    "A fake-token request reached the database limiter or appointment insert",
  );
});

Deno.test("rejects a failed Turnstile token before appointment creation", async () => {
  const test = harness({ challengeSuccess: false });
  const response = await test.handler(test.request());
  assert(response.status === 403, "Invalid Turnstile token was accepted");
  assert(test.events.length === 1 && test.events[0] === "https://challenges.cloudflare.com/turnstile/v0/siteverify", "Invalid token reached the database limiter or appointment insert");
});

Deno.test("rejects a valid token for another hostname or action", async () => {
  const wrongHost = harness({ hostname: "attacker.example" });
  const wrongHostResponse = await wrongHost.handler(wrongHost.request());
  assert(wrongHostResponse.status === 403, "Wrong Turnstile hostname was accepted");

  const wrongAction = harness({ action: "login" });
  const wrongActionResponse = await wrongAction.handler(wrongAction.request());
  assert(wrongActionResponse.status === 403, "Wrong Turnstile action was accepted");
});

Deno.test("submits only after server-side Turnstile validation and rate limiting", async () => {
  const test = harness();
  const response = await test.handler(test.request());
  const payload = await response.json();
  assert(response.status === 200, "Valid appointment request failed");
  assert(payload.appointmentId === appointmentId, "Appointment reference was not returned");
  assert(
    test.events[0] === "https://challenges.cloudflare.com/turnstile/v0/siteverify"
      && test.events[1] === "rpc:cbbs_allow_public_appointment_intake"
      && test.events[2] === "rpc:cbbs_submit_appointment_request",
    "Appointment creation did not follow challenge verification and rate limiting",
  );
});
