import { renderNotification } from "./templates.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const trainingId = "2c3e7b16-67b2-47d1-94bd-2c920d203baa";
const customerId = "8c49e8a2-a8f5-487f-a3df-10b63ef7317c";
const paymentId = "9f1d0e49-0fc7-4fd9-a730-c6a5b7e5c488";
const attemptId = "38d14f6d-44cf-4fe4-bbc7-7ce89b5f2e1a";
const eventId = "4b14d75f-8112-42a1-9a7a-0b6f9ad7dd23";

Deno.test("renders customer training cancellation using fixed copy and Johannesburg time", () => {
  const result = renderNotification("training.payment_deadline_cancelled", "email", {
    training_enrolment_id: trainingId,
    payment_deadline_at: "2026-12-28T10:00:00.000Z",
    cancelled_at: "2026-12-28T10:01:00.000Z",
    reason: "customer supplied arbitrary text must not be echoed",
  });
  assert(result !== null, "Training cancellation was not rendered");
  assert(result.template === "training-payment-deadline-cancelled-customer-v1", "Wrong customer template version");
  assert(result.subject.includes("training booking"), "Customer subject was not generated");
  assert(result.text.includes("payment deadline"), "Payment deadline was omitted");
  assert(!result.text.includes("customer supplied arbitrary text"), "Untrusted payload text was echoed");
  assert(result.text.includes("12:00"), "Timestamp was not converted to Johannesburg local time");
});

Deno.test("renders event cancellation to WhatsApp as plain text", () => {
  const result = renderNotification("event.payment_deadline_cancelled", "whatsapp", {
    event_booking_id: eventId,
    payment_deadline_at: "2026-12-28T10:00:00.000Z",
    cancelled_at: "2026-12-28T10:01:00.000Z",
    reason: "Ignored producer copy",
  });
  assert(result !== null, "Event cancellation was not rendered");
  assert(result.channel === "whatsapp", "Wrong channel returned");
  assert(result.text.includes("event booking"), "Event wording was not used");
  assert(!result.text.includes("Ignored producer copy"), "Producer text was echoed to customer");
});

Deno.test("renders owner booking cancellation with reconciled amounts", () => {
  const result = renderNotification("training.payment_deadline_cancelled", "internal", {
    training_enrolment_id: trainingId,
    customer_id: customerId,
    payment_deadline_at: "2026-12-28T10:00:00.000Z",
    cancelled_at: "2026-12-28T10:01:00.000Z",
    required_amount: 1500,
    paid_by_deadline: 1000,
    released_calendar_allocations: true,
  });
  assert(result !== null, "Owner cancellation alert was not rendered");
  assert(result.text.includes("R"), "ZAR amount was not formatted");
  assert(result.text.includes("Calendar allocation released: Yes"), "Calendar release evidence was omitted");
});

Deno.test("renders missing-obligation alerts only for internal owners", () => {
  const payload = {
    training_enrolment_id: trainingId,
    customer_id: customerId,
    payment_deadline_at: "2026-12-28T10:00:00.000Z",
    action_required: "Untrusted text should not change message content",
  };
  const result = renderNotification("training.payment_obligation_missing", "internal", payload);
  assert(result !== null, "Internal missing-obligation alert was not rendered");
  assert(result.text.includes("No payment obligation exists"), "Operational issue was not explained");
  assert(!result.text.includes("Untrusted text"), "Payload copy was not constrained");
  assert(renderNotification("training.payment_obligation_missing", "email", payload) === null, "Internal event was exposed as an email");
});

Deno.test("renders payment verification holds only as internal owner alerts", () => {
  const result = renderNotification("event.payment_deadline_verification_required", "internal", {
    event_booking_id: eventId,
    payment_deadline_at: "2026-12-28T10:00:00.000Z",
    action_required: "Untrusted instruction",
    customer_notification_sent: false,
  });
  assert(result !== null, "Verification hold was not rendered");
  assert(result.text.includes("Keep the booking") , "Verification hold instructions were omitted");
  assert(result.text.includes("No customer notification was sent"), "Customer communication state was omitted");
  assert(!result.text.includes("Untrusted instruction"), "Arbitrary instruction was echoed");
  assert(renderNotification("event.payment_deadline_verification_required", "whatsapp", {
    event_booking_id: eventId,
    payment_deadline_at: "2026-12-28T10:00:00.000Z",
    customer_notification_sent: false,
  }) === null, "Verification hold was exposed to a customer channel");
});

Deno.test("renders late checkout payment only as an owner review alert", () => {
  const result = renderNotification("payment.checkout_late_success_requires_owner_review", "internal", {
    checkout_attempt_id: attemptId,
    payment_transaction_id: paymentId,
    provider_completed_at: "2026-12-28T10:30:00.000Z",
    payment_deadline_at: "2026-12-28T10:00:00.000Z",
    booking_type: "event",
    booking_id: eventId,
    allocated: false,
    action_required: "Ignored arbitrary text",
  });
  assert(result !== null, "Late checkout owner alert was not rendered");
  assert(result.text.includes("after the booking payment deadline"), "Late payment state was not described");
  assert(result.text.includes("Allocated to the booking: No"), "Non-allocation was not made clear");
  assert(!result.text.includes("Ignored arbitrary text"), "Arbitrary action text was echoed");
});

Deno.test("rejects unknown event types, malformed payloads and unsupported channels", () => {
  assert(renderNotification("appointment.confirmed", "email", {}) === null, "Unimplemented appointment event was accepted");
  assert(renderNotification("training.payment_deadline_cancelled", "email", {}) === null, "Missing cancellation fields were accepted");
  assert(renderNotification("payment.checkout_late_success_requires_owner_review", "email", {}) === null, "Internal payment alert was accepted on email");
  assert(renderNotification("event.payment_obligation_missing", "sms", {}) === null, "Unsupported channel was accepted");
  assert(renderNotification("event.payment_deadline_verification_required", "internal", {
    event_booking_id: "not-a-uuid",
    payment_deadline_at: "invalid",
    customer_notification_sent: false,
  }) === null, "Malformed identifiers and timestamps were accepted");
});

Deno.test("rejects malformed owner amounts rather than generating an ambiguous alert", () => {
  const result = renderNotification("event.payment_deadline_cancelled", "internal", {
    event_booking_id: eventId,
    customer_id: customerId,
    payment_deadline_at: "2026-12-28T10:00:00.000Z",
    cancelled_at: "2026-12-28T10:01:00.000Z",
    required_amount: "not-money",
    paid_by_deadline: 0,
    released_calendar_allocations: true,
  });
  assert(result === null, "Invalid owner amounts were accepted");
});
