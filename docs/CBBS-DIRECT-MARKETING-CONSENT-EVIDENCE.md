# CBBS direct-marketing consent evidence and privacy implementation

**Status:** Technical foundation in draft PR #25. Not deployed and not a legal compliance determination.

## What the consent register records

The migration `20261227194500_cbbs_customer_marketing_consent_evidence.sql` adds an append-only `public.customer_consent_events` ledger. Each event stores:

- Customer record and marketing channel: email or WhatsApp.
- Fixed purpose: direct marketing.
- Decision: explicitly granted or withdrawn.
- Source by which the choice was received.
- Privacy notice version for each grant.
- Owner Auth identity that recorded the evidence.
- Database timestamp when the evidence was entered.

Transactional booking/service communications are not represented as direct-marketing consent. A marketing opt-in is rejected unless a valid privacy notice version is supplied. Withdrawals can be recorded without a notice version.

The source is constrained to customer form, customer portal, customer email, customer WhatsApp, customer phone call, in-person, or another documented source. The source identifies the receipt channel; the database also retains the signed-in owner who entered the event. This records what the owner states was received; it does not independently authenticate an email, prove a phone call, or verify an attachment.

## Security and audit controls

- The table has RLS enabled, but no direct API-role table privileges or policies are granted.
- Owner-only SECURITY DEFINER RPCs validate the current owner at execution time and have a pinned `pg_catalog` search path.
- The append-only trigger prevents UPDATE and DELETE.
- Grants and withdrawals are separate rows; previous evidence is not overwritten.
- Every successful entry writes a minimal `customer.marketing_consent_recorded` audit event in the same transaction.
- Audit JSON includes only channel, purpose, decision, notice version and source. It excludes email, phone, Auth user IDs, message text and secrets.
- The read RPC is bounded and returns no actor identifiers or raw audit JSON.

## Important legacy-data distinction

The original `customers` table has marketing-consent timestamps and transactional fields, but those legacy timestamps do not capture notice version or source. The new migration does not infer or backfill verified consent from those timestamps, and it does not modify the old fields. In the new register, a customer with only legacy timestamps therefore has no recorded verified event.

## Current functional boundary

The customer directory allows the owner to inspect the latest recorded marketing decision per channel and append a customer grant or withdrawal, with a mandatory notice version for a grant.

The owner panel captures evidence; the database now also applies dispatch guards. The outbox claim path cancels direct-marketing messages without a current channel-specific grant, active customer or matching destination. The service-role-only pre-send authorization RPC performs the final database check, and the completion RPC refuses to acknowledge a marketing message without that check. Withdrawals cancel queued/retry messages and claimed rows that have not passed pre-send authorization. This does not send messages or run a background delivery worker: any sender must call the authorization RPC immediately before provider handoff. Until that worker integration exists, the repository does not have a complete live marketing-delivery path.

## Remaining privacy and operational gates

1. Approve the actual privacy notice wording and a controlled notice-version registry before any customer-facing opt-in form uses the grant pathway.
2. Define and approve processing purposes and lawful bases for each workflow; do not assume consent is the appropriate basis for every transactional operation.
3. Add customer-facing capture and withdrawal mechanisms and securely retain the evidence that supports each source.
4. Integrate the sender/worker with `cbbs_authorize_notification_send(uuid,uuid)` and require it immediately before invoking an email/WhatsApp provider; the database claim function alone is not a substitute for this preflight.
5. Monitor provider handoff results and define operational handling for the narrow race after the final database checkpoint but before the external provider accepts the request. A withdrawal cancels work not yet authorised for handoff; it cannot recall a provider request already in flight.
6. Define class-specific retention, legal hold, access/export, correction and anonymisation rules before adding deletion or retention jobs.
7. Complete operator/subprocessor and cross-border data-flow assessment, security and incident response, and responsible-party Information Officer governance with the appropriate South African review.

No lawful-basis conclusion or POPIA-compliance claim is made by this code. No hosted Supabase objects, customer data, providers, schedules, credentials or production site were changed.


## Outbox enforcement added

The migration `20261227200000_cbbs_notification_marketing_consent_enforcement.sql` adds `notification_outbox.customer_id`, `purpose` and `handoff_authorized_at`.

- Existing outbox rows are classified as transactional to preserve their previous behavior. New rows default to `unclassified`; they are cancelled at claim time until the producer explicitly sets `transactional` or `direct_marketing`.
- A direct-marketing row must identify its customer and channel-specific recipient snapshot. The customer must be active, the destination must still match the customer's current email/phone, and the latest append-only consent event for that channel/purpose must be `granted`.
- The claim function cancels messages without a valid current grant or with a stale contact destination before returning them to a worker. It applies the same check to failed retries and expired leases.
- A service-role-only `cbbs_authorize_notification_send(uuid,uuid)` is the mandatory final database checkpoint. It rechecks the lease, customer status, recipient destination and latest consent; denied rows are cancelled and their lease invalidated. The claim RPC withholds marketing recipients and message payloads until this checkpoint returns `authorized = true`.
- The completion RPC refuses to acknowledge a direct-marketing item as sent/failed unless it passed the pre-send checkpoint.
- A withdrawal atomically cancels pending, failed/retry and processing messages that have not yet passed the checkpoint.

No email/WhatsApp provider sender or durable background worker exists in this repository yet. The future worker must call the final authorization RPC immediately before the provider request and must stop when it returns `authorized = false`. The unavoidable external handoff race after that checkpoint is explicitly documented; the database cannot recall a provider request already accepted or in flight. CI tests verify the database enforcement contract, not a live provider integration.
