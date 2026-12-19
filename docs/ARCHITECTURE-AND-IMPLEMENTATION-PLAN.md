# Technical Discovery — CBBS

**Status:** Initial repository inspection complete; consolidated discovery answers incorporated; architecture proposal prepared for approval  
**Inspection date:** 2026-12-19  
**Repository:** NtandoSway7929/catchy-brows-beauty-studio  
**Working branch:** docs/discovery-architecture-plan

## 1. Repository inspection

Verified through the connected GitHub account:
- Repository is private; default branch is main.
- The docs/project-foundation branch contains the previous requirements baseline and discovery record.
- The repository had no application source files or dependency manifests at initial inspection.
- No existing framework, build system, database client, deployment workflow, or environment configuration was identified.
- This is a greenfield project, not an existing application migration.

No application code has been implemented or tested as part of this documentation update.

## 2. Confirmed project facts and decisions

- CBBS operates in Matsulu, Mpumalanga, South Africa. Exact street address, public contact details, and operating hours require owner confirmation.
- The supplied flyer dated 11 December 2024 is the pricing reference. Preserve its listed prices unless CBBS jointly approves a change.
- Swayphics recommends domain options; CBBS approves the final choice and controls the registrar account.
- Swayphics drafts copy and legal policy documents; CBBS supplies factual information. Content, prices, and workflows receive joint approval. Legal wording requires client/legal review.
- Licensed temporary imagery may be used in development but must be replaced before launch.
- Training catalogue uses editable templates; kits/materials are course-specific; certificates are printed and digital.
- Event travel/service charges and house-call charges outside the published Matsulu fee are manually quoted by the owner.
- Training deposits are configurable per course/session as a fixed amount or percentage. Event deposit is a percentage of the approved quotation.
- Gateway payments and configurable EFT/manual proof review are supported. Proof upload is not payment confirmation.
- Training/event balance reminders occur 14 and 8 calendar days before the seven-day final-payment deadline. Missed deadline means immediate cancellation with zero grace, allocation release, and notifications.
- Exact payment deadline cutoff time remains unresolved.
- Official WhatsApp Business Platform/API and professional domain email are planned.
- Loyalty uses configurable points per rand; VIP uses a configurable points threshold. Referral qualification is after the first completed and paid appointment. Commercial values require approval.
- Swayphics maintains the site under a separate maintenance agreement.
- Public launch occurs only after all approved functionality is complete and release gates pass.

## 3. Infrastructure and provider discovery

No CBBS infrastructure or third-party provider has been connected or verified. Do not infer that the existence of Swayphics infrastructure authorises reuse for CBBS.

| Area | Current status | Required decision/evidence |
|---|---|---|
| Domain/DNS | Not selected | Approved name, registrar, CBBS-owned account, DNS access |
| Hosting | Not selected | Commercial plan, South African latency, build/runtime limits, cost |
| Database | Not selected | Region, POPIA transfer assessment, backup/restore, access controls |
| Authentication | Not selected | Owner-only mandatory TOTP, customer optional accounts, secure recovery |
| Payments | Comparison required | Merchant approval, fees, supported rails, settlement, refunds, verified callbacks |
| EFT | Supported by requirements | Bank details process, proof storage, authorised manual verification |
| Email | New domain email required | Mailbox provider, transactional sender, SPF/DKIM/DMARC, bounce handling |
| WhatsApp | Official API required | Business Portfolio/WABA/number, templates, opt-in, direct Cloud API vs BSP |
| Storage | Not selected | Private object storage, signed access, deletion and retention verification |
| Monitoring | Not selected | Error reporting, uptime, security events, alert destinations |
| Backups | Not selected | Automated schedule, retention, off-site copy, restore test, recovery objectives |

## 4. South African payment-provider comparison

Initial shortlist based on current public provider information:

| Provider | Published information observed | Fit for CBBS |
|---|---|---|
| PayFast | Aggregation pricing shown as 3.2% + R2 for cards and 2% (R2 minimum) for Instant EFT, excluding VAT. Supports multiple local payment methods and server notifications/ITNs. | Strong first candidate because card and Instant EFT options are available in one integration. Verify merchant eligibility, current fees, ITN implementation, settlement and refunds before selection. |
| Yoco | Online pricing shown as 2.95% + R2 for local debit/credit up to R50k monthly online volume; hosted Checkout API, sandbox and webhooks. EFT is mentioned for invoices, not clearly as a general API checkout method. | Strong alternative, especially if CBBS already has a Yoco merchant account. Confirm whether website checkout can support the preferred EFT flow. |
| Ozow | Published standard pricing includes local cards at 2.85% (minimum R1) in the lowest volume band, and several bank-payment options at 1.5% (minimum R1). | Attractive bank-payment option; confirm exact card/EFT products, integration and merchant eligibility. |
| Peach Payments | SME Growth plan pricing shown as 2.95% + R1.50 per transaction excluding VAT; supports local/international cards and EFT-related methods; API/SDK availability is advertised. | Credible alternative where broader payment-method coverage or support is valuable; obtain a written quote and confirm exact local EFT methods. |

**Provisional recommendation: PayFast as the first technical proof-of-concept candidate, not a final provider appointment.** It has a clear published aggregation fee schedule and an Instant EFT option alongside card payments. PayFast ITN documentation requires signature validation, source/transaction validation, amount comparison, server confirmation, and retry-aware handling. Never mark a payment successful based on the browser return/redirect alone.

Run a like-for-like quote and sandbox test against Yoco and Ozow before final approval. Include Peach if its merchant proposal is competitive. Compare total cost at CBBS's realistic low transaction volumes, payout timing, refund charges, support, onboarding and failure handling. Rates may change and published rates exclude VAT where stated.

## 5. Email and WhatsApp

### Email
Use a dedicated professional domain mailbox for the owner and a separate transactional email service/sender identity for automated booking/payment notifications. Do not assume the mailbox provider is suitable for transactional delivery. Final mailbox and transactional sender selection remains open.

### WhatsApp
Use Meta's official WhatsApp Cloud API directly as the initial architecture preference to avoid unnecessary BSP lock-in/markup, provided CBBS can complete business and number onboarding. Evaluate a Business Solution Provider only if onboarding support, shared inbox, number coexistence, or operational tooling justifies the additional fee.

All outbound notification templates, opt-in, message categories, delivery status webhooks, retries, and costs must be designed and recorded. Marketing consent remains separate from transactional messaging consent. Recheck current message pricing and template rules at onboarding.

## 6. Proposed technical architecture

The proposed baseline is a TypeScript web application with a managed PostgreSQL backend and explicit server-side business logic.

### Application
- Next.js App Router + TypeScript for public pages, customer account pages, and owner dashboard.
- Responsive component system with accessible semantic HTML.
- Public content and catalogue pages can be cached; booking, payment, account and admin data must be server-authorised and never publicly cached.
- Deploy previews must use synthetic data and a separate non-production backend.

### Backend and data
- Supabase PostgreSQL as the initial managed relational database candidate.
- Supabase Auth for optional customer accounts and owner authentication, with mandatory TOTP MFA enforced at server/API and database policy layers for the owner.
- Supabase Storage or equivalent private object storage for appointment reference images, EFT evidence and gallery assets. Private-by-default access and short-lived signed URLs.
- Server-only service credentials; never expose service-role secrets to browsers.
- PostgreSQL transactions/RPCs for availability rechecks, appointment approval, payment ledger updates, deposit allocation, loyalty ledger, deadline cancellation and capacity release.
- Row Level Security on all user-accessible tables; privileged server operations additionally enforce explicit ownership and business rules.

### Region and POPIA
Supabase's published region list currently does not include a South African AWS region. The nearest practical candidate to evaluate is EU West (Ireland), with EU Central (Frankfurt) also considered. Supabase states the selected region determines primary data location, but some processing may occur outside the selected region. Region selection is not itself proof of POPIA compliance.

Before production selection, document the operator/sub-operator chain, cross-border transfer basis and safeguards, data processing terms, retention, access, breach handling and data-subject workflows. If CBBS requires South African data residency, reconsider Supabase in favour of a Cape Town-hosted managed PostgreSQL/storage architecture. Do not create a production project until the region decision is approved.

### Hosting and scheduled processing
- Vercel is the leading hosting candidate because it supports Next.js and lists a Cape Town compute region. Use a commercial plan for a commercial CBBS deployment; Vercel describes Hobby as intended for personal, non-commercial use and lists Pro at USD 20/month before usage and taxes.
- Place application compute near the selected database where practical; benchmark South African user experience and server-to-database latency before fixing the function region.
- Scheduled jobs must not depend on a browser being open. Use durable database-backed job records, idempotency keys, retries, dead-letter/error visibility and an audit trail.
- Use Supabase Cron/pg_cron or an external scheduler only after proving retry, locking, observability and duplicate-execution behaviour. Critical cancellation logic should execute transactionally in PostgreSQL.

### Integrations
- Payment adapter layer isolates PayFast/Yoco/Ozow/Peach from business logic.
- Email adapter supports transactional templates, delivery events and retryable outbox records.
- WhatsApp adapter uses official Cloud API and approved utility templates for transactional messages.
- All webhook endpoints verify authenticity, bind callbacks to known local payment/message records, enforce idempotency and log rejected/duplicate events.

## 7. Core data domains

Proposed domain boundaries; detailed schema design follows:
1. Identity, customer profile, consent, sessions and policy acknowledgements.
2. Services, service variants, durations, prices, eligibility and discounts.
3. Availability settings, owner calendar, blocks, appointments and appointment-service line items.
4. Training courses, course templates, sessions, enrolments, capacity, deposits, materials/kits and certificates.
5. Event enquiries, event quotations, participants, per-person service requirements, bookings and deposits.
6. Payment ledger, gateway transactions, manual EFT evidence, receipts, refunds and reconciliation.
7. Customer segments, loyalty accounts/ledger, rewards, referral codes and referral qualification.
8. Promotions and scheduled activation/expiry.
9. Private media, gallery assets and deletion records.
10. Notification outbox, delivery attempts, notification centre, scheduled jobs and audit log.

Use append-only financial and loyalty ledgers; do not overwrite payment history to represent refunds or adjustments. Store amounts as integer cents (or fixed-precision numeric), currency as ZAR, and all business timestamps with an explicit Africa/Johannesburg timezone policy.

## 8. Critical workflow design

### Appointment
Request → validate service eligibility and combined duration → calculate provisional total → check availability → owner reviews → transactional availability recheck → approve/decline → create payment obligation → verify payment/cash record → confirm → remind 12 hours before → complete → delete appointment reference image and verify removal.

Use database-level protection against overlapping owner appointments and concurrent approvals. House-call fee remains a manual quote and must be represented separately from service price.

### Training/event payment deadline
Owner approves training/event and records deposit/quotation → system calculates final balance and deadline → send reminders at deadline minus 14 and 8 days → at the approved cutoff, atomically recheck verified payments → if balance remains due, cancel immediately, release capacity/calendar reservations, and enqueue customer + owner notifications. The cancellation job must be safe to rerun without duplicate cancellations, refunds, or notifications.

The seven-day deadline cutoff time is a blocking specification decision. Timezone is Africa/Johannesburg; CBBS must approve whether payment is due by a specific time on the deadline date or whether the deadline expires at the start/end of that date.

### Payments
Create local payment intent before redirect/checkout → provider-hosted payment page → receive provider callback → validate signature/source/merchant/amount/currency/local payment reference → idempotently record success → update balance and issue receipt. Browser return pages are informational only. Manual EFT remains pending until owner verification. Refunds are recorded separately from original payments.

### Appointment image deletion
Mark completed → enqueue deletion → delete object → confirm absence → clear database reference → audit result. Retry failures and expose unresolved deletion state to owner. Do not log or expose image contents.

### Loyalty/referral
Use immutable point ledger entries with source booking/payment references. Award only after eligible appointment is completed and fully paid. Redeem transactionally to prevent double spend. Referral qualification only after the referred customer's first eligible appointment is completed and paid; prevent self-referrals, duplicate attribution and repeated rewards.

## 9. Genuine remaining blockers

### Owner/client inputs required
1. Published operating hours and service-specific availability constraints.
2. Final domain choice and CBBS-controlled registrar account.
3. Exact business address, contact details, social links and approved factual copy.
4. Owner verification of service variants, duration estimates, eligibility and discounts.
5. Training course catalogue, session schedule, capacity, price, prerequisites, deposits and course-specific kit/material flags.
6. Event capacity/resource rules and owner quotation process.
7. Exact cutoff time for the seven-day payment deadline.
8. Initial loyalty earning rate, redemption value/threshold, expiry notification and VIP threshold approval.
9. Referral voucher value, expiry, minimum spend, stacking rules and anti-fraud settings.
10. Payment provider merchant account, onboarding acceptance and approved payment methods.
11. EFT proof review responsibility and required evidence/verification process.
12. Professional mailbox and transactional email provider selection.
13. WhatsApp Business Portfolio/WABA, business phone number, approved templates, opt-in wording and cost approval.
14. Category-specific retention schedule and client/legal approval of privacy, terms and cancellation/refund policies.
15. Approval of hosting/database region, backup, monitoring and recurring spend.

### Technical work that can proceed
- Detailed data model and workflow state machines.
- Wireframes and component system using temporary licensed images.
- Service catalogue/admin content model.
- Provider adapter contracts and webhook threat model.
- Synthetic test fixtures and automated test plan.
- POPIA data map and retention schedule draft.
- Domain shortlist research and provider quote comparison.

## 10. Delivery plan and gates

### Phase 0 — Architecture and project controls
Confirm region/hosting/provider decisions; write architecture decision records; establish environments, access model, secret management, CI checks, backups, monitoring, domain ownership and deployment rollback.

**Gate:** approved architecture, recurring-cost estimate, data-processing assessment and environment separation.

### Phase 1 — Public website and content management
Implement all approved public pages, editable service/training catalogue, gallery, reviews, FAQ, promotions, policies, SEO and accessible responsive design.

**Gate:** client-approved copy/pricing/assets; mobile/tablet/desktop and accessibility checks.

### Phase 2 — Booking and owner dashboard
Implement owner auth/TOTP, services, availability, booking requests, owner approval, manual appointments/blocks, calendar, customer profiles and reference image lifecycle.

**Gate:** concurrency, timezone, duration, cancellation and access-control tests.

### Phase 3 — Training and event operations
Implement course templates/sessions/enrolments, capacity, certificates, kits/material flags, event enquiry/quotation/participants, deposits and strict deadline state machine.

**Gate:** zero-grace cancellation, capacity release, reminders, race-condition and retry tests.

### Phase 4 — Payments and communications
Implement gateway adapter, EFT review, payment ledger, receipts, refunds, email, WhatsApp templates, delivery tracking and notification centre.

**Gate:** provider sandbox and webhook replay/tamper/duplicate tests; no false payment confirmations.

### Phase 5 — CRM and engagement
Implement customer segmentation, loyalty, referral qualification/rewards, promotions and daily/weekly summaries.

**Gate:** ledger integrity, reward fraud cases, scheduled job idempotency and owner auditability.

### Phase 6 — Security, QA and complete release
Complete POPIA review, retention/deletion, audit archive, backups/restore, security checks, performance, accessibility, SEO, browser/device tests, UAT and handover.

**Gate:** all approved features implemented and verified, client sign-off, production credentials installed securely, DNS/SSL verified, backup restore proven, rollback plan and maintenance agreement signed.

## 11. Cost posture

Use a small number of managed services rather than self-hosting infrastructure. Current public list pricing observed:
- Supabase Pro starts at USD 25/month; includes daily backups retained for 7 days.
- Vercel Pro lists USD 20/month and usage credits; taxes and overages may apply. Hobby is not appropriate for a commercial production site under its published non-commercial-use positioning.
- Payment processing, domain registration, professional email, transactional email, WhatsApp messages/BSP fees, monitoring and storage are additional.

A Supabase Pro + Vercel Pro starting stack therefore has a published base of approximately USD 45/month before VAT, usage and all other providers. This is a planning estimate, not a quote or approved purchase. Revalidate pricing before provisioning.

## 12. References checked
- PayFast fees: https://payfast.io/fees/
- PayFast ITN developer documentation: https://developers.payfast.co.za/docs/itn-instant-transaction-notification/
- Yoco online payments: https://www.yoco.com/za/online-payments/
- Yoco gateway and Checkout API: https://www.yoco.com/za/online-payments/gateway/
- Yoco pricing: https://www.yoco.com/za/pricing/
- Ozow pricing: https://ozow.com/pricing
- Peach Payments fees: https://www.peachpayments.com/fees/?country=za
- Meta WhatsApp Business Platform: https://developers.facebook.com/documentation/business-messaging/whatsapp/overview
- Supabase regions: https://supabase.com/docs/guides/platform/regions
- Supabase Auth MFA: https://supabase.com/docs/guides/auth/auth-mfa
- Supabase backups: https://supabase.com/docs/guides/platform/backups
- Supabase pricing: https://supabase.com/pricing
- Vercel pricing: https://vercel.com/pricing
- Vercel function regional pricing: https://vercel.com/docs/functions/usage-and-pricing

## 13. Change control

This is a proposed technical architecture, not approval to purchase services, create paid infrastructure, select a data region, configure a payment account, register a domain, change DNS, migrate data, or deploy. Obtain explicit approval before those actions. No application code has been implemented or tested by this discovery update.
