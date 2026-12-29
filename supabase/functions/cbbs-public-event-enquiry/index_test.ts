import { createHandler, type EventEnquiryDependencies, type RpcName, type RpcResult } from "./handler.ts";

const allowedOrigin = "https://ntandosway7929.github.io";
const expectedHostname = "ntandosway7929.github.io";
const enquiryId = "8c69b02f-1c18-4d74-9a8c-3f1d9a61b3c0";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function validBody() {
  return {
    turnstileToken: "test-turnstile-token",
    request: {
      fullName: "Event Customer",
      contact: "event.customer@example.invalid",
      eventType: "Wedding",
      eventDate: "2027-03-10",
      venueName: "Garden Venue",
      venueAddress: "Matsulu, Mpumalanga",
      groupSize: 8,
      preferredCompletionTime: "13:30",
      requestedServices: ["Professional makeup", "Individual eyelashes"],
      customerMessage: "Two makeup applications and one lash service.",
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
  submissionId?: string;
} = {}) {
  const events: string[] = [];
  const rpcArgs: Array<{ name: RpcName; args: Record<string, unknown> }> = [];
  const dependencies: EventEnquiryDependencies = {
    env: (name) => ({
      SB_REGION: options.region ?? "eu-west-1",
      CBBS_ALLOWED_ORIGIN: allowedOrigin,
      CBBS_TURNSTILE_EXPECTED_HOSTNAME: expectedHostname,
      TURNSTILE_SECRET_KEY: "test-secret",
      CBBS_RATE_LIMIT_HMAC_SECRET: "test-rate-limit-secret-with-at-least-32-characters",
    }[name] ?? ""),
    rpc: async (name: RpcName, args: Record<string, unknown>): Promise<RpcResult> => {
      events.push("rpc:" + name);
      rpcArgs.push({ name, args });
      if (name === "cbbs_allow_public_event_enquiry") {
        return { data: options.rateAllowed ?? true, error: null };
      }
      return { data: options.submissionId ?? enquiryId, error: null };
    },
    fetcher: async (input: RequestInfo | URL): Promise<Response> => {
      events.push(String(input));
      return new Response(JSON.stringify({
        success: options.challengeSuccess ?? true,
        hostname: options.hostname ?? expectedHostname,
        action: options.action ?? "cbbs_event_enquiry",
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
    return new Request("https://cbbs-test.functions.supabase.co/cbbs-public-event-enquiry", {
      method,
      headers,
      body: method === "POST" ? JSON.stringify(body) : undefined,
    });
  };
  return { handler, request, events, rpcArgs };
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
  assert(response.status === 503, "Missing trusted client IP did not fail closed");
  assert(test.events.length === 0, "Untrusted forwarded IP header was accepted");
});

Deno.test("rejects invalid event fields before calling external services", async () => {
  const body = validBody();
  body.request.groupSize = 0;
  const test = harness();
  const response = await test.handler(test.request(body));
  assert(response.status === 400, "Invalid group size was accepted");
  assert(test.events.length === 0, "Invalid event fields reached a downstream service");
});

Deno.test("enforces the database rate limit after Turnstile verification", async () => {
  const test = harness({ rateAllowed: false });
  const response = await test.handler(test.request());
  assert(response.status === 429, "Rate-limited request was not rejected");
  assert(response.headers.get("Retry-After") === "3600", "Retry-After was not supplied");
  assert(
    test.events.length === 2
      && test.events[0] === "https://challenges.cloudflare.com/turnstile/v0/siteverify"
      && test.events[1] === "rpc:cbbs_allow_public_event_enquiry",
    "The request reached event creation before passing rate limiting",
  );
});

Deno.test("rejects a failed Turnstile token before event creation", async () => {
  const test = harness({ challengeSuccess: false });
  const response = await test.handler(test.request());
  assert(response.status === 403, "Invalid Turnstile token was accepted");
  assert(
    test.events.length === 1
      && test.events[0] === "https://challenges.cloudflare.com/turnstile/v0/siteverify",
    "Invalid token reached the database limiter or event creation",
  );
});

Deno.test("rejects a valid token for another hostname or action", async () => {
  const wrongHost = harness({ hostname: "attacker.example" });
  const wrongHostResponse = await wrongHost.handler(wrongHost.request());
  assert(wrongHostResponse.status === 403, "Wrong Turnstile hostname was accepted");

  const wrongAction = harness({ action: "login" });
  const wrongActionResponse = await wrongAction.handler(wrongAction.request());
  assert(wrongActionResponse.status === 403, "Wrong Turnstile action was accepted");
});

Deno.test("creates one structured event enquiry after challenge and rate checks", async () => {
  const test = harness();
  const response = await test.handler(test.request());
  const payload = await response.json();
  assert(response.status === 200, "Valid event enquiry failed");
  assert(payload.eventEnquiryId === enquiryId, "Event enquiry reference was not returned");
  assert(
    test.events[0] === "https://challenges.cloudflare.com/turnstile/v0/siteverify"
      && test.events[1] === "rpc:cbbs_allow_public_event_enquiry"
      && test.events[2] === "rpc:cbbs_submit_public_event_enquiry",
    "Event enquiry creation did not follow challenge verification and rate limiting",
  );
  const submission = test.rpcArgs[1];
  assert(submission.args.p_event_type === "Wedding", "Event type was not mapped to the database RPC");
  assert(submission.args.p_event_date === "2027-03-10", "Event date was not preserved");
  assert(submission.args.p_group_size === 8, "Group size was not mapped");
  assert(
    Array.isArray(submission.args.p_requested_services)
      && submission.args.p_requested_services.length === 2,
    "Requested services were not mapped",
  );
});

Deno.test("rejects a malformed database reference response", async () => {
  const test = harness({ submissionId: "not-a-uuid" });
  const response = await test.handler(test.request());
  assert(response.status === 502, "Malformed database response was accepted");
});
