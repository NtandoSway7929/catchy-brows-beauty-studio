> **SUPERSEDED ARCHITECTURE NOTICE — 2026-12-20:** The AWS / Ozow direction below is retained only as historical decision history. The latest client instruction replaces it with **Cloudflare Workers + Supabase**. Payment providers are **PayFast and Yoco**, as previously corrected and approved. Use `docs/ARCHITECTURE-DECISION-CLOUDFLARE-SUPABASE.md` as the current architecture baseline. Do not provision AWS resources or implement Ozow unless the client explicitly reverses this decision.

## Architecture change record — 2026-12-20

The client has now explicitly selected Cloudflare Workers and Supabase for CBBS. This supersedes the earlier AWS Cape Town architecture approval. The current implementation direction is:
- Next.js application hosted on Cloudflare Workers using a compatible adapter, subject to a real application proof-of-concept.
- Dedicated CBBS Supabase project for PostgreSQL, Auth and private Storage.
- Cloudflare R2 only for assets confirmed non-personal and suitable after data-location/access review; customer reference images and other personal files remain in Supabase Storage unless a documented transfer assessment approves otherwise.
- PayFast and Yoco remain the selected payment providers behind a provider-independent payment interface.
- Free Supabase tier is for development and synthetic-data testing only. Production must not rely on a pausable free project or a plan without the agreed backup/recovery capability.
- No paid upgrade, production data import, live payment activation, DNS change or deployment is authorised by this architecture selection alone.

See the current decision document for security, POPIA, backup, runtime, cost and release gates.

---

# CBBS — Architecture Decision Record and Implementation Plan

**Status:** Recommended architecture and provider decisions recorded; production provisioning and application implementation not authorised  
**Decision date:** 2026-12-19  
**Repository:** NtandoSway7929/catchy-brows-beauty-studio  
**Region:** AWS Africa (Cape Town), `af-south-1`

## 1. Executive decisions

| Decision | Resolution | Status |
|---|---|---|
| Primary database region | AWS Africa (Cape Town), `af-south-1` | Recommended and technically validated; CBBS approval and cost estimate required before provisioning |
| Database engine | Amazon RDS for PostgreSQL, private subnets, encrypted | Selected architecture |
| App runtime | Amazon ECS on AWS Fargate in `af-south-1` | Selected architecture |
| Object storage | Amazon S3 in `af-south-1`, private buckets | Selected architecture |
| Identity | Amazon Cognito User Pools in `af-south-1`, subject to TOTP and recovery proof-of-concept | Selected candidate |
| Payment provider | Ozow Standard / One API | Preferred integration provider; merchant onboarding and sandbox proof required |
| Final payment cutoff | 23:59:59 Africa/Johannesburg on the calendar date 7 days before the scheduled date | Resolved business rule |
| Cancellation time | 00:00:00 Africa/Johannesburg on the following calendar date, if outstanding balance remains | Resolved business rule |

These decisions supersede the earlier Supabase + Vercel provisional proposal. No production accounts, infrastructure, domain, payment credentials or deployments have been created.

## 2. Database region and hosting architecture

### 2.1 Decision: South African primary data region

Use AWS Africa (Cape Town), `af-south-1`, for the primary customer database and first-party application infrastructure.

AWS documents Amazon RDS regional endpoints in Cape Town, and ECS on Fargate Linux containers is supported in `af-south-1`. AWS also lists S3 endpoints and Cognito regional support for Cape Town. Sources:
- [AWS RDS regions](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/Concepts.RegionsAndAvailabilityZones.html)
- [ECS Fargate supported regions](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/AWS_Fargate-Regions.html)
- [S3 regional endpoints](https://docs.aws.amazon.com/general/latest/gr/s3.html)
- [Cognito regional data considerations](https://docs.aws.amazon.com/cognito/latest/developerguide/security-cognito-regional-data-considerations.html)

This is a data-location and latency preference, not a claim that POPIA universally requires local hosting. POPIA section 72 permits cross-border transfers where one of its specified conditions is met, including adequate protection or another applicable basis. Keeping the primary database in South Africa reduces the need to rely on a cross-border transfer basis for the core customer database, but does not eliminate cross-border processing by external email, WhatsApp, payment, monitoring, support or developer services. CBBS remains responsible for the applicable POPIA assessment, operator agreements, notices and safeguards.

### 2.2 Proposed AWS topology

- **Web application:** Next.js + TypeScript packaged as a container and deployed to Amazon ECS on AWS Fargate in `af-south-1`.
- **Ingress:** Application Load Balancer with HTTPS; AWS Certificate Manager certificate; DNS remains with the CBBS-approved registrar/DNS provider.
- **Database:** Amazon RDS for PostgreSQL in private subnets, not publicly accessible; TLS connections; encryption at rest using AWS KMS; automated backups and point-in-time recovery subject to approved retention and cost.
- **Storage:** private S3 buckets in `af-south-1` for appointment reference images, EFT evidence and gallery originals. Separate prefixes/buckets and policies; short-lived signed URLs; lifecycle rules and deletion verification.
- **Identity:** Cognito User Pool in `af-south-1` for customer identity and owner sign-in. Owner access requires authenticator-app TOTP MFA. Before adoption, prove TOTP enforcement, recovery, session revocation and admin-only access. If Cognito cannot meet the required owner security controls cleanly, use a separately reviewed identity design rather than weakening MFA.
- **Secrets:** AWS Secrets Manager or Systems Manager Parameter Store SecureString with KMS; least-privilege IAM task roles. Never expose secrets to browser code or commit them.
- **Scheduled work:** EventBridge Scheduler invokes protected ECS tasks or application endpoints. Database-backed job/outbox records, transaction locks, idempotency keys, retries, dead-letter handling and audit events prevent duplicate or lost work.
- **Email:** dedicated domain mailbox plus separate transactional sender. Evaluate SES or another transactional provider; assess its data processing, region, delivery and POPIA implications.
- **Monitoring:** CloudWatch logs/metrics/alarms, application error tracking and uptime checks. Avoid logging payment credentials, full identity documents, message bodies or unnecessary personal data.

Use one AWS account dedicated to CBBS, with MFA on root and administrative identities, least privilege, billing alerts, budgets and environment separation. Development and staging use synthetic data and separate resources. Production access is restricted and audited.

### 2.3 Availability and resilience

Start with a cost-controlled single-AZ RDS deployment only if the client explicitly accepts the recovery/availability trade-off. For a booking and payment system, the production recommendation is Multi-AZ when the cost is justified and quoted. At minimum:
- automated encrypted backups with an agreed retention period;
- point-in-time recovery where available;
- independent backup/export strategy for critical records;
- tested restore into an isolated environment before launch and periodically thereafter;
- infrastructure-as-code and documented recovery steps;
- no public database ingress.

Do not claim high availability from backups alone. Multi-AZ, backups, monitoring and restore tests address different failure modes.

### 2.4 Cost and trade-off

AWS RDS pricing varies by region, instance class, storage, I/O, backup retention and deployment mode. AWS directs customers to its pricing calculator; a third-party regional price index is not sufficient for purchase approval. Obtain a written estimate for:
1. RDS PostgreSQL instance (test a small burstable class, then verify memory/performance);
2. storage, backup and data transfer;
3. ECS Fargate tasks, load balancer and networking/NAT requirements;
4. S3 storage and requests;
5. Cognito, CloudWatch, KMS, Secrets Manager and email;
6. VAT, support and currency exposure.

This AWS-native design has more operational components than Supabase + Vercel. It is chosen for South African primary data location and private network integration, not because it is the simplest or necessarily cheapest option. If the verified monthly estimate is disproportionate to CBBS's budget, return to a documented EU-hosted managed PostgreSQL alternative and complete a POPIA section 72 assessment before any data is placed there.

## 3. Seven-day final-payment deadline

### 3.1 Canonical rule

For training enrolments and confirmed event bookings:
- Let `D` be the scheduled training/event calendar date in `Africa/Johannesburg`.
- The payment due date is `D - 7 calendar days`.
- The payment cutoff is **23:59:59 Africa/Johannesburg** on that due date.
- If the required balance remains outstanding at **00:00:00 Africa/Johannesburg on the following calendar date**, the booking/enrolment is cancelled immediately with zero grace period.
- Release the associated reserved capacity and calendar allocation in the same database transaction as the cancellation state change.
- Record the cancellation reason, due date, amount due, amount paid, timestamps and automation/job identifier in the audit trail.
- Notify the customer and owner. Notification failure must not roll back the cancellation; failed delivery is retried and surfaced to the owner.

This uses calendar-day arithmetic, not a rolling 168-hour interval. Store scheduled event dates as local business dates and persist instants in UTC where needed. Use `Africa/Johannesburg` explicitly for all date calculations and display. Do not rely on the server's default timezone.

### 3.2 Reminder schedule

The already-approved reminders occur 14 and 8 calendar days before the seven-day deadline. Therefore, they fall 21 and 15 calendar days before the scheduled training/event date respectively. They are reminders only and do not change the due date.

### 3.3 Payment race and idempotency

At the cutoff:
1. A scheduled worker claims the due booking with a row lock or equivalent concurrency control.
2. Reconcile all verified gateway payments and owner-verified EFT records. For a delayed webhook, verify the provider's authoritative successful-payment timestamp: a payment completed by the cutoff is timely even if its signed callback arrives later. An EFT is timely only when cleared funds have been independently verified and recorded by the cutoff.
3. If the outstanding balance is zero after reconciliation, leave the booking confirmed.
4. Otherwise transition it once to cancelled, release capacity/calendar allocations atomically and enqueue notifications.
5. Use a unique idempotency key per booking/deadline so retries cannot double-cancel or double-release.
6. A payment callback arriving after cancellation must not silently reinstate the booking. It must be reconciled as a late payment and escalated to the owner for refund/rebooking handling.

The customer-facing payment terms must disclose this cutoff clearly and be approved by CBBS/legal reviewer before launch.

## 4. Payment-provider decision

### 4.1 Preferred provider: Ozow Standard / One API

Use **Ozow Standard / One API** as the preferred payment integration for the initial implementation, subject to merchant onboarding, sandbox proof and written confirmation of merchant-specific fees and settlement terms.

Reasons:
- Ozow's published Standard schedule is the lowest of the shortlisted published local card and bank-payment rates at the time of review.
- No monthly subscription or setup fee is advertised for its Standard package.
- The Standard package lists next-day settlements.
- Ozow's One API supports webhook notifications with Svix signature headers, which can be authenticated before the payment ledger is changed.

Published pricing observed on 2026-12-19:
- Local card payments: 2.85% for the lowest published volume band, with a R1.00 minimum.
- Several local bank-payment methods: 1.5%, with a R1.00 minimum.
- Refunds and other product-specific charges may apply. Confirm VAT treatment and exact fees in the merchant agreement.

Source: [Ozow Standard pricing](https://ozow.com/pricing). Pricing may change and the exact products enabled for CBBS must be confirmed during onboarding.

### 4.2 Alternatives considered

- **PayFast Aggregation:** card pricing currently shown as 3.2% + R2.00; Instant EFT at 2.0% with a R2.00 minimum. Strong fallback due to established aggregation checkout and Instant EFT support. See [PayFast fees](https://payfast.io/fees/) and [Instant EFT](https://payfast.io/features/payment-methods/instant-eft/).
- **Yoco:** published online local debit/credit pricing is 2.95% + R2 up to R50k monthly card sales, with lower rates at higher volumes. Its hosted Checkout API, sandbox and webhooks are useful; confirm whether the required bank/EFT rail is available for this custom website checkout. See [Yoco pricing](https://www.yoco.com/za/pricing/) and [online payments](https://www.yoco.com/za/online-payments/gateway/).
- **Peach Payments:** published SME pricing shows 2.95% + R1.50 per transaction excluding VAT, with cards and EFT-related methods. Obtain a written quote and verify the exact EFT rail and settlement terms. See [Peach Payments fees](https://www.peachpayments.com/fees/?country=za).

The comparison is based on public pricing, not negotiated merchant quotes. If Ozow's actual quote, merchant eligibility or required payment rails are unsuitable, re-evaluate PayFast before implementing the provider-specific adapter.

### 4.3 Payment implementation controls

- Build a provider adapter so business logic and the payment ledger are not coupled to Ozow-specific fields.
- Use Ozow's test/sandbox environment before live credentials.
- Verify the Svix webhook signature and timestamp, reject stale/invalid signatures, and validate the event against a known local payment intent, merchant identity, amount, currency and expected status.
- Enforce unique provider transaction/event identifiers and idempotent callback processing.
- Never treat a browser return URL, screenshot or uploaded EFT proof as payment confirmation.
- Manual EFT proof remains `pending_review` until the authorised owner independently verifies cleared funds in the business bank account and records the reviewer, time and bank reference.
- Cash remains available only for beauty appointments, manually recorded by the owner.
- Refunds remain manually initiated in the provider portal and recorded against the internal ledger with provider reference and audit trail.

### 4.4 Go-live gate

Ozow is the preferred provider decision, but live payment activation is blocked until:
1. CBBS completes merchant onboarding and account verification;
2. the live fee schedule, enabled payment rails and settlement account are confirmed in writing;
3. sandbox tests pass for success, failure, cancellation, duplicate delivery, invalid signature, stale timestamp, wrong amount, delayed webhook and refund recording;
4. a low-value controlled live transaction and reconciliation are approved;
5. CBBS approves the payment terms and cancellation/refund policy.

## 5. Application architecture and business logic

### Application framework
- Next.js App Router + TypeScript.
- Server-rendered public content with caching where appropriate.
- Dynamic booking, account, payment and admin pages are uncached and server-authorised.
- Containerised deployment to ECS Fargate; no Vercel runtime dependency in the selected baseline.

### Data model domains
1. Identity, customer profile, consent, sessions and policy acknowledgements.
2. Services, variants, durations, prices, eligibility and discounts.
3. Availability settings, owner calendar, blocks, appointments and appointment-service line items.
4. Training templates, courses, sessions, enrolments, capacity, deposits, materials/kits and certificates.
5. Event enquiries, quotations, participants, per-person service requirements, bookings and deposits.
6. Payment ledger, gateway transactions, manual EFT evidence, receipts, refunds and reconciliation.
7. Customer segments, loyalty accounts/ledger, rewards, referral codes and qualification.
8. Promotions and scheduled activation/expiry.
9. Notification outbox, delivery attempts, audit log and scheduled jobs.

Use database transactions for booking approval, capacity allocation, payment ledger changes, loyalty redemption, deadline cancellation and allocation release. Enforce ownership and authorisation server-side. Apply row-level permissions through a deliberate database role/policy design; never rely solely on hidden UI controls.

## 6. Delivery plan

### Phase 0 — approved foundations
- CBBS AWS account ownership and billing contact.
- Enable `af-south-1`; establish separate development/staging/production environments.
- Infrastructure-as-code, IAM, MFA, KMS, secrets, network boundaries and budget alerts.
- RDS PostgreSQL, private subnet, backup policy and restore test.
- ECS Fargate service, HTTPS ingress, CI/CD and health checks.
- Cognito TOTP/recovery/session proof-of-concept.
- S3 private buckets and object lifecycle.
- Ozow sandbox/test account and adapter spike.

### Phase 1 — public website and catalogue
Responsive public pages, editable service catalogue, training catalogue, gallery, reviews, FAQ, promotions, hygiene/customer care, legal pages, SEO and accessibility.

### Phase 2 — owner admin, booking and calendar
Owner authentication, TOTP, service variants, availability engine, appointment requests, owner approval, manual bookings/blocks, calendar, customer accounts and appointment-image deletion.

### Phase 3 — training and events
Training templates/sessions, enrolments, capacity, deposits, certificates, event enquiries, quotations, multi-person services, owner-managed confirmation and strict deadline cancellation.

### Phase 4 — payments and communications
Ozow checkout and signed webhooks, manual EFT review, payment ledger, receipts, refunds, transactional email, WhatsApp API, reminders, notification centre and retry handling.

### Phase 5 — CRM and engagement
Customer segmentation, loyalty ledger, rewards, referrals, promotions, daily/weekly summaries and audit search/archive.

### Phase 6 — release verification
POPIA/data-flow/legal review, backup restore, security testing, concurrency/payment tests, accessibility, responsive/browser QA, performance, UAT, content approval and operational handover.

The user has explicitly required a complete approved feature set before launch. Phases are implementation/testing boundaries, not separate public MVP releases.

## 7. Remaining genuine blockers

Architecture direction is now resolved. The following approvals or external account actions remain:
- CBBS approval of AWS account ownership, the `af-south-1` data-location choice and the resulting cost estimate before provisioning.
- AWS account setup/region enablement and payment method/billing authority.
- Ozow merchant onboarding and sandbox access; final confirmation of live fees and settlement.
- Cognito TOTP/recovery proof-of-concept before adopting it for owner authentication.
- Transactional email and WhatsApp onboarding, templates, consent and costs.
- Operating hours, final service/training/event facts, capacity, loyalty/referral values, business contact details and legal policy approvals as already listed in the requirements baseline.
- Confirmed backup retention, recovery objectives and maintenance budget.

No application implementation should start until the architecture and provider spend are approved. Documentation/design work and synthetic workflow modelling may proceed without production accounts.

## 8. Source references

- AWS RDS regional availability: https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/Concepts.RegionsAndAvailabilityZones.html
- AWS RDS PostgreSQL pricing: https://aws.amazon.com/rds/postgresql/pricing/
- AWS ECS Fargate regional support: https://docs.aws.amazon.com/AmazonECS/latest/developerguide/AWS_Fargate-Regions.html
- AWS S3 regional endpoints: https://docs.aws.amazon.com/general/latest/gr/s3.html
- AWS Cognito regional data considerations: https://docs.aws.amazon.com/cognito/latest/developerguide/security-cognito-regional-data-considerations.html
- POPIA, section 72: https://www.justice.gov.za/legislation/acts/2013-004.pdf
- PayFast fees (fallback comparison): https://payfast.io/fees/
- PayFast Instant EFT (fallback comparison): https://payfast.io/features/payment-methods/instant-eft/
- Ozow One API and webhook documentation: https://hub.ozow.com/getting-started/quick-start/
- Ozow pricing: https://ozow.com/pricing
- Ozow webhook authentication: https://hub.ozow.com/getting-started/quick-start/
- Yoco pricing: https://www.yoco.com/za/pricing/
- Yoco Checkout API: https://www.yoco.com/za/online-payments/gateway/
- Peach Payments fees: https://www.peachpayments.com/fees/?country=za

---
**Change control:** These are architecture recommendations and recorded decisions for review. They do not authorise paid purchases, production provisioning, domain registration, DNS changes, merchant onboarding, migration or deployment.


## Client approval record — 2026-12-19

The user has explicitly approved the AWS Cape Town architecture and Ozow as the preferred payment provider for the next technical phase, subject to the documented cost and sandbox gates.

Approval authorises progressing to the gated technical preparation and proof-of-concept work. It does **not** authorise paid infrastructure provisioning, merchant activation, live payment processing, DNS/domain changes or production deployment. Those remain subject to the cost estimate, account/billing authority, sandbox verification and the relevant explicit operational approvals.
