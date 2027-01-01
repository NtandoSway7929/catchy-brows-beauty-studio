import { createResendTransport } from "./resend.ts";
import type { DeliveryMessage } from "./handler.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const id = "88d59f6e-b2d5-4e50-8cd1-97de91b32401";
const message: DeliveryMessage = {
  notificationId: id,
  idempotencyKey: id,
  eventType: "appointment.confirmed",
  channel: "email",
  recipientName: "Customer",
  recipientEmail: "customer@example.invalid",
  recipientPhone: null,
  content: {
    template: "appointment-confirmed-v1",
    channel: "email",
    subject: "Your Catchy Brows appointment is confirmed",
    text: "Hello,\nYour appointment is confirmed.",
  },
};

function env(overrides: Record<string, string> = {}) {
  const values: Record<string, string> = {
    CBBS_EMAIL_DISPATCH_ENABLED: "true",
    CBBS_RESEND_API_KEY: "re_test_key-that-is-not-real-and-only-for-unit-tests",
    CBBS_RESEND_SENDER_EMAIL: "bookings@catchybrowsbeautystudio.co.za",
    CBBS_RESEND_SENDER_NAME: "Catchy Brows Beauty Studio",
    ...overrides,
  };
  return (name: string) => values[name] ?? "";
}

Deno.test("Resend stays disabled without explicit enablement", async () => {
  let calls = 0;
  const transport = createResendTransport(env({ CBBS_EMAIL_DISPATCH_ENABLED: "false" }), async () => {
    calls += 1;
    return Response.json({ id }, { status: 200 });
  });
  assert(transport.readyChannels.length === 0, "Email became ready without explicit enablement");
  const result = await transport.send(message);
  assert(!result.accepted && calls === 0, "Disabled adapter called Resend");
});

Deno.test("Resend stays disabled when sender settings or API credentials are invalid", () => {
  const invalidSender = createResendTransport(env({ CBBS_RESEND_SENDER_EMAIL: "not-an-email" }));
  const wrongDomain = createResendTransport(env({ CBBS_RESEND_SENDER_EMAIL: "booking@example.com" }));
  const missingKey = createResendTransport(env({ CBBS_RESEND_API_KEY: "" }));
  assert(invalidSender.readyChannels.length === 0, "Invalid sender enabled email dispatch");
  assert(wrongDomain.readyChannels.length === 0, "Non-CBBS sender domain enabled email dispatch");
  assert(missingKey.readyChannels.length === 0, "Missing API key enabled email dispatch");
});

Deno.test("Resend sends reviewed plain text with bearer auth, tag correlation and stable idempotency", async () => {
  const captured: { url?: string; headers?: Headers; body?: Record<string, unknown> } = {};
  const transport = createResendTransport(env(), async (input, init) => {
    captured.url = String(input);
    captured.headers = new Headers(init?.headers);
    captured.body = JSON.parse(String(init?.body));
    return Response.json({ id }, { status: 200 });
  });

  const result = await transport.send(message);
  assert(transport.readyChannels.length === 1 && transport.readyChannels[0] === "email", "Email is not the sole enabled channel");
  assert(captured.url === "https://api.resend.com/emails", "Wrong Resend endpoint");
  assert(captured.headers?.get("authorization") === "Bearer re_test_key-that-is-not-real-and-only-for-unit-tests", "Bearer API key missing");
  assert(captured.headers?.get("content-type") === "application/json", "JSON content type missing");
  assert(captured.headers?.get("Idempotency-Key") === id, "Stable UUID idempotency key missing");
  assert(captured.body?.from === "Catchy Brows Beauty Studio <bookings@catchybrowsbeautystudio.co.za>", "Sender identity was not formatted");
  assert(JSON.stringify(captured.body?.to) === JSON.stringify(["customer@example.invalid"]), "Recipient missing");
  assert(captured.body?.text === message.content.text, "Plain text template not included");
  assert(typeof captured.body?.html === "string", "Branded HTML was not included");
  assert(String(captured.body?.html).includes("Catchy Brows"), "Branded wordmark was not included");
  assert(String(captured.body?.html).includes("#7b3fb3"), "CBBS brand colour was not applied");
  const tags = captured.body?.tags as Array<Record<string, string>>;
  assert(tags[0]?.name === "cbbs_notification_id" && tags[0]?.value === id, "Outbox correlation tag missing");
  assert(result.accepted && result.providerReference === id, "Provider acceptance/reference not parsed");
});

Deno.test("Resend escapes message text before inserting it into branded HTML", async () => {
  const hostileMessage: DeliveryMessage = {
    ...message,
    content: {
      ...message.content,
      text: "Hello <img src=x onerror=alert(1)>",
    },
  };
  let html = "";
  const transport = createResendTransport(env(), async (_input, init) => {
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    html = String(body.html ?? "");
    return Response.json({ id }, { status: 200 });
  });
  const result = await transport.send(hostileMessage);
  assert(result.accepted, "Escaped branded HTML was not sent");
  assert(html.includes("&lt;img"), "Untrusted text was not HTML-escaped");
  assert(!html.includes("<img"), "Untrusted text became a live HTML element");
});

Deno.test("Resend rejects malformed provider message references", async () => {
  const transport = createResendTransport(env(), async () => Response.json({ id: "not-a-uuid" }, { status: 200 }));
  const result = await transport.send(message);
  assert(!result.accepted && result.errorCode === "provider_rejected", "Malformed provider ID was accepted");
});

Deno.test("Resend maps rate limits, concurrent idempotency and ambiguous failures safely", async () => {
  const limited = createResendTransport(env(), async () => new Response(null, { status: 429 }));
  const concurrent = createResendTransport(env(), async () =>
    Response.json({ error: { name: "concurrent_idempotent_requests" } }, { status: 409 })
  );
  const unavailable = createResendTransport(env(), async () => new Response(null, { status: 503 }));
  assert((await limited.send(message)).errorCode === "provider_rate_limited", "429 mapping failed");
  assert((await concurrent.send(message)).errorCode === "provider_temporary_failure", "Concurrent idempotency mapping failed");
  assert((await unavailable.send(message)).errorCode === "provider_timeout", "5xx mapping failed");
});

Deno.test("Resend does not expose provider error text", async () => {
  const transport = createResendTransport(env(), async () =>
    Response.json({ name: "validation_error", message: "private provider detail" }, { status: 400 })
  );
  const result = await transport.send(message);
  assert(!result.accepted && result.errorCode === "provider_rejected", "4xx was not rejected safely");
  assert(!JSON.stringify(result).includes("private provider detail"), "Provider response leaked");
});

Deno.test("Resend treats a network exception as an ambiguous timeout", async () => {
  const transport = createResendTransport(env(), async () => {
    throw new DOMException("network interruption", "AbortError");
  });
  assert((await transport.send(message)).errorCode === "provider_timeout", "Network failure was not classified");
});
