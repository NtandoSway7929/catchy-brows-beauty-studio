# CBBS notification dispatch

The dispatcher is a provider-neutral orchestration layer. Provider delivery remains disabled until a tested adapter and credentials are configured. Internal owner notifications remain in-app only and are never claimable by this external delivery worker.

## Message content

`templates.ts` contains versioned, plain-text templates for event payloads whose producers have been inspected:

- Training enrolment request receipts, confirmations and declines (customer email/WhatsApp), plus request/confirmation/decline alerts (internal owner).
- Training and event payment-deadline cancellations (customer email/WhatsApp and internal owner detail).
- Training and event missing-payment-obligation alerts (internal owner only).
- Training and event payment-verification holds (internal owner only).
- Late successful checkout review alerts (internal owner only).

The dispatcher runs the strict renderer after the database pre-send authorisation and passes only the rendered subject/text to a transport adapter; it does not pass the raw database payload. Unknown event types, missing required fields, unsupported channels and malformed values return no template and are not sent. Internal owner-inbox rows are excluded from claims and cannot be authorised for external delivery. These items are deferred as failed under the worker's bounded exponential retry policy rather than exposing unreviewed copy. Appointment request receipts, owner request alerts, customer confirmation and decline, customer reschedule receipt/approval/decline, owner reschedule alerts and six-hour reminders have inspected, versioned templates. Training enrolment request receipts, confirmations and declines are also supported by fixed, versioned templates. Event enquiry responses remain unsupported and are not inferred from payment payloads.

The templates use fixed copy and selectively render approved database fields. Arbitrary `reason` and `action_required` payload strings are not copied into customer-facing messages. All output is plain text, with date/time values formatted for `Africa/Johannesburg`.

The email subject and plain-text body are returned separately. A future provider adapter must map these fields to its API without adding extra content or logging personal details. Direct-marketing event names such as `marketing.campaign` intentionally have no template yet; consent authorisation by itself does not approve arbitrary marketing copy.

## Appointment lifecycle

The database migration queues appointment request acknowledgements, owner request alerts, confirmations, declines, reschedule requests and decisions, plus six-hour reminders. Email follows the customer's transactional email preference. WhatsApp requires an explicit existing transactional WhatsApp consent timestamp. A phone number alone never enables WhatsApp delivery.

A service-role-only `cbbs_enqueue_due_appointment_reminders()` function queues appointments in the six-hour window. The dispatcher calls it immediately before claiming a batch, but only after a real provider adapter is ready. This prevents reminder rows accumulating while delivery is disabled. The intended invocation cadence is every five minutes. The idempotency key is tied to the appointment and the confirmed start time. Rescheduling or leaving the confirmed state cancels outstanding reminders for the old slot.

## Tests

Run:

```sh
deno test supabase/functions/cbbs-notification-dispatch/templates_test.ts
deno test supabase/functions/cbbs-notification-dispatch/index_test.ts
psql -v ON_ERROR_STOP=1 -f supabase/tests/database/phase2_appointment_notification_producers_tests.sql
psql -v ON_ERROR_STOP=1 -f supabase/tests/database/phase2_training_notification_producers_tests.sql
```

The tests cover all implemented event types, the intended delivery channels, invalid payloads, fixed-copy protections, South African local time formatting, appointment state transitions, channel preferences, reminder deduplication and reminder invalidation after a time change.

## Resend email transport

Resend is the selected primary transactional email provider. The adapter sends only the existing reviewed plain-text subject and body through the Resend Email API. It requires `CBBS_EMAIL_DISPATCH_ENABLED=true`, a Resend Sending access API key, a valid sender name, and a sender address under `catchybrowsbeautystudio.co.za`. The adapter uses the immutable outbox UUID as the Resend `Idempotency-Key` and as the `cbbs_notification_id` tag.

The webhook lives in `supabase/functions/cbbs-resend-webhook`. It verifies the raw request body using the Resend Svix signature headers, rejects timestamps outside a five-minute replay window, and passes only the outbox UUID, hash of the Svix event ID, Resend email ID, normalized event type and event timestamp to the service-role-only database RPC. It never stores the webhook's recipient addresses, subject or raw payload.

Configure `CBBS_RESEND_API_KEY`, `CBBS_RESEND_SENDER_EMAIL`, `CBBS_RESEND_SENDER_NAME` and `CBBS_RESEND_WEBHOOK_SECRET` as Supabase Edge Function secrets only. The Resend API key should be a Sending access key restricted to the CBBS domain. Do not set secrets or enable dispatch as part of a code deployment. Email release still requires the separate owner-approved database channel gate, completed POPIA cross-border assessment, and explicit operational approval. HostAfrica HMail Plus remains responsible for the CBBS human inbox and incoming MX routing.
