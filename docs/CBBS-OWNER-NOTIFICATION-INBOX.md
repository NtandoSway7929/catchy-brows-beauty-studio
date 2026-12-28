# CBBS owner notification inbox

**Status:** Added to draft PR #25. The inbox is not deployed and has not been tested against the managed Supabase project.

## Owner experience

The static owner workspace includes `/studio/notifications`. It reuses the existing owner session key and verifies the authenticated user's `owner` role before loading the inbox. It supports the latest 50 internal notifications, an unread-only filter, individual read acknowledgements, mark-all-as-read, refresh and sign-out.

Appointment and reschedule alerts link to their existing owner queues. Payment-related alerts appear as fixed summaries; they do not imply that payment review or reconciliation actions are available in the dashboard.

## Data boundary

The owner inbox reads from `cbbs_owner_notification_inbox(integer,boolean)` and acknowledges through the two owner-only read RPCs. Its projection returns only notification ID, event type, fixed title and summary, severity, created/read timestamps and queue status. It never returns recipient name, email, phone or raw payload.

Direct table access to `public.notification_outbox` is revoked for `anon` and `authenticated`, and the existing owner SELECT policy is removed. Server-side trigger functions and the service-role worker remain responsible for creating and processing outbox rows.

The read timestamp is an owner acknowledgement only. It is not a delivery receipt and does not alter the notification's queue status, booking state, payment status, or retry history.

## Notification coverage

The inbox currently recognises appointment request and reschedule request alerts, training/event missing-payment-obligation alerts, payment-deadline cancellation notices, payment-verification holds and late-checkout owner review alerts. Other internal outbox event types appear under a generic operational summary rather than exposing arbitrary producer payload text.

## Verification and release boundary

The disposable PostgreSQL 17 CI test verifies owner-only access, API-role table privilege revocation, fixed summary projections, customer-channel exclusion, single and bulk read acknowledgement, unread filtering and invalid limits. It does not establish compatibility with the connected managed Supabase project.

No migration was applied to the connected Supabase project. No website deployment, new owner account, notification provider or scheduler configuration was created.
