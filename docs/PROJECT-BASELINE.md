> **Current decision notice — 2026-12-20:** This project baseline must be read together with [the current Cloudflare Workers + Supabase architecture decision](ARCHITECTURE-DECISION-CLOUDFLARE-SUPABASE.md). That decision supersedes the historical AWS Cape Town / ECS / RDS / S3 / Cognito and Ozow selections recorded in Sections 13 and the subsequent 2026-12-19 architecture/payment approval addenda below. The current provider direction is Cloudflare Workers + a dedicated CBBS Supabase project, with PayFast and Yoco. The seven-day payment deadline semantics are governed by the current architecture decision: payment by 23:59:59 Africa/Johannesburg on D−7; cancellation at 00:00:00 the following local date if still unpaid, with no grace period. Historical entries are retained for audit and are not current implementation instructions. No paid upgrade, production data, live payments, DNS change or production deployment is authorised by the architecture decision alone.

# Catchy Brows Beauty Studio — Project Baseline

**Document status:** Working implementation baseline  
**Project owner:** Catchy Brows Beauty Studio  
**Delivery partner:** Swayphics  
**Last reconciled:** 2026-12-19 (consolidated discovery answers incorporated)

This document captures the confirmed project requirements available at foundation stage. It is not a substitute for client-approved legal wording, detailed technical design, or final acceptance criteria. New decisions must be recorded rather than silently inferred.

## 1. Commercial arrangement

The discounted-services exchange is based on the following promotional commitments:

- Website footer credit linking to Swayphics.
- Two social posts tagging Swayphics.
- Three promotional stories.
- Permission for Swayphics to feature the completed website in its portfolio.
- Referrals to other business owners when relevant.
- Social promotion to be completed within 60 days after website launch.

Track delivery of these commitments as project close-out items.

## 2. Public website scope

Planned pages and content areas:

- Home
- About
- Beauty Services overview and individual service detail pages
- Gallery
- Reviews and testimonials
- Training offerings
- Event enquiry
- Contact
- Privacy Policy
- Terms and Conditions
- Separate Cancellation and Refund Policy
- Searchable FAQ
- Loyalty Programme
- Promotions
- Hygiene and Customer Care

The service catalogue must be manageable by the owner through the admin experience.

## 3. Appointment booking

- Customers may request future appointments, select an available date/time, and choose multiple services.
- Owner approval is required before an appointment is confirmed.
- Availability must account for existing appointments, blocked periods, and the combined duration of selected services.
- Availability must be rechecked when the owner approves a request.
- Calculate combined service price/duration and applicable discounts.
- Customers may choose studio or house-call only when the selected service is eligible.
- Capture the house-call address. The owner manually assesses eligibility and any travel fee; do not implement distance calculation or an automatic maximum radius.
- The owner can manually create bookings for phone, WhatsApp, or walk-in requests and manually block calendar periods.
- Initial appointments are assigned to the owner.
- Guest booking is supported; customer accounts are optional.
- Customer accounts may view appointments, loyalty, payments/receipts, and settings.
- Account deletion requests require identity verification, session revocation, deletion/anonymisation where lawful, and retention where legally required.
- Capture prep/aftercare acknowledgement where applicable, including timestamp and the instruction version.
- Allow exactly one optional reference image per appointment. When the owner marks the appointment Completed, delete the image and its database reference; verify deletion and log retries.

## 4. Training and events

### Training

Use a hybrid enquiry and owner-managed enrolment process. Customers submit training enquiries online; the owner approves and manages enrolment, scheduling, and payment records in the dashboard. Online payments and balance tracking are required. The course catalogue uses suggested editable templates; the owner can fully edit course details. Starter kits/materials are included only in selected courses. Certificates of completion are available in printed and digital formats. Do not implement fully automated customer self-service enrolment at launch.

### Events

Use a hybrid enquiry and owner-managed booking process. Customers submit event details and preferences; the owner reviews, manually quotes travel and service charges, confirms, and manages payment records through the dashboard. The deposit is a percentage of the owner-approved quotation. Do not implement fully automated customer self-service event booking at launch.

### Final payment deadline — confirmed rule

The final payment deadline for training enrolments and confirmed event bookings is **7 calendar days before the scheduled training/event date**. If the required balance remains outstanding after that deadline, cancellation occurs immediately with **zero grace period**. Release the reserved capacity and calendar allocations, and notify both the customer and owner. Preserve the owner-managed workflow and payment tracking.

Send training/event balance reminders 14 and 8 calendar days before the seven-day final-payment deadline (equivalent to 21 and 15 days before the scheduled training/event date). These reminders do not extend the deadline. The exact daily cutoff time for the seven-day deadline must be agreed before scheduler implementation. Any configurable deposit or payment schedule must preserve the confirmed seven-day final-payment rule unless the client explicitly approves a change.

Training and event payments support online gateway payments and configurable EFT/manual proof-of-payment review. An authorised owner must verify EFT evidence before a payment is marked paid. Cash is not accepted for training or event bookings.

## 5. Calendar and availability

- Provide an internal admin calendar for appointments, blocked periods, promotions, training dates, and events.
- Support day, week, and month views.
- Google Calendar synchronisation is excluded at launch.
- No fixed advance-booking window; future requests are subject to availability and owner approval.

## 6. Payments and notifications

- Online payment is offered after owner approval. Support gateway checkout and configurable EFT/manual proof-of-payment review; proof upload alone must never mark a payment as paid.
- Cash is allowed only for beauty appointments and must be manually recorded by the owner.
- Automatically issue receipts after verified online payment; the owner issues receipts for cash.
- Support multiple payment records, partial payments, outstanding balances, and receipts.
- Send one unpaid-payment reminder 6 hours after owner approval; do not send a second reminder.
- Send appointment reminders exactly 12 hours before the appointment.
- Refunds are manually processed through the payment provider; the owner records externally processed refunds in the system.
- Notify the owner of new appointment requests.
- Send daily business summaries at 20:00 and weekly summaries every Sunday, through email and WhatsApp. WhatsApp requires an approved WhatsApp Business integration and may incur provider costs.
- Provide a notification centre with read/unread, dismiss, filter, and traceability for important notifications.

## 7. CRM, customer categories, loyalty, and referrals

- Maintain customer profiles, appointment history, training/event activity, payment records, loyalty/referral activity, and consent/preferences.
- Automatically classify customers as New, Returning, Inactive, or VIP.
- The owner may override classifications; log overrides and changes.
- Support dynamic customer segments.
- Do not provide customer-list export or internal customer notes.
- Inactive means no completed beauty appointment for 6 months; owner override is allowed and audit-logged.
- VIP classification is loyalty-based and owner-overridable. Qualification uses an owner-configurable loyalty-points threshold.
- Award loyalty points only for eligible appointments that are both completed and paid.
- Allow the owner to configure points per rand, reward thresholds/value, expiry, and programme enablement.
- Initial loyalty expiry is 12 months and must be owner-configurable. Customers can view points and expiry dates.
- Allow redemption during booking; deduct points only when the required booking/payment conditions are met.
- Notify customers when points are earned, redeemed, or nearing/at expiry.
- Manual loyalty adjustments require a reason and audit entry.
- Referral programme is limited to registered users and supports unique codes/links, configurable rewards and qualification, CRM tracking, fraud controls, and independent pause/resume. A referral qualifies only after the referred customer completes and pays for their first eligible beauty appointment. Reward values require joint approval before activation.

## 8. Promotions

- Owner can schedule promotions with automatic activation and expiry.
- Inactive promotions disappear from public display.
- Promotions appear in the internal calendar.
- Remind the owner 3 days before promotion start and 3 days before expiry.

## 9. Security, privacy, and audit

- One owner account with full admin access initially. Staff accounts and role-based permissions are deferred.
- Require email/password authentication and authenticator-app TOTP two-factor authentication.
- Provide secure recovery, session expiry, rate limiting, session/device management, and server-side session revocation.
- No new/unrecognised-device alert is required.
- Maintain an audit log of changes and security actions. It must be protected against unauthorised modification/deletion and be searchable/filterable.
- Keep audit records in the active view for one year, then automatically archive them. Archived records remain retrievable, preserve original timestamps/history, and remain protected. Legal retention requirements and legal holds take precedence. Restoring an archived record must create a new audit entry.
- Apply POPIA-conscious privacy, consent, retention, and deletion practices.
- Version applicable policy acknowledgements before relevant transactions. Marketing consent must be separate.
- Legal policy wording requires client approval before launch.

## 10. Explicit exclusions at launch

- Chatbot.
- Digital consultation form.
- Customer-list export.
- Internal customer notes.
- Walk-in sales without an appointment.
- Google Calendar synchronisation.
- Fully automated customer self-service training enrolment.
- Fully automated customer self-service event booking.
- Staff accounts and role-based permissions.
- House-call distance calculation or automatic radius eligibility.
- Automatic blocking of incompatible service combinations.
- New/unrecognised-device alerts.
- Cash payments for training or events.

## 11. Open decisions and technical discovery

Do not invent or silently decide the following:

1. Existing brand assets, logo files, colour palette, typography, photography, and approved copy.
2. Final service catalogue, service durations/prices, eligibility rules, and discount rules.
3. Training products, schedules, capacity rules, pricing, deposits, and payment schedule details.
4. Event quotation fields, capacity/resource rules, and confirmation/payment workflow details.
5. Exact cutoff time for the seven-day payment deadline (timezone will be Africa/Johannesburg).
6. Initial loyalty earning rate, reward values, redemption rules, and VIP threshold approval.
7. Referral voucher value, expiry, minimum spend/stacking rules, and fraud controls approval.
9. Payment provider, supported payment methods, webhook verification, refund recording, and reconciliation.
10. Email provider, WhatsApp Business provider/approval, templates, delivery costs, retries, and failure handling.
11. Data retention periods for each data category beyond the audit-log rule.
12. Hosting, domain/DNS ownership, framework, database, storage, environments, backups, monitoring, and deployment workflow.
13. Legal policy text and client approval.
14. Customer account verification and account-deletion operational process.
15. Image storage provider, access controls, retention/deletion verification, and retry handling.

## 12. Delivery sequence

1. **Technical foundations:** inspect available assets and hosting; select architecture/providers; establish environments, access controls, backups, and CI checks.
2. **Public website:** implement responsive public pages, service catalogue, content management, accessibility, and SEO foundations.
3. **Booking and admin calendar:** implement availability, requests, owner approval, manual booking/blocking, and calendar views.
4. **Payments and notifications:** implement payment records, provider integration, receipts, reminders, cancellation automation, and notification centre.
5. **CRM and engagement:** implement customer categories, loyalty, referrals, promotions, and scheduled reports.
6. **Security, compliance, QA, and release:** validate authentication/2FA, audit, POPIA controls, functionality, responsive layouts, accessibility, performance, SEO, backups, and deployment.

## 13. Release controls

- Keep this client repository and all associated credentials, data, and assets isolated from other projects.
- Never commit secrets, production credentials, or real customer data.
- Use least-privilege access and server-side validation/authorisation.
- Inspect existing changes before editing; preserve work and use feature branches.
- No destructive production operation or deployment without explicit approval.
- Report test coverage and results accurately; identify untested or blocked areas.
- Do not mark the project launch-ready until the agreed requirements and release checks have been verified.


## 14. Consolidated discovery decisions — 2026-12-19

This section records the consolidated discovery answers and supersedes conflicting or unresolved wording elsewhere in this document.

### Business operations and content
- Published operating hours remain owner-confirmation required. Do not invent hours or enable customer-facing slot selection until configured.
- CBBS is based in Matsulu, Mpumalanga, South Africa. Exact public street address and final contact details still require client confirmation.
- Swayphics will research available domain names and recommend options. CBBS and Swayphics jointly approve the final name; the domain must be registered in a CBBS-controlled account.
- House-call travel beyond the advertised Matsulu fee is manually quoted by the owner for each request. Event travel and on-location service charges are also manually quoted.
- Swayphics drafts website copy; CBBS supplies factual information; both parties jointly approve content, prices, and workflows.
- Swayphics drafts legal policies for CBBS/client legal review and approval.
- Use licensed temporary images during development only. Replace them before launch with approved CBBS imagery or approved licensed launch imagery.

### Approved flyer pricing reference
The supplied CBBS flyer dated 11 December 2024 is the pricing reference and must not be silently repriced:

| Service | Flyer price |
|---|---:|
| Professional make-up | R200–R650 |
| Nails | R120–R220 |
| Mani & Pedi | R250 |
| Gel | R80 |
| Buff & Shine | R80 |
| Footscrub & Gel | R200 |
| Kiddies Gel | R50 |
| Microblading | R800 |
| Microshading | R1,000 |
| Combination | R1,300 |
| Individual eyelashes | R100–R350 |
| House call around Matsulu | R150 |

The flyer also specifies a 30% deposit for semi-permanent eyebrow services. The owner must confirm how this interacts with any later approved payment configuration before launch. Service durations and variants remain editable draft values until CBBS verifies them.

### Training, events, and payment operations
- Training catalogue starts from editable suggested templates; the owner can edit all course details.
- Starter kits/materials are included only in selected courses, with inclusion specified per course.
- Certificates of completion are available in printed and digital formats.
- Training deposit is owner-configurable per course/session as a fixed amount or percentage; event deposit is a percentage of the approved quotation.
- Training and event payments support gateway payment and configurable EFT/manual proof-of-payment review. Proof upload is not payment confirmation.
- Final balance is due seven calendar days before the scheduled training/event date. Reminders are sent 14 and 8 calendar days before that deadline. A missed deadline triggers immediate cancellation with no grace period, release of capacity/calendar allocations, and customer + owner notifications.
- Exact cutoff time for the seven-day deadline remains unresolved; use Africa/Johannesburg timezone once cutoff semantics are approved.

### Customer communications and integrations
- Plan for a new professional email address on the selected domain.
- Plan for the official WhatsApp Business Platform Cloud API, subject to business/number onboarding, template approval, customer opt-in, and confirmed messaging costs.
- Transactional WhatsApp consent is recorded separately from marketing consent.
- Customer notifications are intended through email and WhatsApp where the customer has supplied the relevant details and opted in.

### Loyalty and referrals — proposed settings require approval
- Loyalty earning uses a configurable points-per-rand model. Swayphics will propose a conservative initial rate and redemption value for joint approval; no points value is authorised yet.
- VIP status is determined by a configurable loyalty-points threshold and can be owner-overridden with an audit record.
- A referral qualifies only after the referred customer completes and pays for their first eligible beauty appointment.
- Swayphics will propose a capped voucher structure for joint approval. Do not activate referral rewards until values, expiry, minimum spend, and fraud rules are approved.

### Delivery and commercial arrangement
- Ongoing maintenance is assigned to Swayphics under a separate maintenance agreement.
- Infrastructure budget is flexible where reliability and security justify recurring cost. Provider recommendations must disclose recurring and usage-based charges.
- Release approach: complete all approved functionality before launch. Development remains phased with phase-level reviews and test gates.
- Final approval for content, pricing, and business workflows is joint between Swayphics and CBBS.


## 13. Architecture decision addendum — 2026-12-19

The following decisions supersede the earlier open-decision references for database region, payment deadline cutoff and preferred gateway:

- **Primary data region:** AWS Africa (Cape Town), `af-south-1`, using Amazon RDS for PostgreSQL as the selected architecture, with private networking and encryption. AWS account/provisioning and cost approval remain prerequisites. Core first-party data services should use this region where supported. This is a privacy and latency preference, not a claim that POPIA mandates local hosting; external processors still require a data-flow and transfer assessment.
- **Application hosting:** Next.js + TypeScript container on Amazon ECS with AWS Fargate in `af-south-1`; S3 private storage and Cognito in the same region are selected candidates, subject to TOTP/recovery proof-of-concept.
- **Payment provider:** Ozow Standard / One API is the preferred provider for implementation, subject to merchant onboarding, sandbox verification, live fee/settlement confirmation and controlled live testing. PayFast remains the fallback comparison.
- **Seven-day deadline cutoff:** due date is the scheduled training/event date minus 7 calendar days. Payment must clear by 23:59:59 Africa/Johannesburg on that due date. If the balance is still outstanding at 00:00:00 on the following calendar date, cancel immediately with zero grace period, release capacity/calendar allocations atomically, and notify customer and owner. The 14-day and 8-day pre-deadline reminders remain unchanged (21 and 15 days before the scheduled date).

These rules are now the technical baseline. No production resources or application code have been created. See `docs/ARCHITECTURE-AND-IMPLEMENTATION-PLAN.md` for implementation controls and references.


### Payment-provider comparison correction — 2026-12-19
A direct comparison of currently published Standard pricing changes the preferred integration from PayFast to **Ozow Standard / One API**. Ozow currently publishes 2.85% (R1 minimum) for local cards in its lowest volume band and 1.5% (R1 minimum) for several local bank-payment methods, with no monthly subscription/setup fee advertised and next-day settlement listed. PayFast remains the fallback. Confirm enabled rails, VAT treatment, settlement cutoffs, merchant eligibility and exact fees in writing before live activation. This supersedes the earlier PayFast preference.


## Client approval record — 2026-12-19

The user has explicitly approved the AWS Cape Town architecture and Ozow as the preferred payment provider for the next technical phase, subject to the documented cost and sandbox gates.

Approval authorises progressing to the gated technical preparation and proof-of-concept work. It does **not** authorise paid infrastructure provisioning, merchant activation, live payment processing, DNS/domain changes or production deployment. Those remain subject to the cost estimate, account/billing authority, sandbox verification and the relevant explicit operational approvals.
