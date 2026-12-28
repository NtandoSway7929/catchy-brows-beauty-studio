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

/**
 * Render only event types and channel combinations that have an inspected,
 * versioned template. Unknown or malformed payloads fail closed with null.
 * All customer-facing output is plain text; arbitrary payload copy is ignored.
 */
export function renderNotification(
  eventType: string,
  channel: string,
  payloadValue: unknown,
): RenderedNotification | null {
  if (!isRecord(payloadValue)) return null;
  if (channel !== "email" && channel !== "whatsapp" && channel !== "internal") return null;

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
  return null;
}
