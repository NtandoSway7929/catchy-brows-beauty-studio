# CBBS Phase 2 — Database Foundation

**Status:** Draft implementation on an isolated feature branch. Not applied to any Supabase database.
**Branch:** `feat/phase-2-database-foundation`
**Base:** `main` at `1547dd7bf282d1b346da79dd67e217e4bea27a51`
**Supabase project inspected:** `bvqelwkeoqfzdacaoerp` (CBBS dedicated project, eu-west-1, PostgreSQL 17; organisation plan verified as Free). Backup/PITR entitlement and restore readiness are not verified.

## Scope

The initial forward-only migration establishes the relational foundation for:

- service categories, services, historical price versions and a separately priced Matsulu house-call add-on;
- customer contact records without forcing customer account creation;
- owner-reviewed appointment requests and line-item price snapshots;
- training programmes, sessions, enrolment requests and capacity fields;
- event enquiries, quotations and confirmed event bookings;
- payment obligations, transactions and allocations, with transactional allocation limits and immutable ledger rows;
- calendar blocks and allocations;
- append-only audit events;
- a notification outbox and delivery-attempt history; and
- a seven-day final-payment deadline cancellation worker for confirmed training enrolments and event bookings.

The migration also restricts direct execution of the pre-existing `public.rls_auto_enable()` function to the PostgreSQL event-trigger path, while retaining the existing `ensure_rls` trigger. The migrations now include owner-only appointment confirmation and training enrolment confirmation RPCs, including calendar conflict checks, training seat locking, atomic seat allocation, payment deadline calculation and initial training fee obligations. A further migration adds owner-only decline operations for unconfirmed appointment and training requests, with audit events. The owner-completion RPC now supports appointments, training enrolments and event bookings after their scheduled end time. The migrations do not implement event quote acceptance, payment webhooks, deadline scheduling, notification dispatch, customer account policies, Storage buckets or the Next.js integration.

## Confirmed catalogue seed

The seed values are taken from the CBBS flyer dated 11 December 2024:

| Category | Service | Price |
|---|---|---:|
| Nails | Nails | R120–R220 |
| Nails | Mani & Pedi | R250 |
| Nails | Gel | R80 |
| Nails | Buff & Shine | R80 |
| Nails | Footscrub & Gel | R200 |
| Nails | Kiddies Gel | R50 |
| Semi-permanent eyebrows | Microblading | R800 |
| Semi-permanent eyebrows | Microshading | R1,000 |
| Semi-permanent eyebrows | Combination | R1,300 |
| Professional makeup | Professional make-up | R200–R650 |
| Eyelashes | Individual eyelashes | R100–R350 |
| Travel add-on | House call around Matsulu | R150 |

The three semi-permanent eyebrow services carry the approved 30% deposit setting. The service categories are seeded unpublished. This prevents unreviewed catalogue data from becoming public automatically; owner approval is required before publication. No service duration, operating hours, course fee, training schedule, event package or capacity is invented.

## Security decisions

- RLS is explicitly enabled on every application table.
- Anonymous access is read-only and limited to published categories, active services and currently effective prices/add-ons.
- All other application-table access is owner-only at this stage.
- The owner role is stored in `public.user_roles`; it must be provisioned only after the owner's Auth identity has been verified through a controlled administrative process. The RLS regression suite now explicitly attempts non-owner self-elevation and confirms that the insert is rejected.
- `app_private.is_owner()` is a narrowly scoped SECURITY DEFINER predicate with a fixed search path. It only answers whether the current authenticated user has the owner role. It does not perform privileged business mutations.
- The existing `public.rls_auto_enable()` event-trigger function is retained, but direct execution is revoked from PUBLIC, anon and authenticated. PostgreSQL continues to invoke it through the existing `ensure_rls` event trigger. Verify the trigger after migration.
- No customer self-service policies are enabled. Guest submissions must use validated server-side operations until customer accounts are explicitly enabled.
- Service-role credentials must never be exposed to the browser.

## Payment and deadline semantics

The current architecture decision defines the cutoff precisely:

- due date = scheduled training/event local date minus seven calendar days;
- deadline = 23:59:59 Africa/Johannesburg on that due date;
- cancellation = 00:00:00 Africa/Johannesburg on the following date if a verified balance remains outstanding;
- no grace period;
- payment completed by the deadline remains timely even if its authenticated provider webhook arrives later;
- EFT is timely only when cleared funds are independently verified and recorded by the cutoff;
- late payment does not automatically reinstate a cancelled booking.

The deadline worker is implemented and tested, but it is not scheduled. The training confirmation RPC now calculates and stores the deadline and creates a payment obligation. Event booking creation still needs a separately approved quote-acceptance flow that populates the deadline and obligation.

## Payment allocation integrity (Phase 2b)

The follow-up migration `20261221194500_cbbs_payment_allocation_integrity.sql` adds database-level safeguards:

- An allocation can reference only a successful payment and an obligation in the same currency.
- Cash payments are rejected for training and event obligations; the appointment workflow can still record cash where permitted.
- Parent payment and obligation rows are locked before aggregate checks, serialising competing allocations against the same parent.
- Allocations cannot exceed either the source payment amount or the obligation amount.
- Allocation rows are immutable. Payment amounts/status/currency and obligation amounts/currency cannot be changed in ways that contradict existing allocations.
- Refunds or corrections after allocation are deliberately blocked until a separate reversal ledger and refund workflow are designed. This is a safety restriction, not a complete refund implementation.

The CI test suite exercises over-allocation, failed-payment allocation, allocation mutation/deletion and contradictory parent updates.

## Owner confirmation and training capacity (Phase 2d)

The owner-confirmation migration adds two authenticated owner-only RPCs:

- Appointment confirmation requires a future requested start, configured end time and at least one active service item. It serializes confirmations by Johannesburg business date, checks active calendar blocks and overlapping reservations, then inserts the calendar allocation and confirms the appointment in one transaction.
- Training enrolment confirmation locks the session row, requires a scheduled future session with configured start/end times and a fee, serializes same-day calendar confirmations, checks remaining seat capacity and calendar conflicts, then inserts the seat allocation, confirms the enrolment, stores the seven-day payment deadline and creates the training fee obligation atomically.
- Repeated confirmation of an already-confirmed record is idempotent only when its active allocation still exists; missing allocations require owner review.
- The RPCs do not calculate appointment duration or infer service compatibility because service durations and operating rules have not been approved.

The SQL test suite passed in GitHub Actions run #51 on disposable PostgreSQL 17.12, including appointment confirmation, calendar conflict rejection, training seat allocation and over-capacity rejection. A subsequent hardening update expanded the owner-decline tests to verify non-owner rejection, unchanged records after rejected attempts, persisted owner response/reviewer metadata and idempotent retries; the complete updated suite passed in run #53.

## Owner decline operations (Phase 2e)

A separate migration adds owner-only decline RPCs for appointment and training requests that have not yet been confirmed. They update the request state, record the owner's optional response and reviewer metadata, and append an audit event. Repeated decline calls are idempotent. These operations cannot cancel confirmed bookings; cancellation/refund rules remain separate and require approved business policy.

## Owner completion transitions (Phase 2f)

A new owner-only RPC, `public.cbbs_owner_complete_booking(type, id)`, supports appointment, training-enrolment and event-booking completion. It only accepts confirmed records after their recorded scheduled end time, releases the matching reserved calendar allocation, and writes an audit event. Repeated completion is idempotent. A missing active allocation blocks completion and requires owner review. The RPC does not infer attendance, override payment balances, or implement cancellation/refund behavior.

The PostgreSQL test covers all three entity types, non-owner rejection, state transitions, calendar release, audit records and idempotent retry. The full migration and test suite passed in GitHub Actions run #61 on disposable PostgreSQL 17. [View successful run #61](https://github.com/NtandoSway7929/catchy-brows-beauty-studio/actions/runs/50713896702). The later RLS self-elevation regression and complete suite also passed in run #70. [View successful run #70](https://github.com/NtandoSway7929/catchy-brows-beauty-studio/actions/runs/50714607402).

## Seven-day payment deadline cancellation (Phase 2c)

The follow-up migration `20261221203000_cbbs_payment_deadline_cancellation.sql` adds:

- `app_private.cbbs_final_payment_deadline(date)`, which calculates 23:59:59 Africa/Johannesburg on the date seven calendar days before the scheduled date.
- A trusted worker, `public.process_expired_payment_deadlines(batch_size)`, callable only by `service_role` or the database owner/cron context. It uses row locks and `SKIP LOCKED` to avoid duplicate processing across concurrent workers.
- Training and event bookings with an expired deadline are cancelled only when the full obligation amount was not evidenced as paid by the deadline.
- Provider payments are judged by `provider_completed_at`; EFT and other manually verified payments are judged by `verified_at`. This preserves a payment completed by cutoff even if its webhook is received later.
- Reserved calendar allocations are released in the same transaction as cancellation.
- Customer email and consented WhatsApp messages, plus an owner-facing internal notification, are inserted into the outbox with idempotency keys.
- A confirmed booking with no payment obligation is **not** auto-cancelled; an internal owner alert is queued because the system cannot safely determine its required balance.
- A later payment does not restore a cancelled booking.

The worker queues notifications; it does not send them. No cron schedule is installed by this migration. A scheduler and outbox delivery worker must be configured and tested before the cancellation process is considered operational.

## Important implementation limitations to resolve before production use

1. Training capacity is enforced by an owner-only confirmation RPC that locks the session row, serializes same-day calendar confirmations, checks reserved seat units and writes the seat allocation and payment obligation in one transaction. Event capacity rules remain unresolved and are not implemented.
2. Refunds, reversals and payment corrections need a separately designed ledger/workflow. Allocated payment rows are immutable and cannot yet be refunded or reversed.
3. Event booking creation must verify that the accepted quote belongs to the same customer/enquiry and that its quoted amount/deposit are preserved. This remains unimplemented pending approved event scheduling and capacity rules.
4. Appointment confirmation now requires a configured end time and at least one active service item, serializes same-day confirmations, checks owner calendar blocks and existing reservations, then writes a calendar allocation and confirmation state atomically. Service-duration calculation and any additional service-specific compatibility rules remain unimplemented because durations/operating rules have not been approved.
5. Appointment and training confirmation and decline transitions are now exposed through owner-only RPCs. Reschedule, confirmed-booking cancellation/refund and event quote acceptance still need dedicated owner-only operations; direct status edits must not be exposed in the admin UI. Completion is implemented through the owner-only completion RPC described above.
6. The audit log has a database append-only trigger; controlled archival and retrieval still need to be implemented before production.
7. The deadline cancellation worker is implemented but not scheduled. Notification outbox dispatch still requires lease/claim semantics, retry/backoff and provider delivery evidence. Owner access is read-only in this foundation.
8. Storage policies and appointment reference-image deletion are not part of this migration.
9. The 30% eyebrow deposit is stored as a service-level setting; payment obligation creation must apply it only after the applicable booking terms are approved.
10. Appointment and training confirmation now check active calendar blocks and overlapping allocations inside their database transactions. Event scheduling conflict checks remain unimplemented.
11. The owner bootstrap procedure must be documented and tested before enabling admin access.

## Owner bootstrap and security review

A separate runbook documents the controlled first-owner bootstrap procedure and the source-level security review: [Owner Bootstrap and Database Security Review](OWNER-BOOTSTRAP-AND-SECURITY-REVIEW.md).

A read-only inspection of the connected Supabase project on 21 December 2026 found zero public tables and zero applied migrations, plus a Security Advisor warning that the pre-existing `public.rls_auto_enable()` SECURITY DEFINER function is executable by `anon` and `authenticated`. The foundation migration includes a revoke for those API roles, but it has not been applied. Managed event-trigger compatibility must be verified in an approved disposable Supabase environment before this change is considered resolved.

The first owner must be provisioned manually by an authorized database administrator after independent Auth identity verification and MFA enrolment. No self-service owner-role assignment is provided.

## Migration and release controls

- Do not apply this migration to the connected Supabase project until its intended development/staging role, plan and backup/recovery posture are confirmed.
- Do not apply to production.
- Do not link the production website to this database yet.
- The current migration filename was drafted in the remote branch; before treating it as CLI-managed migration history, generate the canonical timestamped file with the installed Supabase CLI (`supabase migration new cbbs_database_foundation`) and move the SQL body into that generated file.
- Initialise the local Supabase workspace with the installed CLI and inspect `supabase --help` and `supabase db --help` before choosing commands. Supabase CLI v3 targets the local stack by default; hosted database changes require the explicit remote path and confirmation.
- Run the migration against an isolated local Supabase/PostgreSQL 17 test database first.
- Run the accompanying SQL assertions after migration.
- Inspect the schema, grants, RLS policies and Supabase security advisor findings.
- Verify rollback/recovery using a disposable database; production migrations remain forward-only.
- The repository's current local working tree has not been inspected, so preserve any local changes before fetching or switching to this branch.

## Post-draft static corrections

A source-level review identified and corrected two defects before any database execution:

- The audit append-only trigger function now uses valid PostgreSQL dollar-quote delimiters.
- Explicit RLS activation now covers the four protected tables that use dedicated read-only owner policies: `user_roles`, `audit_events`, `notification_outbox` and `notification_attempts`.

A follow-up source check confirmed 24 application-table definitions, matching coverage in the RLS assertion list, and balanced dollar-quote delimiters. The subsequent PostgreSQL 17.12 CI execution and behavior tests are recorded below.

## Verification status

**Previously passed in CI:** GitHub Actions run #23 applied the initial three migrations successfully to a disposable PostgreSQL 17.12 database, ran the foundation assertions, completed the anonymous/non-owner/owner RLS access tests, passed the payment allocation integrity tests, including the rule that training and event obligations cannot be paid in cash, and passed the seven-day deadline cancellation tests for timely provider payments, timely EFT verification, late payments, partial balances, calendar release, notification idempotency and missing-obligation owner alerts. The owner-confirmation and owner-decline migrations and test suites have since been added. The full CI run #61 completed successfully, applying all six migrations and passing the foundation, RLS, payment allocation, deadline cancellation, owner confirmation/training capacity, strengthened owner decline and owner completion suites. A subsequent RLS self-elevation test update initially exposed a test-harness permission gap; the harness was corrected to grant simulated API roles access to `auth.uid()` without exposing `auth.users`. The complete suite then passed in run #70, including the self-elevation rejection test. [View successful GitHub Actions run #70](https://github.com/NtandoSway7929/catchy-brows-beauty-studio/actions/runs/50714607402). [View successful GitHub Actions run #51](https://github.com/NtandoSway7929/catchy-brows-beauty-studio/actions/runs/50713230571). The assertion output confirmed 24 RLS-protected tables, 11 seeded service prices and one seeded add-on price. [View successful GitHub Actions run #23](https://github.com/NtandoSway7929/catchy-brows-beauty-studio/actions/runs/50712095189).

The latest full CI run, [run #82](https://github.com/NtandoSway7929/catchy-brows-beauty-studio/actions/runs/50715323392), completed successfully on disposable PostgreSQL 17. It applied all migrations and passed the foundation assertions, expanded schema/function privilege-boundary tests, RLS/self-elevation tests, payment allocation integrity, deadline cancellation, owner confirmation/training capacity, owner decline and owner completion tests. The privilege-boundary tests verify private-schema access, intended owner predicate/RPC execution, denial of internal helper execution to API roles, no anonymous application-table write access, no API-role object creation in the public schema, no direct API-role access to identity sequences, and service-role-only execution of the deadline worker. The catalog-level regression assertion requiring all `SECURITY DEFINER` functions in `public` and `app_private` to pin `search_path` to `pg_catalog` also passed. All workflow cleanup steps completed successfully.

The CI database uses a minimal compatibility harness for Supabase Auth (`auth.users` and `auth.uid()`). The simulated API roles receive `USAGE` on the `auth` schema and `EXECUTE` on `auth.uid()` only; they receive no direct access to `auth.users`. CI also uses a no-op stand-in for the existing `public.rls_auto_enable()` event-trigger function. Therefore, this verifies PostgreSQL syntax, schema creation, seed data, RLS policy behavior under simulated Supabase roles, function/schema privilege boundaries, payment allocation integrity, and the migration's handling of the event-trigger object. It does **not** verify compatibility with the actual managed Supabase Auth schema, the production event-trigger function's runtime behavior, Supabase-specific extensions/settings, or the connected project's grants and security-advisor results.

The migrations remain un-applied to the connected Supabase project. Before any hosted database change, perform a disposable Supabase-project validation, verify the real `ensure_rls` event trigger still functions after the privilege change, review grants/RLS/security-advisor findings, implement event quote acceptance, finish remaining owner state transitions, and configure/test scheduling and outbox delivery. The cancellation worker itself has passed the disposable PostgreSQL tests but is not yet scheduled. No production website deployment or database migration has occurred.