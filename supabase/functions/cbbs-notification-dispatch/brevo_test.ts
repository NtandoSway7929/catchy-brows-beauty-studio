import { createBrevoTransport } from "./brevo.ts";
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
    CBBS_BREVO_API_KEY: "xkeysib-test-key-that-is-not-real",
    CBBS_BREVO_SENDER_EMAIL: "bookings@catchybrowsbeautystudio.co.za",
    CBBS_BREVO_SENDER_NAME: "Catchy Brows Beauty Studio",
    ...overrides,
  };
  return (name: string) => values[name] ?? "";
}

Deno.test("Brevo stays disabled without explicit enablement", async () => {
  let calls = 0;
  const transport = createBrevoTransport(env({ CBBS_EMAIL_DISPATCH_ENABLED: "false" }), async () => {
    calls += 1;
    return new Response(null, { status: 201 });
  });
  assert(transport.readyChannels.length === 0, "Email became ready without explicit enablement");
  const result = await transport.send(message);
  assert(!result.accepted && calls === 0, "Disabled adapter called Brevo");
});

Deno.test("Brevo stays disabled when sender settings are incomplete or invalid", () => {
  const transport = createBrevoTransport(env({ CBBS_BREVO_SENDER_EMAIL: "not-an-email" }));
  assert(transport.readyChannels.length === 0, "Invalid sender enabled email dispatch");
});

Deno.test("Brevo sends reviewed plain text with stable idempotency and correlation", async () => {
  const captured: { url?: string; headers?: Headers; body?: Record<string, unknown> } = {};
  const transport = createBrevoTransport(env(), async (input, init) => {
    captured.url = String(input);
    captured.headers = new Headers(init?.headers);
    captured.body = JSON.parse(String(init?.body));
    return Response.json({ messageId: "<201798300811.5787683@relay.domain.com>" }, { status: 201 });
  });

  const result = await transport.send(message);
  assert(transport.readyChannels.length === 1 && transport.readyChannels[0] === "email", "Email is not the sole enabled channel");
  assert(captured.url === "https://api.brevo.com/v3/smtp/email", "Wrong Brevo endpoint");
  assert(captured.headers?.get("api-key") === "xkeysib-test-key-that-is-not-real", "API key header missing");
  assert(captured.headers?.get("content-type") === "application/json", "JSON content type missing");
  const custom = captured.body?.headers as Record<string, string>;
  assert(custom.IdempotencyKey === id, "Stable UUID idempotency key missing");
  assert(custom["X-Mailin-custom"] === `cbbs_notification_id=${id}`, "Webhook correlation value missing");
  assert(captured.body?.textContent === message.content.text, "Plain text template not included");
  assert(!("htmlContent" in (captured.body ?? {})), "Adapter unexpectedly sent HTML");
  assert(result.accepted && result.providerReference === "<201798300811.5787683@relay.domain.com>", "Provider acceptance/reference not parsed");
});

Deno.test("Brevo treats duplicate idempotency responses as already accepted", async () => {
  const transport = createBrevoTransport(env(), async () =>
    Response.json({ code: "duplicate_parameter" }, { status: 400 })
  );
  const result = await transport.send(message);
  assert(result.accepted, "Duplicate notification was not acknowledged");
});

Deno.test("Brevo maps rate limits and ambiguous provider failures to safe retry codes", async () => {
  const limited = createBrevoTransport(env(), async () => new Response(null, { status: 429 }));
  const unavailable = createBrevoTransport(env(), async () => new Response(null, { status: 503 }));
  assert((await limited.send(message)).errorCode === "provider_rate_limited", "429 mapping failed");
  assert((await unavailable.send(message)).errorCode === "provider_timeout", "5xx mapping failed");
});

Deno.test("Brevo does not expose provider error text", async () => {
  const transport = createBrevoTransport(env(), async () =>
    Response.json({ code: "invalid_parameter", message: "private provider detail" }, { status: 400 })
  );
  const result = await transport.send(message);
  assert(!result.accepted && result.errorCode === "provider_rejected", "4xx was not rejected safely");
  assert(!JSON.stringify(result).includes("private provider detail"), "Provider response leaked");
});

Deno.test("Brevo treats a network exception as an ambiguous timeout", async () => {
  const transport = createBrevoTransport(env(), async () => {
    throw new DOMException("network interruption", "AbortError");
  });
  assert((await transport.send(message)).errorCode === "provider_timeout", "Network failure was not classified");
});
