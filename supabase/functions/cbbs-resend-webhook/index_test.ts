import { createResendWebhookHandler } from "./webhook_handler.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const secretBytes = new TextEncoder().encode("cbbs-resend-webhook-test-secret-32bytes");
const secret = `whsec_${btoa(String.fromCharCode(...secretBytes))}`;
const fixedNow = 1_798_459_200_000;
const notificationId = "88d59f6e-b2d5-4e50-8cd1-97de91b32401";
const emailId = "49a3999c-0ce1-4ea6-ab68-afcd6dc2e794";

function b64(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes));
}

async function signature(messageId: string, timestamp: string, raw: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    secretBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signed = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`${messageId}.${timestamp}.${raw}`),
  );
  return `v1,${b64(new Uint8Array(signed))}`;
}

function samplePayload(type = "email.delivered") {
  return {
    type,
    created_at: new Date(fixedNow).toISOString(),
    data: {
      email_id: emailId,
      message_id: "<provider-message@example.net>",
      to: ["customer@example.invalid"],
      subject: "This personal subject must not be stored",
      tags: { cbbs_notification_id: notificationId },
    },
  };
}

function harness(options: { result?: unknown; fail?: boolean } = {}) {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const handler = createResendWebhookHandler({
    env: (name) => name === "CBBS_RESEND_WEBHOOK_SECRET" ? secret : "",
    now: () => fixedNow,
    rpc: async (name, args) => {
      calls.push({ name, args });
      return options.fail
        ? { data: null, error: { message: "private database detail" } }
        : { data: options.result ?? true, error: null };
    },
  });
  const request = async (
    payload: unknown = samplePayload(),
    messageId = "msg_cbbs-test-event_01",
    timestamp = String(Math.floor(fixedNow / 1000)),
    rawOverride?: string,
  ) => {
    const raw = rawOverride ?? JSON.stringify(payload);
    const signed = await signature(messageId, timestamp, raw);
    return new Request("https://cbbs.example.invalid/functions/v1/cbbs-resend-webhook", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "svix-id": messageId,
        "svix-timestamp": timestamp,
        "svix-signature": signed,
      },
      body: raw,
    });
  };
  return { handler, request, calls };
}

Deno.test("Resend webhook rejects requests without valid Svix signatures", async () => {
  const test = harness();
  const request = await test.request();
  const bad = new Request(request.url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "svix-id": request.headers.get("svix-id") ?? "",
      "svix-timestamp": request.headers.get("svix-timestamp") ?? "",
      "svix-signature": "v1,invalid",
    },
    body: await request.text(),
  });
  const response = await test.handler(bad);
  assert(response.status === 401 && test.calls.length === 0, "Invalid signature reached the database");
});

Deno.test("Resend webhook verifies the raw body and records only minimal delivery metadata", async () => {
  const test = harness();
  const response = await test.handler(await test.request());
  const body = await response.json();
  assert(response.status === 202 && body.status === "recorded", "Valid event was not acknowledged");
  assert(test.calls.length === 1, "Expected exactly one database call");
  assert(test.calls[0].name === "cbbs_record_resend_delivery_event", "Wrong RPC invoked");
  assert(test.calls[0].args.p_notification_id === notificationId, "Outbox correlation ID was lost");
  assert(test.calls[0].args.p_provider_message_id === emailId, "Resend email ID was not retained");
  assert(test.calls[0].args.p_event_type === "delivered", "Event type not normalized");
  assert(typeof test.calls[0].args.p_event_key === "string", "Webhook event idempotency key missing");
  assert(!("to" in test.calls[0].args) && !("subject" in test.calls[0].args), "Customer details leaked to database RPC");
});

Deno.test("Resend webhook rejects stale timestamps before parsing the body", async () => {
  const test = harness();
  const stale = String(Math.floor(fixedNow / 1000) - 301);
  const response = await test.handler(await test.request(samplePayload(), "msg_stale_event", stale));
  assert(response.status === 401 && test.calls.length === 0, "Stale webhook replay was accepted");
});

Deno.test("Resend webhook acknowledges duplicate or unmatched events", async () => {
  const test = harness({ result: false });
  const response = await test.handler(await test.request());
  const body = await response.json();
  assert(response.status === 202 && body.status === "duplicate_or_unmatched", "Duplicate was not handled");
});

Deno.test("Resend webhook maps only transactional delivery-state events", async () => {
  const mappings: Array<[string, string]> = [
    ["email.sent", "sent"],
    ["email.delivered", "delivered"],
    ["email.delivery_delayed", "deferred"],
    ["email.bounced", "hard_bounced"],
    ["email.complained", "spam"],
    ["email.failed", "error"],
    ["email.suppressed", "blocked"],
  ];
  for (const [input, expected] of mappings) {
    const test = harness();
    const response = await test.handler(await test.request(samplePayload(input)));
    assert(response.status === 202, `Event ${input} was not accepted`);
    assert(test.calls[0]?.args.p_event_type === expected, `Event ${input} was not mapped to ${expected}`);
  }
});

Deno.test("Resend webhook ignores opens, clicks and unrelated account events", async () => {
  const test = harness();
  const response = await test.handler(await test.request(samplePayload("email.opened")));
  const body = await response.json();
  assert(response.status === 202 && body.status === "ignored", "Untracked event was not ignored");
  assert(test.calls.length === 0, "Untracked event reached database");
});

Deno.test("Resend webhook rejects malformed correlation and provider identifiers", async () => {
  const test = harness();
  const payload = samplePayload();
  payload.data.tags.cbbs_notification_id = "not-a-uuid";
  const response = await test.handler(await test.request(payload));
  assert(response.status === 400 && test.calls.length === 0, "Malformed event was accepted");
});

Deno.test("Resend webhook rejects oversized and unconfigured requests", async () => {
  const test = harness();
  const large = await test.handler(new Request("https://cbbs.example.invalid/hook", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "svix-id": "msg_large_event",
      "svix-timestamp": String(Math.floor(fixedNow / 1000)),
      "svix-signature": "v1,not-used",
    },
    body: "x".repeat(9_000),
  }));
  assert(large.status === 413, "Oversized body was accepted");

  const unconfigured = createResendWebhookHandler({
    env: () => "",
    now: () => fixedNow,
    rpc: async () => ({ data: true, error: null }),
  });
  const response = await unconfigured(await test.request());
  assert(response.status === 503, "Missing webhook secret did not fail closed");
});

Deno.test("Resend webhook never exposes database error details", async () => {
  const test = harness({ fail: true });
  const response = await test.handler(await test.request());
  const body = await response.json();
  assert(response.status === 503 && body.code === "event_recording_unavailable", "RPC failure was not retryable");
  assert(!JSON.stringify(body).includes("private database detail"), "Database error leaked");
});
