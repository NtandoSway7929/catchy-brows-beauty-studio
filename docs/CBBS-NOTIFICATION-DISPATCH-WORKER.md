# CBBS notification dispatch worker

**Status:** Dispatch orchestration and automated tests are in draft PR #25. The endpoint is not deployed and message delivery is deliberately disabled.

## Processing contract

The worker is designed to use the existing service-role-only database RPCs in this order:

1. Claim a bounded batch through `cbbs_claim_notification_batch(integer,integer)`.
2. Call `cbbs_authorize_notification_send(uuid,uuid)` for each lease.
3. Stop when the authorisation RPC does not return `authorized = true`.
4. Render the authorised event with the versioned template catalogue; stop and defer any unknown or malformed message.
5. Pass only the rendered subject/plain-text content and authorised destination to the configured transport adapter.
6. Acknowledge the provider result through `cbbs_complete_notification_attempt(...)`.

This order is important. The claim RPC deliberately withholds direct-marketing recipient details and message payloads. The final authorisation RPC checks the current lease and, for marketing, current customer status, channel-specific consent and the stored destination. A strict versioned renderer then converts known event payloads to fixed plain-text copy; the transport receives that rendered content, not the raw database payload. The worker does not hand a message to a provider unless both checks succeed.

The current batch limit is 10 with a 120-second lease. Before claiming a batch, the authenticated worker calls `cbbs_enqueue_due_appointment_reminders()` and records the inserted count as `remindersQueued`. If this RPC fails or returns an invalid count, dispatch stops before any outbox lease is claimed. The reminder RPC is called only after the provider readiness check passes, so a disabled worker cannot build a backlog of undeliverable reminders. Provider failures use bounded exponential retry delays beginning at 60 seconds and capped at six hours. The notification UUID is passed as the provider idempotency key. This is an at-least-once queue: a provider may accept a message while the database acknowledgement fails, so the future provider adapter must use idempotency where supported and operators must monitor unacknowledged handoffs.

## Security boundary

- The endpoint accepts POST only, has no browser CORS interface, and requires a dedicated bearer secret named `CBBS_NOTIFICATION_WORKER_SECRET`, with at least 32 characters.
- The secret must be stored only as a Supabase Edge Function secret and by the trusted scheduler/invoker. It must never be placed in browser code or the public repository.
- Supabase JWT gateway verification is disabled for this function because it uses its own bearer-secret check in the handler. Do not remove that check.
- Database calls use the function's server-side Supabase admin client. The service-role key is never returned to a caller or included in logs.
- The response contains counters only. It excludes recipient details, message bodies, secrets and raw provider errors.
- Direct-marketing recipient and payload fields are taken only from the final authorisation RPC, never from the claim response.

## Appointment lifecycle notifications

The migration `20261228110000_cbbs_appointment_notification_producers.sql` queues transactional appointment events from database state transitions:

- New appointment request: internal owner alert and customer acknowledgement.
- Owner confirmation or decline: customer notification.
- Customer reschedule request: internal owner alert and customer acknowledgement.
- Owner approval or decline of a reschedule: customer notification.
- Six-hour appointment reminder: customer notification, queued by a service-role-only enqueue function.

Customer email is queued only when the customer is active and email transactional notifications are enabled. WhatsApp is queued only when the customer is active, has a usable phone number and the existing explicit WhatsApp transactional-consent timestamp is present. A phone number alone is not treated as WhatsApp permission. These workflows are transactional and do not use direct-marketing consent.

The reminder enqueue function is intended to run every five minutes. It queues appointments whose start is within a window from five minutes before to five minutes after the six-hour point. A key tied to the appointment and scheduled start prevents duplicate reminders. If an appointment is rescheduled or leaves the confirmed state, queued or claimed reminders for the old time are cancelled and their leases invalidated. An external request already in flight cannot be recalled.

No scheduler has been created or enabled. The SQL function is ready for a future scheduler, but six-hour reminders will not be queued automatically until that scheduler is configured.

## Training enrolment lifecycle notifications

The migration `20261228200000_cbbs_training_enrolment_notifications.sql` queues transactional events from training enrolment state transitions:

- A new request creates an internal owner alert and a customer acknowledgement.
- Owner confirmation creates an owner alert and a customer confirmation that states the session details and seven-day final payment deadline.
- Owner decline creates an owner alert and a fixed customer update.

The renderer contains versioned plain-text templates for the customer request receipt, confirmation and decline, as well as internal owner request/confirmation/decline alerts. It selects only approved fields such as programme, session, date, seat count and (for confirmations) the payment deadline. Student notes and private owner responses are never included in customer copy. Confirmation copy says payment instructions will be issued separately; it does not imply payment has been made and does not include a payment link.

Email queueing follows the customer's transactional email setting. WhatsApp queueing requires the existing explicit transactional WhatsApp consent timestamp; a phone number alone is not permission. The database producer is idempotent, and the worker performs final pre-send authorisation before rendering and handoff. Event enquiry responses remain unsupported until their producer and copy are separately reviewed.

## Scheduled invocation

The repository includes `.github/workflows/cbbs-notification-dispatch.yml`, which is designed to invoke the Edge Function every five minutes on the default branch and can also be run manually after it is available on that branch. The schedule makes no network request unless all three repository settings are present:

- Repository variable `CBBS_NOTIFICATION_DISPATCH_ENABLED` is exactly `true`.
- Repository secret `CBBS_NOTIFICATION_WORKER_URL` points to the HTTPS Supabase function URL ending in `/functions/v1/cbbs-notification-dispatch`.
- Repository secret `CBBS_NOTIFICATION_WORKER_SECRET` contains the same random value configured as the Supabase Edge Function secret `CBBS_NOTIFICATION_WORKER_SECRET`; it must contain at least 32 characters.

The workflow skips without making a request while the enable variable is absent or false. Do not enable it until a tested provider adapter is deployed and the Edge Function is ready. The function currently supplies a disabled transport, so it returns `503 delivery_provider_not_configured` before generating reminders or claiming messages.

GitHub scheduled workflows run only from the default branch, can be delayed or dropped during periods of high load, and are automatically disabled in public repositories after 60 days without repository activity. The schedule is therefore an economical five-minute trigger, not a hard real-time guarantee. Check the Actions run history after enabling it.

## Why delivery remains disabled

No email or WhatsApp provider has been selected, configured or tested for CBBS. The production entry point therefore supplies a disabled transport adapter. The handler returns `503 delivery_provider_not_configured` before it calls the claim RPC. This means it does not lease messages, increment attempt counters, create retries or invoke a provider.

A later provider integration must implement and test a real adapter for every channel it will claim, provider idempotency, bounded request timeouts that fit inside the 120-second lease, error classification, secret storage and delivery receipt handling. Provider references are restricted to a short identifier character set, and only a small allowlist of normalised error codes is persisted; raw provider error text is not stored. Do not set a readiness flag without shipping that adapter. Customer-facing marketing consent capture, approved privacy notice wording and operational scheduling are separate gates; this worker does not resolve them. Generic marketing campaigns intentionally have no message template and are not delivered merely because consent exists.

## Operational boundary

No repository enable variable or worker secret, provider account, provider credentials, live function, production database object or customer notification was created or changed by this implementation. The scheduled workflow is dormant until the enable variable and both repository secrets are configured. The appointment lifecycle migration and tests are part of draft PR #25 only. There is no claim that CBBS can currently send email or WhatsApp messages, and no POPIA-compliance determination is made.
