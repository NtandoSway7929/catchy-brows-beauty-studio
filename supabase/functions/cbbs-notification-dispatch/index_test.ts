import {
  createHandler,
  type DeliveryChannel,
  type DeliveryMessage,
  type DispatcherDependencies,
  type NotificationTransport,
  type RpcName,
  type RpcResult,
} from "./handler.ts";

const workerSecret = "test-worker-secret-with-at-least-32-characters";
const notificationId = "88d59f6e-b2d5-4e50-8cd1-97de91b32401";
const leaseToken = "8999d8ab-f6a4-4e9d-b7d5-e3e83d43a2a1";
const fixedNow = Date.parse("2026-12-28T12:00:00.000Z");

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function claim(overrides: Record<string, unknown> = {}) {
  return {
    notification_id: notificationId,
    lease_token: leaseToken,
    event_type: "training.payment_deadline_cancelled",
    channel: "email",
    recipient_name: "Customer",
    recipient_email: "customer@example.invalid",
    recipient_phone: null,
    payload: {
      training_enrolment_id: "2c3e7b16-67b2-47d1-94bd-2c920d203baa",
      payment_deadline_at: "2026-12-28T10:00:00.000Z",
      cancelled_at: "2026-12-28T10:01:00.000Z",
    },
    attempt_number: 1,
    lease_expires_at: "2026-12-28T12:02:00.000Z",
    ...overrides,
  };
}

function approved(overrides: Record<string, unknown> = {}) {
  return [{
    authorized: true,
    reason: "transactional",
    event_type: "training.payment_deadline_cancelled",
    channel: "email",
    recipient_name: "Customer",
    recipient_email: "customer@example.invalid",
    recipient_phone: null,
    payload: {
      training_enrolment_id: "2c3e7b16-67b2-47d1-94bd-2c920d203baa",
      payment_deadline_at: "2026-12-28T10:00:00.000Z",
      cancelled_at: "2026-12-28T10:01:00.000Z",
    },
    ...overrides,
  }];
}

function harness(options: {
  secret?: string;
  readyChannels?: readonly string[];
  bypassChannelFilter?: boolean;
  reminderEnqueueError?: boolean;
  reminderEnqueueData?: unknown;
  claims?: unknown[];
  authorizationRows?: unknown;
  claimError?: boolean;
  authorizationError?: boolean;
  completionError?: boolean;
  sendResult?: { accepted: boolean; providerReference?: string; errorCode?: string };
} = {}) {
  const events: string[] = [];
  const calls: Array<{ name: RpcName; args: Record<string, unknown> }> = [];
  const sent: DeliveryMessage[] = [];

  const dependencies: DispatcherDependencies = {
    env: (name) => name === "CBBS_NOTIFICATION_WORKER_SECRET"
      ? options.secret ?? workerSecret
      : "",
    now: () => fixedNow,
    rpc: async (name, args): Promise<RpcResult> => {
      events.push(name);
      calls.push({ name, args });
      if (name === "cbbs_enqueue_due_appointment_reminders") {
        return options.reminderEnqueueError
          ? { data: null, error: { message: "reminder enqueue unavailable" } }
          : {
            data: options.reminderEnqueueData === undefined
              ? 2
              : options.reminderEnqueueData,
            error: null,
          };
      }
      if (name === "cbbs_claim_notification_batch") {
        return options.claimError
          ? { data: null, error: { message: "database unavailable" } }
          : {
            data: (options.claims ?? [claim()]).filter((item) => {
              if (options.bypassChannelFilter || options.readyChannels === undefined) return true;
              if (typeof item !== "object" || item === null || Array.isArray(item)) return true;
              return options.readyChannels.includes(String((item as Record<string, unknown>).channel));
            }),
            error: null,
          };
      }
      if (name === "cbbs_authorize_notification_send") {
        return options.authorizationError
          ? { data: null, error: { message: "preflight unavailable" } }
          : {
            data: options.authorizationRows ?? approved(),
            error: null,
          };
      }
      return options.completionError
        ? { data: null, error: { message: "completion unavailable" } }
        : { data: null, error: null };
    },
    transport: {
      readyChannels: (options.readyChannels ?? ["email", "whatsapp"]) as readonly DeliveryChannel[],
      send: async (message) => {
        events.push("provider.send");
        sent.push(message);
        return options.sendResult ?? {
          accepted: true,
          providerReference: "provider-message-123",
        };
      },
    } satisfies NotificationTransport,
  };

  const handler = createHandler(dependencies);
  const request = (method = "POST", secret = workerSecret) =>
    new Request("https://cbbs.example.invalid/notification-dispatch", {
      method,
      headers: secret ? { Authorization: `Bearer ${secret}` } : {},
    });

  return { handler, request, events, calls, sent };
}

Deno.test("rejects requests without the private worker secret before database access", async () => {
  const test = harness();
  const response = await test.handler(test.request("POST", ""));
  assert(response.status === 401, "Missing bearer secret was not rejected");
  assert(test.calls.length === 0, "Unauthenticated request reached the database");
});

Deno.test("rejects an incorrect private worker secret", async () => {
  const test = harness();
  const response = await test.handler(test.request("POST", "incorrect-worker-secret"));
  assert(response.status === 401, "Incorrect bearer secret was accepted");
  assert(test.calls.length === 0, "Incorrect bearer secret reached the database");
});

Deno.test("fails closed when the worker secret is not configured", async () => {
  const test = harness({ secret: "" });
  const response = await test.handler(test.request());
  assert(response.status === 503, "Missing worker secret did not disable the endpoint");
  assert(test.calls.length === 0, "Unconfigured endpoint reached the database");
});

Deno.test("rejects non-POST methods", async () => {
  const test = harness();
  const response = await test.handler(test.request("GET"));
  assert(response.status === 405, "GET request was accepted");
  assert(test.calls.length === 0, "Non-POST request reached the database");
});

Deno.test("does not claim queue rows while a provider adapter is unavailable", async () => {
  const test = harness({ readyChannels: [] });
  const response = await test.handler(test.request());
  const body = await response.json();
  assert(response.status === 503, "Missing provider did not disable dispatch");
  assert(body.code === "delivery_provider_not_configured", "Wrong disabled status");
  assert(test.calls.length === 0, "The disabled worker claimed or changed queue rows");
  assert(test.sent.length === 0, "The disabled worker invoked a provider");
});


Deno.test("email-only readiness claims and sends email without enabling WhatsApp", async () => {
  const test = harness({
    readyChannels: ["email"],
    claims: [
      claim(),
      claim({ channel: "whatsapp", recipient_email: null, recipient_phone: "+27820000000" }),
    ],
  });
  const response = await test.handler(test.request());
  const body = await response.json();
  const claimCall = test.calls.find((call) => call.name === "cbbs_claim_notification_batch");
  assert(response.status === 200 && body.sent === 1, "Email-only dispatch did not process its eligible message");
  assert(test.sent.length === 1 && test.sent[0].content.channel === "email", "Email-only worker sent a different channel");
  assert(JSON.stringify(claimCall?.args.p_channels) === JSON.stringify(["email"]), "Email-only channel filter was not passed to the database");
});

Deno.test("WhatsApp-only readiness claims and sends WhatsApp without enabling email", async () => {
  const test = harness({
    readyChannels: ["whatsapp"],
    claims: [claim({
      channel: "whatsapp",
      recipient_email: null,
      recipient_phone: "+27820000000",
    })],
    authorizationRows: approved({
      channel: "whatsapp",
      recipient_email: null,
      recipient_phone: "+27820000000",
    }),
  });
  const response = await test.handler(test.request());
  const body = await response.json();
  const claimCall = test.calls.find((call) => call.name === "cbbs_claim_notification_batch");
  assert(response.status === 200 && body.sent === 1, "WhatsApp-only dispatch did not process its eligible message");
  assert(test.sent.length === 1 && test.sent[0].content.channel === "whatsapp", "WhatsApp-only worker sent a different channel");
  assert(JSON.stringify(claimCall?.args.p_channels) === JSON.stringify(["whatsapp"]), "WhatsApp-only channel filter was not passed to the database");
});

Deno.test("rejects a claim that does not match the enabled channel list", async () => {
  const test = harness({
    readyChannels: ["email"],
    bypassChannelFilter: true,
    claims: [claim({ channel: "whatsapp", recipient_email: null, recipient_phone: "+27820000000" })],
  });
  const response = await test.handler(test.request());
  const body = await response.json();
  assert(response.status === 200 && body.malformed === 1, "Mismatched channel claim was not rejected");
  assert(!test.events.includes("cbbs_authorize_notification_send"), "Mismatched channel reached pre-send authorization");
  assert(!test.events.includes("provider.send") && test.sent.length === 0, "Mismatched channel reached a provider");
});

Deno.test("fails closed on unsupported or duplicate configured channels", async () => {
  for (const readyChannels of [["internal"], ["email", "email"], ["sms"], ["email", "whatsapp", "sms"]]) {
    const test = harness({ readyChannels });
    const response = await test.handler(test.request());
    const body = await response.json();
    assert(response.status === 503 && body.code === "delivery_provider_not_configured", "Invalid channel configuration did not fail closed");
    assert(test.calls.length === 0 && test.sent.length === 0, "Invalid channel configuration reached the database or provider");
  }
});

Deno.test("does not claim or send notifications when reminder enqueue fails", async () => {
  const test = harness({ reminderEnqueueError: true });
  const response = await test.handler(test.request());
  const body = await response.json();
  assert(response.status === 503, "Reminder enqueue failure did not stop dispatch");
  assert(body.code === "appointment_reminder_enqueue_unavailable", "Wrong reminder enqueue failure code");
  assert(
    test.events.join("|") === "cbbs_enqueue_due_appointment_reminders",
    "The worker claimed messages after reminder enqueue failed",
  );
  assert(test.sent.length === 0, "The provider was called after reminder enqueue failed");
});

Deno.test("rejects an invalid reminder enqueue count before claiming", async () => {
  const test = harness({ reminderEnqueueData: "2" });
  const response = await test.handler(test.request());
  const body = await response.json();
  assert(response.status === 502, "Invalid reminder enqueue response was accepted");
  assert(body.code === "invalid_appointment_reminder_enqueue_response", "Wrong invalid-response code");
  assert(test.calls.length === 1, "Worker proceeded after an invalid reminder enqueue response");
  assert(test.sent.length === 0, "Provider was called after an invalid reminder enqueue response");
});

Deno.test("claims, authorises, renders, sends and acknowledges in that order", async () => {
  const test = harness();
  const response = await test.handler(test.request());
  const body = await response.json();
  assert(response.status === 200, "Valid dispatch request failed");
  assert(body.remindersQueued === 2, "Due appointment reminders were not enqueued");
  assert(body.claimed === 1 && body.sent === 1, "Notification was not acknowledged as sent");
  assert(
    test.events.join("|") === [
      "cbbs_enqueue_due_appointment_reminders",
      "cbbs_claim_notification_batch",
      "cbbs_authorize_notification_send",
      "provider.send",
      "cbbs_complete_notification_attempt",
    ].join("|"),
    "Provider handoff did not occur between preflight and completion",
  );
  assert(test.sent[0].idempotencyKey === notificationId, "Notification ID was not supplied as provider idempotency key");
  assert(test.sent[0].content.text.includes("Your training booking"), "Versioned customer copy was not rendered");
  assert(test.sent[0].content.template === "training-payment-deadline-cancelled-customer-v1", "Unexpected content template");
  const claimCall = test.calls.find((call) => call.name === "cbbs_claim_notification_batch");
  assert(claimCall?.args.p_batch_size === 10, "Unexpected batch size");
  assert(claimCall?.args.p_lease_seconds === 120, "Unexpected lease duration");
  assert(JSON.stringify(claimCall?.args.p_channels) === JSON.stringify(["email", "whatsapp"]), "Default dispatch must declare both explicitly enabled channels");
});



Deno.test("dispatches customer training enrolment lifecycle messages through authorised transport", async () => {
  const payload = {
    training_enrolment_id: "2c3e7b16-67b2-47d1-94bd-2c920d203baa",
    customer_id: "6e8b2d31-a9f2-47a3-a4f8-8c931c4a2b41",
    programme_name: "Beauty Fundamentals",
    session_name: "January cohort",
    scheduled_date: "2027-01-20",
    seats_requested: 2,
    starts_at: "2027-01-20T08:00:00.000Z",
    ends_at: "2027-01-20T10:00:00.000Z",
    payment_deadline_at: "2027-01-13T08:00:00.000Z",
    customer_message: "Private student note must not be copied",
    owner_response: "Private owner response must not be copied",
  };
  const scenarios = [
    {
      eventType: "training.enrolment_received",
      channel: "email",
      template: "training-enrolment-received-v1",
      expectedCopy: "Your enrolment is not confirmed yet",
    },
    {
      eventType: "training.enrolment_confirmed",
      channel: "whatsapp",
      template: "training-enrolment-confirmed-v1",
      expectedCopy: "Your training enrolment with Catchy Brows Beauty Studio is confirmed",
    },
    {
      eventType: "training.enrolment_declined",
      channel: "email",
      template: "training-enrolment-declined-v1",
      expectedCopy: "unable to approve",
    },
  ] as const;

  for (const scenario of scenarios) {
    const test = harness({
      readyChannels: [scenario.channel],
      claims: [claim({
        event_type: scenario.eventType,
        channel: scenario.channel,
      })],
      authorizationRows: approved({
        event_type: scenario.eventType,
        channel: scenario.channel,
        recipient_email: scenario.channel === "email" ? "customer@example.invalid" : null,
        recipient_phone: scenario.channel === "whatsapp" ? "+27820000000" : null,
        payload,
      }),
    });
    const response = await test.handler(test.request());
    const body = await response.json();

    assert(response.status === 200, `Dispatch failed for ${scenario.eventType}`);
    assert(body.claimed === 1 && body.sent === 1, `Message was not acknowledged for ${scenario.eventType}`);
    assert(test.sent.length === 1, `Expected one provider handoff for ${scenario.eventType}`);
    assert(test.sent[0].content.channel === scenario.channel, `Wrong channel for ${scenario.eventType}`);
    assert(test.sent[0].content.template === scenario.template, `Wrong reviewed template for ${scenario.eventType}`);
    assert(test.sent[0].content.text.includes(scenario.expectedCopy), `Expected copy missing for ${scenario.eventType}`);
    assert(!test.sent[0].content.text.includes("Private student note"), "Student note leaked through worker dispatch");
    assert(!test.sent[0].content.text.includes("Private owner response"), "Owner response leaked through worker dispatch");
    assert(test.sent[0].idempotencyKey === notificationId, "Worker did not preserve the notification idempotency key");

    const preflightIndex = test.events.indexOf("cbbs_authorize_notification_send");
    const sendIndex = test.events.indexOf("provider.send");
    const completionIndex = test.events.indexOf("cbbs_complete_notification_attempt");
    assert(preflightIndex >= 0 && preflightIndex < sendIndex && sendIndex < completionIndex,
      `Worker bypassed authorisation or acknowledgement order for ${scenario.eventType}`);
  }
});

Deno.test("does not send unknown marketing templates even after database consent authorisation", async () => {
  const marketingClaim = claim({
    event_type: "marketing.campaign",
    recipient_name: null,
    recipient_email: null,
    payload: null,
  });
  const test = harness({
    claims: [marketingClaim],
    authorizationRows: approved({
      reason: "consent_active",
      event_type: "marketing.campaign",
      recipient_name: "Marketing Customer",
      recipient_email: "marketing@example.invalid",
      payload: { subject: "Unreviewed campaign", body: "Unreviewed free-form copy." },
    }),
  });
  const response = await test.handler(test.request());
  const body = await response.json();
  const completion = test.calls.find((call) => call.name === "cbbs_complete_notification_attempt");
  assert(response.status === 200, "Unrecognised marketing event broke the batch response");
  assert(test.sent.length === 0, "Unrecognised marketing content reached the provider");
  assert(body.templateErrors === 1, "Unsupported template was not counted");
  assert(completion?.args.p_error_code === "notification_template_unavailable", "Unsupported template was not safely deferred");
});

Deno.test("does not send or acknowledge a denied notification", async () => {
  const test = harness({
    authorizationRows: [{
      authorized: false,
      reason: "consent_not_active",
      event_type: null,
      channel: null,
      recipient_name: null,
      recipient_email: null,
      recipient_phone: null,
      payload: null,
    }],
  });
  const response = await test.handler(test.request());
  const body = await response.json();
  assert(response.status === 200, "Denied item caused the batch to fail");
  assert(body.unauthorized === 1, "Denied item was not counted");
  assert(!test.events.includes("provider.send"), "Denied notification reached the provider");
  assert(!test.events.includes("cbbs_complete_notification_attempt"), "Denied item was incorrectly acknowledged");
});

Deno.test("schedules a bounded exponential retry after provider rejection", async () => {
  const test = harness({
    claims: [claim({ attempt_number: 2 })],
    sendResult: { accepted: false, errorCode: "provider_temporary_failure" },
  });
  const response = await test.handler(test.request());
  const body = await response.json();
  const completion = test.calls.find((call) => call.name === "cbbs_complete_notification_attempt");
  assert(response.status === 200 && body.failed === 1, "Provider failure was not recorded");
  assert(
    completion?.args.p_retry_at === "2026-12-28T12:02:00.000Z",
    "Retry delay did not use the bounded exponential schedule",
  );
  assert(completion?.args.p_error_code === "provider_temporary_failure", "Safe provider error code was not retained");
});

Deno.test("does not report a sent message as acknowledged when completion fails", async () => {
  const test = harness({ completionError: true });
  const response = await test.handler(test.request());
  const body = await response.json();
  assert(response.status === 200, "Partial acknowledgement failure broke the batch response");
  assert(body.completionErrors === 1, "Completion failure was not surfaced");
  assert(body.providerAcceptedUnacknowledged === 1, "Potential duplicate-delivery boundary was hidden");
  assert(body.sent === 0, "Unacknowledged delivery was reported as fully reconciled");
});

Deno.test("does not deliver when database preflight fails", async () => {
  const test = harness({ authorizationError: true });
  const response = await test.handler(test.request());
  const body = await response.json();
  assert(response.status === 200, "Preflight failure broke the batch response");
  assert(body.preflightErrors === 1, "Preflight failure was not counted");
  assert(!test.events.includes("provider.send"), "Provider was called without a successful preflight");
});
