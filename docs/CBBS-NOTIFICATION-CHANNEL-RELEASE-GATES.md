# CBBS notification channel release gates

## Purpose

Email and WhatsApp delivery are independently blocked at the database claim boundary until the studio owner has reviewed the channel's existing queue. This is separate from provider configuration, worker secrets and schedule enablement.

The release gate fails closed: both channels are inserted as `review_required`. A configured provider cannot cause queued rows to be claimed while its database gate is closed.

## Owner workflow

1. Open **Studio notifications → Email and WhatsApp release gates**.
2. Start a review for one channel. Starting a review pauses new claims for that channel.
3. Review the entire pre-existing queue using the paginated safe projection. The projection omits recipient contact details and raw outbox payloads.
4. Record a reasoned decision for every queued item:
   - **Retain** leaves the row pending/failed for a later delivery attempt.
   - **Expire** cancels the row without deleting it. It is allowed only after 24 hours and where no provider handoff has been authorised.
5. Approve the channel with a separate reason. Approval is rejected while any pre-review pending/failed item lacks a decision or any notification is still processing.

Email and WhatsApp are reviewed and approved independently. Approving one does not open the other.

## Database enforcement

- `app_private.notification_channel_release_gates` stores the private per-channel state.
- `app_private.notification_channel_backlog_decisions` stores retain/expire decisions tied to a review start timestamp.
- `cbbs_claim_notification_batch` locks each requested channel gate for the claim transaction and requires the gate to be `ready` when selecting rows to lease. Review start and claim therefore serialize rather than relying on a stale read.
- Final provider preflight takes the same gate lock before locking the outbox row. A claim obtained just before a review cannot pass preflight after the owner closes the gate; it is returned to the queue for an explicit decision.
- Expired processing leases that never authorised provider handoff are safely returned to the failed queue during review refresh and audited. A processing row with an authorised handoff remains blocked until its provider outcome is reconciled.
- Owner-only functions start reviews, return a keyset-paginated safe queue projection, record decisions, and approve the gate.
- Every start, retain, expire and approval action is written to the append-only audit ledger.
- The private gate and decision tables have no browser-role grants; the owner UI uses only audited RPCs.

## Important boundaries

Database approval only permits the dispatcher claim function to claim the channel. It does **not** create a provider account, add API credentials, configure DNS, set Supabase secrets, enable a scheduled worker, deploy an Edge Function, or send a message.

The Brevo email adapter still requires its explicit enable flag and valid API/sender configuration. WhatsApp remains disabled until a separately reviewed provider adapter and consent-compliant configuration exist. Existing transactional and direct-marketing channel consent checks remain in force.

A review is a queue reconciliation step, not consent to send direct marketing. Direct-marketing consent remains recipient- and channel-specific and is rechecked by the dispatcher before provider handoff.

## Verification

The PostgreSQL 17 regression test `phase2_notification_channel_release_gate_tests.sql` checks fail-closed claims, non-owner denial, safe pagination, contact/payload privacy, audited retain/expire decisions, the 24-hour expiry boundary, in-flight lease blocking, independent channel approval and claim isolation.

CI uses disposable PostgreSQL. It does not apply this migration to the managed CBBS Supabase project.
