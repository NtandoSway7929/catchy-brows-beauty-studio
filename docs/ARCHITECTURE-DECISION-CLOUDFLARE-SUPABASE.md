# CBBS — Cloudflare Workers + Supabase Architecture Decision

**Status:** Client-approved architecture direction; implementation and deployment gates remain open  
**Decision date:** 2026-12-20  
**Supersedes:** AWS Cape Town / ECS Fargate / RDS / S3 / Cognito architecture  
**Application:** Catchy Brows Beauty Studio (CBBS), isolated client project

## 1. Decision

Use **Cloudflare Workers + Supabase** for the CBBS website and business-management platform.

- **Application runtime:** Next.js App Router + TypeScript on Cloudflare Workers using a compatible adapter. Select and pin the adapter only after a feature-complete synthetic-data proof-of-concept. Cloudflare currently documents OpenNext for existing Next.js applications and vinext for new applications; vinext is beta and must not be adopted without compatibility testing.
- **Database:** Supabase-managed PostgreSQL in the selected project region.
- **Authentication:** Supabase Auth. Owner account must use mandatory authenticator-app TOTP; enforce AAL2 for privileged owner/admin actions. Prove account recovery, lost-device handling, session revocation and lockout recovery before launch.
- **Private files:** Supabase Storage for customer reference images and personal/customer files. Apply private buckets, object-level access policies, short-lived signed URLs and verified deletion.
- **Static/non-personal assets:** Cloudflare R2 may be used only after assessing the asset category, location and access requirements. Do not put personal/customer files in R2 by default; location hints are not a guarantee of South African storage.
- **Edge delivery/security:** Cloudflare DNS, TLS, caching and suitable WAF/rate-limiting controls, configured without exposing privileged database credentials or weakening application authorisation.
- **Payments:** PayFast and Yoco, both retained as separate provider adapters behind a common CBBS payment interface. The CBBS payment ledger remains authoritative. Never treat a browser return URL as proof of payment.
- **Scheduled work:** Durable database-backed outbox/job records plus Cloudflare Cron Triggers or another justified dispatch mechanism. Cron is a wake-up mechanism, not the source of truth. Use database locks, idempotency, retry state and recovery scans.

This is the current architecture direction. The AWS documents remain historical records and must not be treated as active implementation instructions.

## 2. Supabase project isolation and account verification

The CBBS Supabase project must be dedicated to CBBS. Do not reuse Swayphics Web, Swayphics InnerMe Test, Swayphics Payments Test, Swayphics Phase 4 Staging, their Auth users, databases, buckets, secrets or service-role keys.

**Verified 2026-12-20 through the dedicated CBBS Supabase management connection:**
- Project: `Catchy Brows Beauty Studio Web`.
- Project reference: `bvqelwkeoqfzdacaoerp`.
- Organisation: `Catchy Brows Beauty Studio` (`japanlsghmmgouomknai`).
- Region: `eu-west-1` (Ireland).
- Status: `ACTIVE_HEALTHY`.
- Database engine: PostgreSQL 17.

This verifies the project identity and that the management connection can list and read its project metadata. It does **not** by itself verify the Supabase GitHub integration, deployment linkage, application environment variables, plan tier, backup configuration or absence of customer data. The client describes the account as free; the exact plan and feature entitlements remain to be checked in the project dashboard or a supported account API.

Before linking/deploying:
1. Confirm the Supabase GitHub integration is linked to this exact repository and intended branch; do not infer this from management-account visibility.
2. Confirm no production customer data is present.
3. Verify current plan, pausing behaviour, backups and PITR entitlements.
4. Never paste service-role keys, database passwords or access tokens into chat or commit them to Git.

Do not create another project merely to resolve an account-visibility mismatch.

### Initial project inspection — 2026-12-20

Read-only inspection of the verified project found:

- No user-created tables in the `public` schema and no non-platform application tables in the database.
- No recorded project migrations.
- Zero Supabase Auth users and zero Storage buckets.
- The security advisor reports that `public.rls_auto_enable()` is a `SECURITY DEFINER` function executable by `anon` and `authenticated`. Its definition is an event-trigger function, but no event trigger is currently registered for it. Treat this as a pre-existing security finding: do not rely on it as an RLS control, and review/restrict or remove it through an approved migration before application use. No change was made during inspection.
- No application scaffold was found at the inspected Git branch: `package.json`, Next.js configuration, Wrangler configuration, `supabase/config.toml`, and the expected App Router entrypoints were absent. The repository therefore remains a documentation foundation, not a verified deployable application.

These findings describe the inspection time and may change. They do not establish the project's subscription plan or backup/PITR entitlements.

## 3. Free-tier boundary and production cost

The connected project is described by the client as a new free account. Treat the free tier as development/prototype only until its current limits, pausing behaviour, storage, egress, compute and backup features are verified in the actual project.

A free tier is not an acceptable production guarantee for this booking, payment and customer-data system if it can pause for inactivity or lacks required automated backups/PITR and recovery assurances. Before production, price the required Supabase plan and Cloudflare usage using current vendor pricing. No paid upgrade or spending cap is approved by this decision.

Cloudflare Workers Free may be useful for early synthetic testing but must be checked against invocation CPU, request, runtime and scheduled-work limits. Workers Paid is a potential production option; no subscription is authorised here.

Record separate operating costs for:
- Cloudflare Workers plan and usage;
- Supabase plan, compute, storage, egress, backups and optional PITR;
- domain and professional email;
- transactional email and WhatsApp Business Platform;
- PayFast/Yoco transaction fees;
- monitoring/error tracking and any additional providers;
- maintenance and support (separate from infrastructure cost recovery).

## 4. POPIA and data residency

Supabase's published region list does not currently include a South African region. The selected Supabase region must be confirmed in the project before any personal information is loaded. Hosting the primary database outside South Africa introduces cross-border processing that requires a documented POPIA section 72 assessment.

Before production data:
- map all data flows and provider/subprocessor locations;
- determine responsible-party/operator roles and execute appropriate operator agreements;
- assess section 72 transfer conditions and onward transfers;
- review support access, incident notification, retention, deletion and backup handling;
- update privacy notices and customer-facing disclosures as required;
- assess PayFast, Yoco, transactional email, WhatsApp, analytics, monitoring and developer access separately.

POPIA does not impose a blanket South African hosting mandate. A foreign region is not automatically unlawful, but the applicable section 72 condition and safeguards must be documented. Do not describe the architecture as POPIA-compliant merely because a provider has security certifications.

## 5. Authentication and database security

- Use Supabase Auth with mandatory owner TOTP; enforce AAL2 on admin mutations and other sensitive actions.
- Do not rely on email-only recovery. Supabase application-user MFA recovery-code support is limited; document and test a controlled recovery path, including a separately enrolled backup factor, identity verification, owner notification, audit record and session revocation.
- Keep service-role/secret keys exclusively server-side. Never prefix privileged secrets with `NEXT_PUBLIC_`.
- Enable RLS on every exposed table. Policies must encode both role and row ownership/authorisation; `TO authenticated` alone is not authorisation.
- Never use user-editable metadata as an authorisation claim.
- Review views for RLS bypass; use security-invoker views where appropriate.
- Keep privileged functions out of exposed schemas where possible; review any SECURITY DEFINER function explicitly.
- Apply restrictive Storage policies and test anonymous, customer and owner access.
- Validate all input server-side; rate-limit authentication, booking and webhook endpoints; protect sessions and CSRF-sensitive operations.
- Maintain immutable/append-only audit semantics for security- and business-critical events, with restricted access and retention controls.
- Redact personal information, authentication tokens and payment data from logs.

## 6. Booking, payments and scheduled workflows

All previously approved CBBS business rules remain unchanged.

### Seven-day training/event payment cutoff
- Due date = scheduled local date minus seven calendar days in `Africa/Johannesburg`.
- Payment deadline = 23:59:59 SAST on that due date.
- At 00:00:00 SAST on the next calendar date, cancel immediately if the verified balance remains outstanding; no grace period.
- Lock and reconcile payment state before cancellation.
- Release reserved capacity/calendar allocations atomically with the cancellation state transition.
- A verified provider payment completed by the deadline remains timely even if its authenticated webhook arrives later; use the provider's authoritative completion timestamp.
- EFT counts only when cleared funds are independently verified and recorded by the cutoff.
- Late payments do not silently reinstate cancelled enrolments/events.
- Use unique idempotency keys and retry-safe notifications. Notification failure must not undo cancellation.
- Cloudflare Cron runs on UTC schedules. Calculate the business cutoff explicitly in Africa/Johannesburg; scan overdue work on every run to recover from missed invocations.

### Payments
- PayFast and Yoco remain independent adapters.
- Validate provider webhook authenticity using current provider documentation, then verify merchant, local payment intent/reference, amount, currency, status and event uniqueness.
- Reject invalid, stale, duplicate or replayed events.
- Never expose provider secrets to the browser.
- Manual EFT remains pending until owner verification; cash remains limited to beauty appointments and is recorded by the owner.
- Refunds remain manual in provider portals with internal ledger/audit recording unless a later change is approved.

### Other jobs
Persist reminders, notifications, receipts, promotion activation/expiry, daily/weekly summaries and cleanup tasks in a durable outbox/job model. Test duplicate, delayed, missed and concurrent execution. Appointment reference images and their database references must be deleted when the owner marks an appointment Completed; verify the object is actually removed and retry/log failures.

## 7. Required proof-of-concept and release gates

No customer data or live payments until all relevant tests pass:

1. **Runtime:** deploy representative Next.js App Router routes, server actions/route handlers, cookies/session handling, dynamic rendering and image handling to Workers.
2. **Auth:** prove mandatory owner TOTP/AAL2, recovery, session expiry/revocation and lost-device response.
3. **RLS:** test anonymous, customer, owner and service contexts for every exposed table and storage bucket; verify cross-customer isolation.
4. **Bookings:** test availability races, multiple services, owner approval, blocks and capacity locks.
5. **Payments:** test PayFast and Yoco sandbox success/failure, forged/invalid signatures, replay, duplicate, wrong merchant/reference/amount/currency, delayed callbacks and reconciliation.
6. **Deadline:** test the strict 7-day cutoff, UTC/SAST boundaries, late webhook and concurrent worker cases.
7. **Deletion:** prove appointment image and DB-reference deletion, retry and audit behaviour.
8. **Backup:** define RPO/RTO, configure the required backup plan, restore into an isolated project and verify data, constraints, storage references and application operation.
9. **POPIA:** complete section 72/data-flow and operator review.
10. **Operations:** monitoring, incident response, provider exit/export, domain/SSL, accessibility, performance, browser and responsive QA.
11. **Commercial:** obtain written approval for any paid plan, monthly spend cap, external provider charges and maintenance agreement.

## 8. Current state and authorisation boundaries

- Architecture direction: **Cloudflare Workers + Supabase selected by client**.
- Supabase project: **verified** as `Catchy Brows Beauty Studio Web` (`bvqelwkeoqfzdacaoerp`), organisation `Catchy Brows Beauty Studio`, region `eu-west-1`, status `ACTIVE_HEALTHY`, PostgreSQL 17. GitHub deployment linkage, exact plan, backup configuration and customer-data state remain unverified.
- Application source: no Next.js/Workers application scaffold was found at the inspected documentation branch; no application implementation has been verified.
- Payment providers: PayFast and Yoco retained.
- AWS: superseded; no new AWS resources should be provisioned for CBBS.
- Free-tier development: the project identity is verified. Synthetic-data development may proceed after repository integration and the initial security finding are reviewed; exact plan and backup entitlements remain unverified.
- Paid upgrades, production customer data, live payments, domain/DNS changes and production deployment: not authorised by this decision alone.

## 9. Official references

- Cloudflare Next.js on Workers: https://developers.cloudflare.com/workers/framework-guides/web-apps/nextjs/
- Cloudflare OpenNext: https://developers.cloudflare.com/workers/framework-guides/web-apps/opennext/
- Cloudflare Workers pricing and limits: https://developers.cloudflare.com/workers/platform/pricing/ and https://developers.cloudflare.com/workers/platform/limits/
- Cloudflare R2 pricing and location: https://developers.cloudflare.com/r2/pricing/ and https://developers.cloudflare.com/r2/reference/data-location/
- Cloudflare Cron Triggers: https://developers.cloudflare.com/workers/configuration/cron-triggers/
- Supabase pricing: https://supabase.com/pricing
- Supabase regions: https://supabase.com/docs/guides/platform/regions
- Supabase Auth MFA: https://supabase.com/docs/guides/auth/auth-mfa
- Supabase security: https://supabase.com/docs/guides/security/product-security
- POPIA, section 72: https://www.justice.gov.za/legislation/acts/2013-004.pdf
- PayFast developer documentation: https://developers.payfast.co.za/
- Yoco Checkout API: https://support.yoco.help/en/articles/739322-yoco-checkout-api
