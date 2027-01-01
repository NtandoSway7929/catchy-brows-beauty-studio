export type NotificationChannel = "email" | "whatsapp" | "internal";

export type RenderedNotification = {
  template: string;
  channel: NotificationChannel;
  subject: string;
  text: string;
};

type Payload = Record<string, unknown>;

function isRecord(value: unknown): value is Payload {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requiredUuid(payload: Payload, key: string): string | null {
  const value = payload[key];
  return typeof value === "string"
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
    ? value
    : null;
}


function requiredDateOnly(payload: Payload, key: string): string | null {
  const value = payload[key];
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
    ? value
    : null;
}

function requiredText(payload: Payload, key: string, maxLength = 200): string | null {
  const value = payload[key];
  if (typeof value !== "string") return null;
  const normalized = value.trim();
  return normalized.length > 0 && normalized.length <= maxLength ? normalized : null;
}

function optionalText(payload: Payload, key: string, maxLength = 160): string | null {
  const value = payload[key];
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") return null;
  const normalized = value.trim();
  return normalized.length > 0 && normalized.length <= maxLength ? normalized : null;
}

function requiredPositiveInteger(payload: Payload, key: string): number | null {
  const value = payload[key];
  return typeof value === "number" && Number.isInteger(value) && value > 0 && value <= 1000
    ? value
    : null;
}

function formatDateOnly(value: string): string {
  return new Intl.DateTimeFormat("en-ZA", {
    dateStyle: "long",
    timeZone: "UTC",
  }).format(new Date(`${value}T00:00:00.000Z`));
}

function requiredTimestamp(payload: Payload, key: string): Date | null {
  const value = payload[key];
  if (typeof value !== "string" || value.length > 64) return null;
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return null;
  return new Date(timestamp);
}

function formatDate(value: Date): string {
  return new Intl.DateTimeFormat("en-ZA", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Africa/Johannesburg",
  }).format(value);
}

function formatAmount(value: unknown): string | null {
  const numeric = typeof value === "number"
    ? value
    : typeof value === "string" && value.trim().length > 0
    ? Number(value)
    : Number.NaN;
  if (!Number.isFinite(numeric) || numeric < 0 || numeric > 100_000_000) return null;
  return new Intl.NumberFormat("en-ZA", {
    style: "currency",
    currency: "ZAR",
    maximumFractionDigits: 2,
  }).format(numeric);
}

function internal(
  template: string,
  subject: string,
  text: string,
): RenderedNotification {
  return { template, channel: "internal", subject, text };
}

function customer(
  template: string,
  channel: "email" | "whatsapp",
  subject: string,
  text: string,
): RenderedNotification {
  return { template, channel, subject, text };
}

function renderObligationMissing(
  eventType: string,
  channel: NotificationChannel,
  payload: Payload,
): RenderedNotification | null {
  if (channel !== "internal") return null;
  const isTraining = eventType === "training.payment_obligation_missing";
  const idKey = isTraining ? "training_enrolment_id" : "event_booking_id";
  const id = requiredUuid(payload, idKey);
  const customerId = requiredUuid(payload, "customer_id");
  const deadline = requiredTimestamp(payload, "payment_deadline_at");
  if (!id || !customerId || !deadline) return null;

  const label = isTraining ? "Training enrolment" : "Event booking";
  return internal(
    isTraining ? "training-payment-obligation-missing-v1" : "event-payment-obligation-missing-v1",
    `${label} has no payment obligation`,
    [
      `${label} requires owner review.`,
      `Record: ${id}`,
      `Customer record: ${customerId}`,
      `Payment deadline: ${formatDate(deadline)}`,
      "No payment obligation exists for this confirmed booking.",
      "Review the booking and correct the payment setup before sending any payment instructions.",
    ].join("\n"),
  );
}

function renderDeadlineVerification(
  eventType: string,
  channel: NotificationChannel,
  payload: Payload,
): RenderedNotification | null {
  if (channel !== "internal") return null;
  const isTraining = eventType === "training.payment_deadline_verification_required";
  const idKey = isTraining ? "training_enrolment_id" : "event_booking_id";
  const id = requiredUuid(payload, idKey);
  const deadline = requiredTimestamp(payload, "payment_deadline_at");
  if (!id || !deadline || payload.customer_notification_sent !== false) return null;

  const label = isTraining ? "Training enrolment" : "Event booking";
  return internal(
    isTraining ? "training-payment-verification-required-v1" : "event-payment-verification-required-v1",
    `${label} payment needs verification`,
    [
      `${label} is on hold for payment verification.`,
      `Record: ${id}`,
      `Payment deadline: ${formatDate(deadline)}`,
      "Verify the provider transaction. Keep the booking and calendar allocation reserved until the attempt is resolved.",
      "No customer notification was sent by this workflow.",
    ].join("\n"),
  );
}

function renderDeadlineCancelled(
  eventType: string,
  channel: NotificationChannel,
  payload: Payload,
): RenderedNotification | null {
  const isTraining = eventType === "training.payment_deadline_cancelled";
  const idKey = isTraining ? "training_enrolment_id" : "event_booking_id";
  const id = requiredUuid(payload, idKey);
  const deadline = requiredTimestamp(payload, "payment_deadline_at");
  const cancelledAt = requiredTimestamp(payload, "cancelled_at");
  if (!id || !deadline || !cancelledAt) return null;

  const label = isTraining ? "training booking" : "event booking";
  if (channel === "email" || channel === "whatsapp") {
    const subject = isTraining
      ? "An update about your Catchy Brows training booking"
      : "An update about your Catchy Brows event booking";
    return customer(
      isTraining ? "training-payment-deadline-cancelled-customer-v1" : "event-payment-deadline-cancelled-customer-v1",
      channel,
      subject,
      [
        "Hello,",
        "",
        `Your ${label} has been cancelled because the required balance was not verified as paid by the final payment deadline.`,
        `Payment deadline: ${formatDate(deadline)}.`,
        "",
        "If you believe you have already paid, please contact the studio so the payment can be reviewed.",
        "",
        "Catchy Brows Beauty Studio",
      ].join("\n"),
    );
  }

  if (channel !== "internal") return null;
  const customerId = requiredUuid(payload, "customer_id");
  const requiredAmount = formatAmount(payload.required_amount);
  const paidAmount = formatAmount(payload.paid_by_deadline);
  if (!customerId || !requiredAmount || !paidAmount || payload.released_calendar_allocations !== true) {
    return null;
  }

  return internal(
    isTraining ? "training-payment-deadline-cancelled-owner-v1" : "event-payment-deadline-cancelled-owner-v1",
    `${isTraining ? "Training" : "Event"} booking cancelled at payment deadline`,
    [
      `${isTraining ? "Training" : "Event"} booking was cancelled after the final payment deadline.`,
      `Booking record: ${id}`,
      `Customer record: ${customerId}`,
      `Payment deadline: ${formatDate(deadline)}`,
      `Cancelled at: ${formatDate(cancelledAt)}`,
      `Required amount: ${requiredAmount}`,
      `Amount verified by deadline: ${paidAmount}`,
      "Calendar allocation released: Yes",
    ].join("\n"),
  );
}

function renderLateCheckout(
  channel: NotificationChannel,
  payload: Payload,
): RenderedNotification | null {
  if (channel !== "internal") return null;
  const checkoutAttemptId = requiredUuid(payload, "checkout_attempt_id");
  const paymentTransactionId = requiredUuid(payload, "payment_transaction_id");
  const bookingId = requiredUuid(payload, "booking_id");
  const completedAt = requiredTimestamp(payload, "provider_completed_at");
  const deadline = requiredTimestamp(payload, "payment_deadline_at");
  const bookingType = payload.booking_type;
  if (
    !checkoutAttemptId
    || !paymentTransactionId
    || !bookingId
    || !completedAt
    || !deadline
    || (bookingType !== "training" && bookingType !== "event")
    || payload.allocated !== false
  ) return null;

  return internal(
    "payment-late-checkout-owner-review-v1",
    "Late checkout payment requires owner review",
    [
      "A provider reported a successful checkout after the booking payment deadline.",
      `Booking type: ${bookingType === "training" ? "Training" : "Event"}`,
      `Booking record: ${bookingId}`,
      `Checkout attempt: ${checkoutAttemptId}`,
      `Payment transaction: ${paymentTransactionId}`,
      `Provider completed at: ${formatDate(completedAt)}`,
      `Original payment deadline: ${formatDate(deadline)}`,
      "Allocated to the booking: No",
      "Review the late receipt and handle any refund or separate owner-approved arrangement. The original deadline remains enforceable.",
    ].join("\n"),
  );
}


function trainingSessionLabel(payload: Payload): string | null {
  const programme = requiredText(payload, "programme_name");
  const date = requiredDateOnly(payload, "scheduled_date");
  const seats = requiredPositiveInteger(payload, "seats_requested");
  if (!programme || !date || !seats) return null;
  const sessionName = optionalText(payload, "session_name") ?? "Scheduled session";
  return `${programme} · ${sessionName} · ${formatDateOnly(date)} · ${seats} seat${seats === 1 ? "" : "s"}`;
}

function renderTrainingEnrolmentEvent(
  eventType: string,
  channel: NotificationChannel,
  payload: Payload,
): RenderedNotification | null {
  const enrolmentId = requiredUuid(payload, "training_enrolment_id");
  const details = trainingSessionLabel(payload);
  if (!enrolmentId || !details) return null;

  if (eventType === "training.enrolment_requested") {
    if (channel !== "internal") return null;
    const customerId = requiredUuid(payload, "customer_id");
    if (!customerId) return null;
    return internal(
      "training-enrolment-requested-owner-v1",
      "New training enrolment request needs review",
      [
        "A customer has requested a place on a training session.",
        `Enrolment: ${enrolmentId}`,
        `Customer record: ${customerId}`,
        `Requested place: ${details}`,
        "Review the request and remaining session capacity in Training Management before confirming or declining.",
      ].join("\n"),
    );
  }

  if (eventType === "training.enrolment_received") {
    if (channel !== "email" && channel !== "whatsapp") return null;
    return customer(
      "training-enrolment-received-v1",
      channel,
      "We have received your Catchy Brows training enrolment request",
      [
        "Hello,",
        "",
        "Thank you for your interest in Catchy Brows Beauty Studio training.",
        `Request: ${details}.`,
        "Your enrolment is not confirmed yet. The studio will review the request and contact you with an update.",
        "Please do not make a payment until the studio has confirmed your place and issued payment instructions.",
        "",
        "Catchy Brows Beauty Studio",
      ].join("\n"),
    );
  }

  if (eventType === "training.enrolment_confirmed") {
    if (channel === "internal") {
      const deadline = requiredTimestamp(payload, "payment_deadline_at");
      const customerId = requiredUuid(payload, "customer_id");
      if (!deadline || !customerId) return null;
      return internal(
        "training-enrolment-confirmed-owner-v1",
        "Training enrolment confirmed",
        [
          "A training enrolment has been confirmed and its seat allocation was recorded.",
          `Enrolment: ${enrolmentId}`,
          `Customer record: ${customerId}`,
          `Confirmed place: ${details}`,
          `Final payment deadline: ${formatDate(deadline)}`,
          "Review the payment obligation in Training Management if follow-up is required.",
        ].join("\n"),
      );
    }
    if (channel !== "email" && channel !== "whatsapp") return null;
    const startsAt = requiredTimestamp(payload, "starts_at");
    const endsAt = requiredTimestamp(payload, "ends_at");
    const deadline = requiredTimestamp(payload, "payment_deadline_at");
    if (!startsAt || !endsAt || !deadline) return null;
    return customer(
      "training-enrolment-confirmed-v1",
      channel,
      "Your Catchy Brows training place is confirmed",
      [
        "Hello,",
        "",
        "Your training enrolment with Catchy Brows Beauty Studio is confirmed.",
        `Programme and session: ${details}.`,
        `Training time: ${formatDate(startsAt)} to ${formatDate(endsAt)}.`,
        `Final payment deadline: ${formatDate(deadline)}.`,
        "The studio will provide payment instructions separately. This message is not a payment link or proof of payment.",
        "",
        "Catchy Brows Beauty Studio",
      ].join("\n"),
    );
  }

  if (eventType === "training.enrolment_declined") {
    if (channel === "internal") {
      const customerId = requiredUuid(payload, "customer_id");
      if (!customerId) return null;
      return internal(
        "training-enrolment-declined-owner-v1",
        "Training enrolment request declined",
        [
          "A training enrolment request was declined by the studio.",
          `Enrolment: ${enrolmentId}`,
          `Customer record: ${customerId}`,
          `Requested place: ${details}`,
          "The decision is recorded in Training Management.",
        ].join("\n"),
      );
    }
    if (channel !== "email" && channel !== "whatsapp") return null;
    return customer(
      "training-enrolment-declined-v1",
      channel,
      "An update about your Catchy Brows training request",
      [
        "Hello,",
        "",
        "Unfortunately, the studio is unable to approve the training place you requested.",
        `Request: ${details}.`,
        "Please contact Catchy Brows Beauty Studio to discuss another available session.",
        "",
        "Catchy Brows Beauty Studio",
      ].join("\n"),
    );
  }

  return null;
}

function appointmentLocation(payload: Payload): string | null {
  const location = payload.location_type;
  if (location === "studio") return "Studio";
  if (location === "house_call") return "House call";
  return null;
}

function renderAppointmentEvent(
  eventType: string,
  channel: NotificationChannel,
  payload: Payload,
): RenderedNotification | null {
  if (eventType === "appointment.requested") {
    if (channel !== "internal") return null;
    const appointmentId = requiredUuid(payload, "appointment_id");
    const customerId = requiredUuid(payload, "customer_id");
    const requestedAt = requiredTimestamp(payload, "requested_start_at");
    const location = appointmentLocation(payload);
    if (!appointmentId || !customerId || !requestedAt || !location) return null;
    return internal(
      "appointment-requested-owner-v1",
      "New appointment request needs review",
      [
        "A customer has submitted a new appointment request.",
        `Appointment: ${appointmentId}`,
        `Customer record: ${customerId}`,
        `Requested time: ${formatDate(requestedAt)}`,
        `Location: ${location}`,
        "Review the request and set an agreed appointment duration before confirming it.",
      ].join("\n"),
    );
  }

  if (eventType === "appointment.reschedule_requested") {
    if (channel !== "internal") return null;
    const appointmentId = requiredUuid(payload, "appointment_id");
    const requestId = requiredUuid(payload, "reschedule_request_id");
    const customerId = requiredUuid(payload, "customer_id");
    const currentAt = requiredTimestamp(payload, "current_start_at");
    const proposedAt = requiredTimestamp(payload, "proposed_start_at");
    const proposedEnd = requiredTimestamp(payload, "proposed_end_at");
    if (!appointmentId || !requestId || !customerId || !currentAt || !proposedAt || !proposedEnd) return null;
    return internal(
      "appointment-reschedule-requested-owner-v1",
      "Appointment reschedule request needs review",
      [
        "A customer has requested a different appointment time.",
        `Appointment: ${appointmentId}`,
        `Reschedule request: ${requestId}`,
        `Customer record: ${customerId}`,
        `Current appointment: ${formatDate(currentAt)}`,
        `Proposed time: ${formatDate(proposedAt)} to ${formatDate(proposedEnd)}`,
        "The existing booking remains reserved until the owner approves the request.",
      ].join("\n"),
    );
  }

  if (eventType === "appointment.request_received") {
    if (channel !== "email" && channel !== "whatsapp") return null;
    const appointmentId = requiredUuid(payload, "appointment_id");
    const requestedAt = requiredTimestamp(payload, "requested_start_at");
    const location = appointmentLocation(payload);
    if (!appointmentId || !requestedAt || !location) return null;
    return customer(
      "appointment-request-received-v1",
      channel,
      "We have received your appointment request",
      [
        "Hello,",
        "",
        "Thank you for contacting Catchy Brows Beauty Studio.",
        "We have received your appointment request. Your appointment is not confirmed yet; the studio will review it and contact you.",
        `Requested time: ${formatDate(requestedAt)}.`,
        `Location: ${location}.`,
        "",
        "Catchy Brows Beauty Studio",
      ].join("\n"),
    );
  }

  if (eventType === "appointment.confirmed") {
    if (channel !== "email" && channel !== "whatsapp") return null;
    const appointmentId = requiredUuid(payload, "appointment_id");
    const confirmedAt = requiredTimestamp(payload, "confirmed_start_at");
    const confirmedEnd = requiredTimestamp(payload, "confirmed_end_at");
    const location = appointmentLocation(payload);
    if (!appointmentId || !confirmedAt || !confirmedEnd || !location) return null;
    return customer(
      "appointment-confirmed-v1",
      channel,
      "Your Catchy Brows appointment is confirmed",
      [
        "Hello,",
        "",
        "Your appointment with Catchy Brows Beauty Studio is confirmed.",
        `Date and time: ${formatDate(confirmedAt)} to ${formatDate(confirmedEnd)}.`,
        `Location: ${location}.`,
        "Please contact the studio if you need to discuss your booking.",
        "",
        "Catchy Brows Beauty Studio",
      ].join("\n"),
    );
  }

  if (eventType === "appointment.declined") {
    if (channel !== "email" && channel !== "whatsapp") return null;
    const appointmentId = requiredUuid(payload, "appointment_id");
    const requestedAt = requiredTimestamp(payload, "requested_start_at");
    if (!appointmentId || !requestedAt) return null;
    return customer(
      "appointment-declined-v1",
      channel,
      "An update about your Catchy Brows appointment request",
      [
        "Hello,",
        "",
        "Unfortunately, the studio is unable to accommodate the appointment time you requested.",
        `Requested time: ${formatDate(requestedAt)}.`,
        "Please contact the studio to discuss another suitable time.",
        "",
        "Catchy Brows Beauty Studio",
      ].join("\n"),
    );
  }

  if (eventType === "appointment.reschedule_received") {
    if (channel !== "email" && channel !== "whatsapp") return null;
    const appointmentId = requiredUuid(payload, "appointment_id");
    const requestId = requiredUuid(payload, "reschedule_request_id");
    const proposedAt = requiredTimestamp(payload, "proposed_start_at");
    const proposedEnd = requiredTimestamp(payload, "proposed_end_at");
    if (!appointmentId || !requestId || !proposedAt || !proposedEnd) return null;
    return customer(
      "appointment-reschedule-received-v1",
      channel,
      "We have received your reschedule request",
      [
        "Hello,",
        "",
        "We have received your request to change your appointment time.",
        `Proposed time: ${formatDate(proposedAt)} to ${formatDate(proposedEnd)}.`,
        "This is not yet approved. Your current appointment remains confirmed unless the studio approves the change.",
        "",
        "Catchy Brows Beauty Studio",
      ].join("\n"),
    );
  }

  if (eventType === "appointment.reschedule_approved") {
    if (channel !== "email" && channel !== "whatsapp") return null;
    const appointmentId = requiredUuid(payload, "appointment_id");
    const requestId = requiredUuid(payload, "reschedule_request_id");
    const confirmedAt = requiredTimestamp(payload, "confirmed_start_at");
    const confirmedEnd = requiredTimestamp(payload, "confirmed_end_at");
    if (!appointmentId || !requestId || !confirmedAt || !confirmedEnd) return null;
    return customer(
      "appointment-reschedule-approved-v1",
      channel,
      "Your Catchy Brows appointment has been rescheduled",
      [
        "Hello,",
        "",
        "Your reschedule request has been approved. Your appointment now has the following confirmed time:",
        `${formatDate(confirmedAt)} to ${formatDate(confirmedEnd)}.`,
        "",
        "Catchy Brows Beauty Studio",
      ].join("\n"),
    );
  }

  if (eventType === "appointment.reschedule_declined") {
    if (channel !== "email" && channel !== "whatsapp") return null;
    const appointmentId = requiredUuid(payload, "appointment_id");
    const requestId = requiredUuid(payload, "reschedule_request_id");
    const currentAt = requiredTimestamp(payload, "current_start_at");
    const proposedAt = requiredTimestamp(payload, "proposed_start_at");
    if (!appointmentId || !requestId || !currentAt || !proposedAt) return null;
    return customer(
      "appointment-reschedule-declined-v1",
      channel,
      "An update about your Catchy Brows reschedule request",
      [
        "Hello,",
        "",
        "The studio is unable to approve the proposed appointment time.",
        `Proposed time: ${formatDate(proposedAt)}.`,
        `Your existing appointment remains confirmed for: ${formatDate(currentAt)}.`,
        "Please contact the studio if you would like to discuss another time.",
        "",
        "Catchy Brows Beauty Studio",
      ].join("\n"),
    );
  }

  if (eventType === "appointment.reminder_6h") {
    if (channel !== "email" && channel !== "whatsapp") return null;
    const appointmentId = requiredUuid(payload, "appointment_id");
    const confirmedAt = requiredTimestamp(payload, "confirmed_start_at");
    const confirmedEnd = requiredTimestamp(payload, "confirmed_end_at");
    const location = appointmentLocation(payload);
    if (!appointmentId || !confirmedAt || !confirmedEnd || !location) return null;
    return customer(
      "appointment-reminder-6h-v1",
      channel,
      "A reminder about your Catchy Brows appointment",
      [
        "Hello,",
        "",
        "This is a reminder that your appointment with Catchy Brows Beauty Studio is coming up in approximately six hours.",
        `Appointment time: ${formatDate(confirmedAt)} to ${formatDate(confirmedEnd)}.`,
        `Location: ${location}.`,
        "Please contact the studio if you need to discuss your booking.",
        "",
        "Catchy Brows Beauty Studio",
      ].join("\n"),
    );
  }

  return null;
}

/**
 * Render only event types and channel combinations that have an inspected,
 * versioned template. Unknown or malformed payloads fail closed with null.
 * Template copy stays plain text and is fixed here; the Resend adapter applies a branded, escaped HTML wrapper.
 */
export function renderNotification(
  eventType: string,
  channel: string,
  payloadValue: unknown,
): RenderedNotification | null {
  if (!isRecord(payloadValue)) return null;
  if (channel !== "email" && channel !== "whatsapp" && channel !== "internal") return null;

  if (eventType === "customer.account_welcome") {
    if (channel !== "email") return null;
    const customerId = requiredUuid(payloadValue, "customer_id");
    const fullName = requiredText(payloadValue, "full_name", 160);
    if (!customerId || !fullName) return null;
    return customer(
      "customer-account-welcome-v1",
      "email",
      "Welcome to Catchy Brows Beauty Studio",
      [
        `Hello ${fullName},`,
        "",
        "Your email address has been verified and your CBBS customer account is ready.",
        "Your customer account is linked to your studio customer record. Appointment requests made with this verified email address can now appear in your account.",
        "Appointment requests are not confirmed until the studio has checked availability and approved the booking.",
        "",
        "Sign in to your account:",
        "https://admin.catchybrowsbeautystudio.co.za/account",
        "",
        "Catchy Brows Beauty Studio",
        "Matsulu, Mpumalanga",
      ].join("\\n"),
    );
  }

  if (eventType === "training.payment_obligation_missing" || eventType === "event.payment_obligation_missing") {
    return renderObligationMissing(eventType, channel, payloadValue);
  }
  if (eventType === "training.payment_deadline_verification_required" || eventType === "event.payment_deadline_verification_required") {
    return renderDeadlineVerification(eventType, channel, payloadValue);
  }
  if (eventType === "training.payment_deadline_cancelled" || eventType === "event.payment_deadline_cancelled") {
    return renderDeadlineCancelled(eventType, channel, payloadValue);
  }
  if (eventType === "payment.checkout_late_success_requires_owner_review") {
    return renderLateCheckout(channel, payloadValue);
  }
  if (eventType.startsWith("training.enrolment_")) {
    return renderTrainingEnrolmentEvent(eventType, channel, payloadValue);
  }
  if (eventType.startsWith("appointment.")) {
    return renderAppointmentEvent(eventType, channel, payloadValue);
  }
  return null;
}
