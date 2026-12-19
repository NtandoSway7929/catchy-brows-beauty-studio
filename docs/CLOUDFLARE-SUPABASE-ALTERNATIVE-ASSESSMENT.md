# CBBS — Cloudflare Workers + Supabase Alternative Assessment

**Status:** Proposed alternative for comparison only; not approved, implemented, provisioned or tested  
**Assessment date:** 2026-12-20  
**Current approved baseline:** AWS Africa (Cape Town), af-south-1, with Next.js on ECS Fargate, private RDS PostgreSQL, private S3 and Cognito  
**Payment providers:** PayFast and Yoco (both retained)  
**Decision authority:** This assessment does not change the approved architecture.

## 1. Executive summary

This document evaluates a lower-fixed-cost alternative consisting of:

- Cloudflare Workers for the Next.js application runtime and server-side routes.
- Supabase Pro for PostgreSQL, Auth and Storage.
- Cloudflare R2 only for non-personal public/static assets if later justified; it is not the default store for appointment reference images or other personal information.
- PayFast and Yoco hosted checkout and verified server-to-server notifications, unchanged from the approved payment-provider decision.

A reasonable published-price starting point for a small production deployment is approximately **US$30/month** before overages, VAT/tax, currency conversion and external services: Workers Paid starts at US$5/month and Supabase Pro at US$25/month. This is not a full quote and must not be represented as the total cost of operating CBBS.

The main trade-off is data location. Supabase's currently published region list does not include South Africa. The primary database, Auth and Storage would therefore be hosted outside South Africa in a selected region. Cloudflare Workers execute on a distributed edge platform, and R2 location hints do not guarantee a South African location. The alternative consequently requires a documented POPIA section 72 cross-border transfer assessment, processor/subprocessor review and appropriate contractual safeguards.

**Preliminary recommendation:** retain AWS Cape Town as the approved architecture while completing a proper AWS calculator estimate. Keep this Cloudflare/Supabase option as a cost-reduction candidate. It should only replace AWS after CBBS reviews the cross-border data implications, owner MFA recovery gap, backup/recovery posture, runtime compatibility and a tested end-to-end proof of concept.

## 2. Proposed topology

Customer / CBBS owner  
→ HTTPS and Cloudflare DNS / edge security  
→ Cloudflare Worker (Next.js application, server-side APIs and payment webhook routes)  
→ Supabase Auth (customer sign-in; owner TOTP/AAL2)  
→ Supabase PostgreSQL (bookings, payment ledger, capacity, audit and outbox/jobs)  
→ Supabase Storage (private appointment images and customer files)  
→ PayFast and Yoco hosted checkout, with verified server-to-server notifications.

Optional: Cloudflare R2 for assets assessed as non-personal only.

The Supabase project must be dedicated to CBBS. It must not reuse Swayphics' existing Supabase project, users, storage, secrets or data.

| Layer | Proposed service | Responsibility |
|---|---|---|
| Application | Cloudflare Workers | Run the server-rendered web application, API routes and payment webhook endpoints |
| Database | Supabase PostgreSQL | Authoritative business records and transactional workflows |
| Authentication | Supabase Auth | Customer authentication and owner MFA |
| Private file storage | Supabase Storage | Appointment reference images and other personal/customer files, in the same selected project region as the database |
| Public/static object storage | Cloudflare R2 (optional) | Only assets assessed as non-personal |
| Scheduled processing | Cloudflare Cron Triggers + database-backed outbox | Deadline scans, reminders, notification dispatch and retry processing |
| Payments | PayFast + Yoco | Hosted checkout and provider notifications, independently verified by CBBS server-side logic |
| DNS / edge security | Cloudflare | DNS, TLS, WAF/security controls and edge delivery, subject to configuration review |

## 3. Published recurring cost baseline

Prices below are public list prices observed on 2026-12-20. They are in USD and are not a merchant-specific or negotiated quote.

| Component | Published starting cost | Included usage / notes |
|---|---:|---|
| Cloudflare Workers Paid | US$5/month | 10 million requests/month and 30 million CPU milliseconds/month included; additional request and CPU usage is billed |
| Supabase Pro | US$25/month | First project; includes 8 GB database disk, 100 GB file storage, 250 GB egress and daily backups retained for 7 days |
| Cloudflare R2 | US$0 within free allowance | 10 GB-month Standard storage, 1 million Class A and 10 million Class B operations; internet egress is free |
| **Indicative base** | **US$30/month** | Workers Paid + one Supabase Pro production project only |

This baseline excludes:
- additional Supabase projects/compute, database growth, storage or egress overages;
- optional Supabase Point-in-Time Recovery (published at US$100/month per 7-day retention increment);
- custom domain/email, transactional email, WhatsApp Business Platform, monitoring and error tracking;
- payment gateway transaction fees, refunds or chargebacks;
- taxes/VAT, FX conversion and bank/card charges;
- professional maintenance, support and development fees.

Supabase Pro includes daily backups retained for seven days. It does **not** include PITR. A production recovery design must decide whether daily backups plus independent exports and tested restores are adequate, or whether the additional PITR cost is justified.

Cloudflare Workers Free is not the production recommendation for this application. Its published limits include 100,000 requests/day and 10 ms CPU time per invocation. Workers Paid starts at US$5/month and materially increases the included CPU allowance and per-invocation ceiling.

### Cost comparison with AWS

A defensible AWS monthly total is not yet available. The existing AWS cost assessment correctly requires a completed AWS Pricing Calculator estimate for RDS, ECS Fargate, ALB, networking/NAT or VPC endpoints, storage, backups, Cognito, KMS, secrets, logs, email, traffic and taxes.

Therefore:
- US$30/month is a published-price starting point for the proposed alternative, not proof that it is US$X cheaper than AWS.
- AWS cannot be declared more expensive until its calculator scenarios are completed using the same traffic, storage, retention, availability and notification assumptions.
- The alternative's operational and compliance costs must be compared as well as its invoice total.

## 4. Data residency, POPIA and security implications

### 4.1 Supabase region limitation

Supabase's published region list currently includes regions in the Americas, Europe, Asia-Pacific, Oceania and South America, but does not list AWS Africa (Cape Town) or another South African region.

Supabase states that a project's selected region determines where its primary project data is stored, including the database, Auth and Storage. A South African CBBS deployment would therefore use a foreign region, such as a specifically selected EU region, after latency and contractual review.

This is a material change from the AWS af-south-1 baseline.

### 4.2 POPIA section 72 assessment

POPIA does not impose a blanket rule that all personal information must be hosted in South Africa. However, section 72 restricts transfers of personal information to a third party in a foreign country unless an applicable statutory condition is met.

Before adopting this alternative, CBBS and Swayphics must document:
- the selected Supabase project region and all relevant Cloudflare processing/data flows;
- the parties' roles as responsible party/operator and the applicable operator agreements;
- the provider's data processing terms, subprocessors, support access and onward-transfer arrangements;
- the legal basis and safeguards relied on for each cross-border transfer;
- retention, deletion, backup, breach notification and data-subject request procedures;
- the data flows for PayFast, Yoco, email, WhatsApp, analytics, monitoring and support tools.

A provider's security certifications or a region selector alone do not establish POPIA compliance.

### 4.3 R2 location caution

Cloudflare R2 location hints are best-effort placement hints, not guarantees. The published hints do not include an Africa/South Africa location. R2 should therefore not be selected as the default repository for appointment reference images, customer documents or other personal information.

For the initial alternative, keep private customer files in Supabase Storage so they follow the selected Supabase project region. Consider R2 only for assets that have been assessed as non-personal and where its data location and access model are acceptable.

### 4.4 Owner MFA and recovery gap

Supabase Auth supports application-level TOTP MFA and exposes Authenticator Assurance Level (AAL) information that can be enforced in application and database policies. This is technically promising for the mandatory owner TOTP requirement.

However, the current Supabase Auth documentation states that recovery codes are not supported for application-user MFA. Multiple TOTP factors can be enrolled (up to the documented limit), which may provide a second authenticator device, but that is not equivalent to a complete recovery process.

Before adoption, CBBS must approve and test a recovery design, for example:
- require the owner to enrol a primary and separately stored backup authenticator factor;
- document a controlled account-recovery process with identity verification, audit logging, notification and session revocation;
- test lost-device, lost-backup-device, factor removal, password reset, stolen-session and administrator lockout scenarios.

Do not weaken the mandatory MFA requirement or rely on email-only recovery as a shortcut.

## 5. Next.js runtime compatibility

Cloudflare currently recommends vinext for new Next.js applications on Workers. Its own documentation describes vinext as beta and advises running compatibility checks before adopting it for an existing production application.

Cloudflare also documents the OpenNext adapter. It supports many common Next.js features, including App Router, Route Handlers, React Server Components, SSR, ISR and Server Actions, but its documented compatibility table still identifies limitations such as Node.js Middleware.

CBBS has no application codebase yet, so no runtime compatibility has been demonstrated. Before choosing either adapter:
1. Create an isolated synthetic-data proof of concept.
2. Verify all required Next.js routes, server actions, cookie/session handling and dynamic rendering.
3. Verify PayFast ITN and Yoco webhook request handling.
4. Verify image upload/deletion and signed private URLs.
5. Verify scheduled jobs, database transactions and concurrency locks.
6. Run security, performance and failure-recovery tests on the actual Workers runtime.
7. Pin compatible versions and document upgrade/rollback procedures.

Do not assume that a successful static page deployment proves that the full CBBS application is compatible.

## 6. Booking, payment and background-job requirements

The business rules remain unchanged if the alternative is selected.

### Seven-day training/event cutoff

- Calculate the due date as the scheduled local date minus seven calendar days in Africa/Johannesburg.
- Treat 23:59:59 SAST on that due date as the payment cutoff.
- Cancel at 00:00:00 SAST on the next calendar date if the verified balance is outstanding.
- Lock and reconcile the booking, then atomically cancel and release capacity/calendar allocations.
- Preserve the authoritative provider completion timestamp so a timely payment with a delayed webhook is not wrongly cancelled.
- Use unique idempotency keys and durable database job/outbox records.
- Retry notification delivery independently; notification failure must not reverse a valid cancellation.

Cloudflare Cron Triggers execute on UTC time. The worker must explicitly convert or calculate the business cutoff using Africa/Johannesburg; it must not rely on server-local time. Cron is only a wake-up mechanism. The database remains authoritative, and every run must scan for overdue work so a missed invocation is recovered on the next run.

### Payment processing

PayFast and Yoco remain separate provider adapters behind the common CBBS payment interface.

- PayFast: server-generated checkout signature, HTTPS ITN, documented source/signature validation, server-side ITN validation, merchant/reference/amount/currency checks and idempotency.
- Yoco: server-created hosted Checkout session, current webhook authentication/signature validation, merchant/reference/amount/currency/status checks and idempotency.
- Never treat a browser return URL as proof of payment.
- Keep provider credentials in server-side secrets only; never expose them in browser code or repository files.
- Keep the CBBS payment ledger as the authoritative business record.

### Scheduled jobs and notifications

Use a database-backed outbox/job table for reminders, cancellation, receipts and notification delivery. A Worker scheduled handler claims work using database locks, idempotency keys and retry state. Use a queue or equivalent dispatch mechanism only after its delivery, retry, visibility and dead-letter semantics have been proven for the selected plan.

The following must be tested under duplicate, delayed, missed and concurrent execution:
- appointment reminders exactly 12 hours before;
- the single unpaid appointment reminder 6 hours after owner approval;
- training/event 14-day and 8-day reminders;
- strict 7-day cancellation and allocation release;
- daily 20:00 and Sunday summaries;
- promotion start/expiry reminders;
- receipts after verified online payment.

## 7. Backup, recovery and operational controls

Minimum production controls for the alternative:
- Supabase Pro or higher; do not use a pausable Free project for production.
- Confirm daily automated backup status and seven-day retention before launch.
- Create a separate encrypted backup/export strategy with access restricted independently from the application.
- Test restoring into a separate isolated project and verify record counts, constraints, indexes, storage references and application operation.
- Define RPO and RTO with CBBS. Daily backups alone may imply up to approximately 24 hours of data loss in a worst-case restore; do not describe this as point-in-time recovery.
- Consider Supabase PITR only after pricing the additional US$100/month per 7-day retention increment.
- Enable TOTP for owner access, enforce AAL2 for owner/admin operations, and verify session revocation.
- Apply restrictive Row Level Security (RLS) policies to all exposed tables and private storage objects. Test policies as anonymous, customer, owner and service-role contexts.
- Keep service-role keys and payment secrets server-side only.
- Use rate limiting, request validation, CSRF/session protections as applicable, webhook replay protection, audit logs and alerting.
- Redact personal information and payment data from application logs.
- Define incident response, data export, deletion and provider-exit procedures.

## 8. Advantages and disadvantages

| Area | Cloudflare + Supabase | AWS Cape Town baseline |
|---|---|---|
| Published starting cost | Lower, with an indicative US$30/month baseline | Not yet calculator-priced; multiple billable services |
| Primary data location | No South African Supabase region currently listed | Cape Town af-south-1 selected |
| Managed operations | More platform functionality managed by providers | Greater infrastructure administration and configuration responsibility |
| Database | Managed PostgreSQL with Auth, APIs and Storage | RDS PostgreSQL; identity/storage are separate AWS services |
| Owner TOTP | Supported, but app-user recovery-code gap requires a recovery design | Cognito TOTP/recovery proof-of-concept remains a gate |
| Backups | Pro daily backups for 7 days; PITR extra | RDS automated backups/PITR subject to selected configuration and cost |
| Runtime | Workers adapter/runtime compatibility must be proven | Standard container runtime on ECS Fargate |
| Background work | Cron/queue + database outbox; UTC scheduling must be handled | EventBridge Scheduler + database outbox |
| Vendor coupling | Cloudflare bindings and Supabase APIs/Auth/Storage create provider-specific integration points | AWS-native IAM, Cognito, RDS, S3 and EventBridge create AWS coupling |
| POPIA data transfer | Cross-border assessment is unavoidable for the selected Supabase region | Primary first-party data can remain in South Africa; third-party flows still require assessment |

## 9. Decision gates before any architecture change

The alternative must not replace the approved AWS baseline until all of the following are completed:

1. **Cost:** produce comparable monthly scenarios for AWS and Cloudflare/Supabase using the same traffic, storage, backup, availability, email and notification assumptions; include taxes and FX.
2. **POPIA:** complete the section 72 transfer assessment and review provider DPAs, subprocessors and data flows.
3. **Identity:** prove mandatory owner TOTP/AAL2, recovery, session revocation and lockout recovery.
4. **Runtime:** prove the chosen Next.js adapter on Workers with the actual CBBS feature set.
5. **Data security:** prove RLS, storage isolation, signed URLs, deletion and audit controls.
6. **Payments:** independently pass PayFast and Yoco sandbox verification, replay/duplicate handling and reconciliation tests.
7. **Scheduling:** prove the seven-day cutoff and all reminders across SAST/UTC boundaries, missed invocations and concurrency races.
8. **Backup:** restore an isolated backup and meet the approved RPO/RTO.
9. **Operations:** document monitoring, incident response, export/migration and provider exit.
10. **Commercial approval:** CBBS approves the revised architecture, cross-border data model, monthly cost and any change to the agreed infrastructure cost-recovery arrangement in writing.

Until those gates pass and CBBS expressly approves a change, AWS Cape Town remains the approved architecture. This assessment does not authorise account creation, paid subscriptions, resource provisioning, merchant onboarding, live payments, DNS changes, data migration or deployment.

## 10. Official references

### Cloudflare
- Workers pricing: https://developers.cloudflare.com/workers/platform/pricing/
- Workers limits: https://developers.cloudflare.com/workers/platform/limits/
- Next.js on Workers: https://developers.cloudflare.com/workers/framework-guides/web-apps/nextjs/
- OpenNext adapter: https://developers.cloudflare.com/workers/framework-guides/web-apps/opennext/
- R2 pricing: https://developers.cloudflare.com/r2/pricing/
- R2 data location: https://developers.cloudflare.com/r2/reference/data-location/
- Cron Triggers: https://developers.cloudflare.com/workers/configuration/cron-triggers/

### Supabase
- Pricing: https://supabase.com/pricing
- Available regions: https://supabase.com/docs/guides/platform/regions
- Free project pausing: https://supabase.com/docs/guides/platform/free-project-pausing
- Free plan backups: https://supabase.com/kb/faqs/platform/free-plan-backups
- Auth MFA: https://supabase.com/docs/guides/auth/auth-mfa
- TOTP MFA: https://supabase.com/docs/guides/auth/auth-mfa/totp

### South African law
- Protection of Personal Information Act 4 of 2013, section 72: https://www.justice.gov.za/legislation/acts/2013-004.pdf

### Existing CBBS decisions
- docs/ARCHITECTURE-AND-IMPLEMENTATION-PLAN.md
- docs/AWS-COST-ASSESSMENT.md
- docs/INFRASTRUCTURE-COST-RECOVERY-ARRANGEMENT.md
- docs/PAYMENT-PROVIDER-DECISION.md
