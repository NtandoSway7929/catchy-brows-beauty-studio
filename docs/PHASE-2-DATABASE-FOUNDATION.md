# CBBS Phase 2 — Backend foundation and operational workflows

**Status:** Backend source and first-party authenticated frontend migration are consolidated in [PR #25](https://github.com/NtandoSway7929/catchy-brows-beauty-studio/pull/25). Database, website and session-broker CI passed on 28 December 2026. The Worker route/domain and managed Supabase remain unconfigured, so this is **not** a production deployment or a declaration that all commercial operations are complete.

**Repository:** `NtandoSway7929/catchy-brows-beauty-studio`  
**Working branch:** `reconcile/phase-2-on-current-main-20261223`  
**Verified migration head:** `d07251d0bc1099b77efb3b2542ac258d9cffaa48`  
**Supabase project:** `bvqelwkeoqfzdacaoerp`, region `eu-west-1`, PostgreSQL 17.

## 1. What Phase 2 now implements

### Database and access-control foundation

- Forward-only migrations establish the CBBS application schema, constraints, indexes, append-only audit history, private helper schema, row-level security (RLS), and explicit table/function grants.
- Public access is restricted to the intended published service catalogue and narrow verified intake operations. Customer and operational records are not exposed through general anonymous table access.
- Owner-only mutations are performed through audited, fixed-purpose database functions. The owner role cannot be self-assigned through the Data API.
- The central owner predicate requires the provisioned owner role and a JWT assurance level of AAL2. Missing assurance is treated as insufficient.
- The migration suite includes checks for SECURITY DEFINER search paths, private-schema boundaries, direct-DML restrictions, internal helper execution, and service-role-only worker permissions.

### Appointments and customers

- Public appointment requests validate contact data, minimum notice, house-call address and the published database catalogue. Price and service snapshots are read from the database, not trusted from browser input.
- Public intake is protected by exact-origin checks, Cloudflare Turnstile verification, bounded request validation and pseudonymous rate limiting in the Edge Function.
- Guest requests create separate customer records; unverified matching contact details do not merge into existing profiles.
- Customer registration/sign-in and verified-email account linking are implemented in the source. Customer appointment reads are scoped to the linked customer identity.
- Owners can review, confirm or decline requests, set an explicit agreed appointment window, inspect reschedule requests, and approve a reschedule only after the destination slot is checked again.
- Calendar reservations and calendar blocks are checked and serialized inside database transactions. Johannesburg-local date boundaries and cross-midnight locking are covered by concurrency tests.
- Service duration is not inferred. Appointment confirmation requires an explicit end time.

### Training

- Owner workspaces support programme and session management, enrolment review, capacity control, confirmation/decline, completion and safe session closure.
- Confirmation locks the session, checks reserved seats and calendar conflicts, and creates the required seat allocation and payment obligation atomically.
- The final-payment deadline is seven calendar days before the session date, using the agreed `Africa/Johannesburg` boundary and no grace period.

### Events

- Public event enquiry intake and owner triage are implemented with origin, Turnstile, rate-limit and request-validation controls.
- Owners can create itemised quotations with an expiry and explicit deposit terms. Customers can accept or decline through a protected quote flow.
- Acceptance does not itself create a booking. The owner must enter the actual event times and confirm; the database rechecks calendar conflicts and creates the event booking, reservation and payment obligation together.
- Event capacity/seat-allocation rules have not been defined or implemented.

### Payments and financial integrity

- The database models payment obligations, provider event evidence, checkout attempts, transactions and payment allocations.
- Allocation checks prevent over-allocation and mismatched currency/status, and serialize competing writes. Allocated ledger evidence is immutable.
- Checkout verification holds and owner-controlled allocation/reconciliation operations are covered by regression tests.
- The seven-day deadline worker handles outstanding training and event obligations, releases calendar allocations transactionally and queues idempotent notifications. It does not cancel records with no obligation when the balance cannot be determined.
- This is payment-domain infrastructure, **not a completed payment-gateway integration**. PayFast/Yoco adapters, live webhooks and credentials, a complete manual EFT verification operation, refunds, reversals and a correction ledger remain outside the completed scope. Allocated payments cannot currently be refunded or reversed.
- Confirmed-appointment cancellation and refund rules remain unimplemented pending the studio's approved business policy. The seven-day automatic cancellation rule applies to the defined training/event obligations only.

### Owner operations and notifications

- Owner workspaces cover the operational dashboard, confirmed appointment agenda, weekly calendar, calendar-block management, customer account linking, customer directory/history, events, training and the internal notification inbox.
- Daily and weekly aggregate owner summaries are generated for 20:00 `Africa/Johannesburg`; the schedule remains disabled until deployment and secret provisioning.
- Notification producers and an outbox support appointment, reschedule, training, event and payment-related operational events. Leases, idempotency, consent checks, safe projections and delivery reconciliation are tested.
- Email has a source-level Brevo adapter and delivery webhook/reconciliation path. Email and WhatsApp release gates start closed and require owner review of the existing backlog before a channel can be released.
- Brevo is not configured or enabled. WhatsApp Cloud API is not implemented. No external message is being sent by this source branch.

### Owner authentication and session security

- Database owner operations enforce AAL2, and the Studio routes share an owner/MFA gate.
- The source-only Cloudflare Worker implements password sign-in, opaque HttpOnly cookie sessions, encrypted server-side Supabase token storage, TOTP enrolment/challenge/verification, sign-out, owner self-status and authentication rate limiting.
- Rate-limit identifiers are pseudonymous HMACs, buckets use SQLite-backed Durable Objects, and authentication/MFA operations fail closed when the limiter is unavailable.
- The Studio security page and gate, all authenticated owner workspaces in this scope, and the customer account page now call the first-party broker contract. Fixed owner/customer RPC allowlists prevent arbitrary upstream calls; the Worker checks AAL2 before each owner RPC.
- Legacy owner/customer browser token keys are cleared and the browser-session compatibility helpers no longer read or persist Supabase tokens. The browser sends no bearer tokens or Supabase API key on authenticated application requests.
- The Worker and frontend are still **source-only**: there is no connected CBBS first-party hostname, deployed Worker or `/api/*` route. The public appointment/event/quote Edge Function paths remain separate, verified public-intake endpoints.

## 2. Automated verification

The current source head before this documentation-only close-out passed all three latest pull-request workflows:

| Workflow | Result | Run |
|---|---|---|
| PostgreSQL 17 database migrations, Edge Function checks/tests and regression suite | Passed | [52377490901](https://github.com/NtandoSway7929/catchy-brows-beauty-studio/actions/runs/52377490901) |
| Cloudflare Worker build, TypeScript and synthetic tests | Passed | [52377490783](https://github.com/NtandoSway7929/catchy-brows-beauty-studio/actions/runs/52377490783) |
| Website lint and GitHub Pages static export | Passed | [52377490815](https://github.com/NtandoSway7929/catchy-brows-beauty-studio/actions/runs/52377490815) |

The database workflow applied the full migration set to disposable PostgreSQL 17 and passed the included function/privilege, RLS, owner, customer, appointment, calendar, training, event, payment-allocation, notification, consent, MFA and concurrency regression steps. It also type-checked and tested the source Edge Functions.

The Worker workflow builds and tests against the local Workers runtime with Supabase requests mocked. The website workflow verifies lint and a static export.

**These checks prove the tested source behavior in the stated test environments. They do not prove compatibility with the managed Supabase platform, EU data residency in production, browser-to-Worker end-to-end behavior, or a production deployment.**

## 3. Explicitly outstanding before production

1. **Review and merge PR #25** only after independent source review. It remains a draft; no merge is implied by this document.
2. **Managed Supabase compatibility:** validate the migration sequence against the actual managed Supabase Auth schema, event-trigger behavior, grants, extensions and platform settings. The current project has no application migrations/tables/functions installed.
3. **Existing Security Advisor finding:** the managed project currently reports that `anon` and `authenticated` can execute the existing `public.rls_auto_enable()` SECURITY DEFINER function. The first foundation migration revokes those API-role grants while preserving the event-trigger path. Apply only after a recoverable pre-release backup and verify the actual trigger and Security Advisor result afterward.
4. **First-owner bootstrap:** independently verify the intended Auth identity, complete TOTP, then use the controlled administrator-only owner provisioning procedure. No owner identity is currently provisioned.
5. **Production authentication cutover:** the authenticated Studio/customer frontend source now uses the allowlisted broker routes and browser token persistence is retired. Confirm CBBS domain ownership and DNS, deploy the Worker behind the same first-party HTTPS host, configure the route/secrets, and complete end-to-end cookie/MFA/API tests. The current GitHub Pages host is not connected to the Worker.
6. **Privacy/security acceptance:** complete the POPIA section 72 assessment for Supabase/Cloudflare EU processing, provider agreements/subprocessors, retention, data-subject handling, breach response, and GitHub Pages sensitive-transaction review. The Worker source configuration intentionally has no production hostname, Supabase values or encryption secret.
7. **Operational functions:** after their migrations and secrets are ready, deploy the six Supabase Edge Functions declared in `supabase/config.toml`: appointment intake, event enquiry intake, event quote handling, notification dispatch, owner-summary scheduling and Brevo delivery webhook. Their provider and bearer secrets must remain server-side.
8. **Payment and cancellation completion:** decide the payment provider and configure its approved adapter/webhook; finish EFT verification, refund/reversal/correction handling and confirmed-appointment cancellation rules before offering those operations.
9. **Notifications:** approve a provider, complete sender-domain authentication and consent testing for email; implement and approve a WhatsApp template adapter before enabling WhatsApp. Review existing outbox items through the owner release-gate workflow first.
10. **Scheduling and recovery:** deploy and verify the deadline worker schedule, owner-summary schedule and notification retry/dispatch controls. Confirm backups, restore testing, monitoring, alerts, key rotation and incident ownership.
11. **End-to-end acceptance:** test customer registration/verification, customer data isolation, public appointment/event intake, owner MFA, owner approval, calendar concurrency, training/event payment deadlines, notification channel gates and failure recovery against the actual managed services.

## 4. Current production boundary

The latest read-only managed-project inspection (28 December 2026) found the CBBS Supabase project healthy but with no application tables/views, no tracked migrations and no deployed Edge Functions. Two Security Advisor warnings relate to the existing `public.rls_auto_enable()` function.

No application migration, owner account, MFA factor, storage bucket, Edge Function, schedule, provider secret, Cloudflare Worker, custom-domain route, DNS record, merge or production website deployment was created by the Phase 2 source work.

**Phase 2 source implementation is consolidated and its automated checks are green. Production release is still blocked by the integration, policy, provisioning and end-to-end gates above.**