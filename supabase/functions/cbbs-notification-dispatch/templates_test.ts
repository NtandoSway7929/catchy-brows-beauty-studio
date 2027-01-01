import { renderNotification } from "./templates.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const trainingId = "2c3e7b16-67b2-47d1-94bd-2c920d203baa";
const customerId = "8c49e8a2-a8f5-487f-a3df-10b63ef7317c";
const paymentId = "9f1d0e49-0fc7-4fd9-a730-c6a5b7e5c488";
const attemptId = "38d14f6d-44cf-4fe4-bbc7-7ce89b5f2e1a";
const eventId = "4b14d75f-8112-42a1-9a7a-0b6f9ad7dd23";

Deno.test("renders verified customer account welcome only as transactional email", () => {
  const payload = {
    customer_id: customerId,
    full_name: "A customer name",
    untrusted_message: "This must never be copied into the welcome email",
  };
  const result = renderNotification("customer.account_welcome", "email", payload);
  assert(result !== null, "Customer account welcome was not rendered");
  assert(result.template === "customer-account-welcome-v1", "Wrong welcome template version");
  assert(result.subject === "Welcome to Catchy Brows Beauty Studio", "Welcome subject was not rendered");
  assert(result.text.includes("A customer name"), "Customer name was not included");
  assert(result.text.includes("verified"), "Email verification status was not explained");
  assert(result.text.includes("https://admin.catchybrowsbeautystudio.co.za/account"), "Account sign-in link was missing");
  assert(!result.text.includes("untrusted_message"), "Untrusted payload fields were echoed");
  assert(renderNotification("customer.account_welcome", "whatsapp", payload) === null, "Welcome message was exposed to WhatsApp");
  assert(renderNotification("customer.account_welcome", "internal", payload) === null, "Welcome message was exposed to the internal channel");
});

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

Deno.test("renders appointment request and owner review alerts without arbitrary producer copy", () => {
  const received = renderNotification("appointment.request_received", "email", {
    appointment_id: attemptId,
    requested_start_at: "2026-12-28T10:00:00.000Z",
    location_type: "studio",
    customer_message: "Do not repeat this private customer note",
  });
  assert(received !== null, "Appointment request acknowledgement was not rendered");
  assert(received.text.includes("not confirmed yet"), "Request was incorrectly presented as confirmed");
  assert(!received.text.includes("private customer note"), "Customer note was echoed");

  const owner = renderNotification("appointment.requested", "internal", {
    appointment_id: attemptId,
    customer_id: customerId,
    requested_start_at: "2026-12-28T10:00:00.000Z",
    location_type: "house_call",
  });
  assert(owner !== null && owner.channel === "internal", "Appointment request owner alert was not rendered");
  assert(owner.text.includes("House call"), "Appointment location was omitted");
});

Deno.test("renders confirmation, decline and six-hour reminder only to customer channels", () => {
  const confirmed = renderNotification("appointment.confirmed", "email", {
    appointment_id: attemptId,
    confirmed_start_at: "2026-12-28T10:00:00.000Z",
    confirmed_end_at: "2026-12-28T11:00:00.000Z",
    location_type: "studio",
  });
  assert(confirmed !== null && confirmed.text.includes("is confirmed"), "Confirmation copy was not rendered");

  const declined = renderNotification("appointment.declined", "whatsapp", {
    appointment_id: attemptId,
    requested_start_at: "2026-12-28T10:00:00.000Z",
    location_type: "studio",
    owner_response: "Arbitrary owner response is not exposed",
  });
  assert(declined !== null && declined.text.includes("unable to accommodate"), "Decline copy was not rendered");
  assert(!declined.text.includes("Arbitrary owner response"), "Owner response was echoed without review");

  const reminder = renderNotification("appointment.reminder_6h", "whatsapp", {
    appointment_id: attemptId,
    confirmed_start_at: "2026-12-28T16:00:00.000Z",
    confirmed_end_at: "2026-12-28T17:00:00.000Z",
    location_type: "house_call",
  });
  assert(reminder !== null && reminder.text.includes("approximately six hours"), "Six-hour reminder was not rendered");
  assert(reminder.text.includes("House call"), "Reminder omitted location type");
  assert(renderNotification("appointment.confirmed", "internal", {
    appointment_id: attemptId,
    confirmed_start_at: "2026-12-28T10:00:00.000Z",
    confirmed_end_at: "2026-12-28T11:00:00.000Z",
    location_type: "studio",
  }) === null, "Customer confirmation was exposed as an internal event");
});

Deno.test("renders customer reschedule receipt, approval, decline and owner alert", () => {
  const base = {
    appointment_id: attemptId,
    reschedule_request_id: eventId,
    proposed_start_at: "2026-12-29T10:00:00.000Z",
    proposed_end_at: "2026-12-29T11:00:00.000Z",
  };
  const received = renderNotification("appointment.reschedule_received", "email", {
    ...base,
    current_start_at: "2026-12-28T10:00:00.000Z",
  });
  assert(received !== null && received.text.includes("not yet approved"), "Reschedule receipt was not rendered");

  const approved = renderNotification("appointment.reschedule_approved", "whatsapp", {
    appointment_id: attemptId,
    reschedule_request_id: eventId,
    confirmed_start_at: "2026-12-29T10:00:00.000Z",
    confirmed_end_at: "2026-12-29T11:00:00.000Z",
  });
  assert(approved !== null && approved.text.includes("approved"), "Approved reschedule copy was not rendered");

  const declined = renderNotification("appointment.reschedule_declined", "email", {
    appointment_id: attemptId,
    reschedule_request_id: eventId,
    current_start_at: "2026-12-28T10:00:00.000Z",
    proposed_start_at: "2026-12-29T10:00:00.000Z",
  });
  assert(declined !== null && declined.text.includes("remains confirmed"), "Declined reschedule did not preserve original appointment wording");

  const owner = renderNotification("appointment.reschedule_requested", "internal", {
    ...base,
    customer_id: customerId,
    current_start_at: "2026-12-28T10:00:00.000Z",
  });
  assert(owner !== null && owner.channel === "internal" && owner.subject.includes("needs review"), "Owner reschedule alert was not rendered");
});


Deno.test("renders training request receipt, owner alert, confirmation and decline with fixed copy", () => {
  const base = {
    training_enrolment_id: trainingId,
    customer_id: customerId,
    programme_name: "Beauty Fundamentals",
    session_name: "December cohort",
    scheduled_date: "2027-01-20",
    seats_requested: 2,
    starts_at: "2027-01-20T08:00:00.000Z",
    ends_at: "2027-01-20T10:00:00.000Z",
    payment_deadline_at: "2027-01-13T08:00:00.000Z",
    customer_message: "Private student note must not be copied",
    owner_response: "Private owner response must not be copied",
  };

  const ownerRequest = renderNotification("training.enrolment_requested", "internal", base);
  assert(ownerRequest !== null && ownerRequest.channel === "internal" && ownerRequest.subject.includes("needs review"), "Training request owner notice was not rendered");

  const receipt = renderNotification("training.enrolment_received", "email", base);
  assert(receipt !== null && receipt.text.includes("not confirmed yet"), "Training request receipt incorrectly implied confirmation");
  assert(!receipt.text.includes("Private student note"), "Student note leaked into request receipt");

  const confirmed = renderNotification("training.enrolment_confirmed", "whatsapp", base);
  assert(confirmed !== null && confirmed.subject.includes("place is confirmed") && confirmed.text.includes("enrolment with Catchy Brows Beauty Studio is confirmed"), "Training confirmation was not rendered");
  const expectedDeadline = new Intl.DateTimeFormat("en-ZA", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Africa/Johannesburg",
  }).format(new Date(base.payment_deadline_at));
  assert(confirmed.text.includes(expectedDeadline), "Training payment deadline was not rendered");
  assert(!confirmed.text.includes("Private owner response"), "Owner response leaked into customer message");

  const ownerConfirmed = renderNotification("training.enrolment_confirmed", "internal", base);
  assert(ownerConfirmed !== null && ownerConfirmed.text.includes("seat allocation was recorded"), "Owner confirmation notice was not rendered");

  const declined = renderNotification("training.enrolment_declined", "email", base);
  assert(declined !== null && declined.text.includes("unable to approve"), "Training decline was not rendered");
  assert(!declined.text.includes("Private owner response"), "Private decline response was echoed to customer");

  const ownerDeclined = renderNotification("training.enrolment_declined", "internal", base);
  assert(ownerDeclined !== null && ownerDeclined.text.includes("decision is recorded"), "Owner decline event was not rendered");
});

Deno.test("rejects invalid training enrolment payloads and prevents internal events reaching customers", () => {
  assert(renderNotification("training.enrolment_requested", "email", {
    training_enrolment_id: trainingId,
    programme_name: "Beauty Fundamentals",
    scheduled_date: "20-01-2027",
    seats_requested: 1,
  }) === null, "Malformed training request payload was accepted");
  assert(renderNotification("training.enrolment_confirmed", "email", {
    training_enrolment_id: trainingId,
    programme_name: "Beauty Fundamentals",
    scheduled_date: "2027-01-20",
    seats_requested: 1,
    starts_at: "invalid",
    ends_at: "2027-01-20T10:00:00.000Z",
    payment_deadline_at: "2027-01-13T08:00:00.000Z",
  }) === null, "Invalid training confirmation timestamps were accepted");
  assert(renderNotification("training.enrolment_declined", "internal", {
    training_enrolment_id: trainingId,
    customer_id: customerId,
    programme_name: "Beauty Fundamentals",
    scheduled_date: "2027-01-20",
    seats_requested: 1,
  }) !== null, "Owner training decline was not accepted");
  assert(renderNotification("training.enrolment_declined", "sms", {}) === null, "Unsupported training channel was accepted");
});

Deno.test("rejects unknown event types, malformed payloads and unsupported channels", () => {
  assert(renderNotification("appointment.cancelled", "email", {}) === null, "Unimplemented appointment event was accepted");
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
