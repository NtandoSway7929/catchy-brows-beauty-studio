import { createBrevoWebhookHandler } from "./webhook_handler.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const secret = "brevo-webhook-token-with-at-least-32-characters";
const id = "88d59f6e-b2d5-4e50-8cd1-97de91b32401";

function harness(options: { result?: unknown; fail?: boolean } = {}) {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const handler = createBrevoWebhookHandler({
    env: (name) => name === "CBBS_BREVO_WEBHOOK_BEARER_TOKEN" ? secret : "",
    rpc: async (name, args) => {
      calls.push({ name, args });
      return options.fail
        ? { data: null, error: { message: "database detail" } }
        : { data: options.result ?? true, error: null };
    },
  });
  const sample = {
    event: "delivered",
    "message-id": "<201798300811.5787683@relay.domain.com>",
    "X-Mailin-custom": `cbbs_notification_id=${id}`,
    ts_event: 1798459200,
  };
  const request = (authorization = `Bearer ${secret}`, payload: unknown = sample) =>
    new Request("https://cbbs.example.invalid/functions/v1/cbbs-brevo-webhook", {
      method: "POST",
      headers: { Authorization: authorization, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  return { handler, request, calls };
}

Deno.test("Brevo webhook rejects requests without the configured bearer token", async () => {
  const test = harness();
  const response = await test.handler(test.request("Bearer invalid"));
  assert(response.status === 401 && test.calls.length === 0, "Unauthenticated webhook reached database");
});

Deno.test("Brevo webhook records only allowlisted delivery metadata", async () => {
  const test = harness();
  const response = await test.handler(test.request());
  const body = await response.json();
  assert(response.status === 202 && body.status === "recorded", "Valid event was not acknowledged");
  assert(test.calls.length === 1, "Expected exactly one database call");
  assert(test.calls[0].name === "cbbs_record_brevo_delivery_event", "Wrong RPC invoked");
  assert(test.calls[0].args.p_notification_id === id, "Outbox correlation ID was lost");
  assert(test.calls[0].args.p_event_type === "delivered", "Event type not normalized");
  assert(test.calls[0].args.p_provider_message_id === "201798300811.5787683@relay.domain.com", "Message ID not normalized");
  assert(typeof test.calls[0].args.p_event_key === "string", "Event idempotency key missing");
  assert(!("email" in test.calls[0].args) && !("subject" in test.calls[0].args), "Customer details leaked to database RPC");
});

Deno.test("Brevo webhook acknowledges duplicate or unmatched events", async () => {
  const test = harness({ result: false });
  const response = await test.handler(test.request());
  const body = await response.json();
  assert(response.status === 202 && body.status === "duplicate_or_unmatched", "Duplicate was not handled");
});

Deno.test("Brevo webhook rejects malformed, oversized and non-JSON requests", async () => {
  const test = harness();
  const invalid = await test.handler(test.request(`Bearer ${secret}`, { event: "delivered" }));
  assert(invalid.status === 400, "Malformed event was accepted");
  const large = await test.handler(new Request("https://cbbs.example.invalid/hook", {
    method: "POST",
    headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
    body: "x".repeat(9_000),
  }));
  assert(large.status === 413, "Oversized body was accepted");
  const plain = await test.handler(new Request("https://cbbs.example.invalid/hook", {
    method: "POST",
    headers: { Authorization: `Bearer ${secret}`, "Content-Type": "text/plain" },
    body: "{}",
  }));
  assert(plain.status === 415, "Non-JSON payload was accepted");
});

Deno.test("Brevo webhook ignores event types outside delivery-state reconciliation", async () => {
  const test = harness();
  const response = await test.handler(test.request(`Bearer ${secret}`, { event: "opened" }));
  const body = await response.json();
  assert(response.status === 202 && body.status === "ignored", "Untracked event was not ignored");
  assert(test.calls.length === 0, "Untracked event reached database");
});

Deno.test("Brevo webhook retries database errors without exposing details", async () => {
  const test = harness({ fail: true });
  const response = await test.handler(test.request());
  const body = await response.json();
  assert(response.status === 503 && body.code === "event_recording_unavailable", "RPC failure not retriable");
  assert(!JSON.stringify(body).includes("database detail"), "Database error leaked");
});
