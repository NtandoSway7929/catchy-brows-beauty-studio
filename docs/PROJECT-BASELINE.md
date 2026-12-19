# Catchy Brows Beauty Studio — Project Baseline

**Document status:** Working implementation baseline  
**Project owner:** Catchy Brows Beauty Studio  
**Delivery partner:** Swayphics  
**Last reconciled:** 2026-12-19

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

Use a hybrid enquiry and owner-managed enrolment process. Customers submit training enquiries online; the owner approves and manages enrolment, scheduling, and payment records in the dashboard. Online payments and balance tracking are required. Do not implement fully automated customer self-service enrolment at launch.

### Events

Use a hybrid enquiry and owner-managed booking process. Customers submit event details and preferences; the owner reviews, quotes, confirms, and manages payment records through the dashboard. Do not implement fully automated customer self-service event booking at launch.

### Final payment deadline — confirmed rule

The final payment deadline for training enrolments and confirmed event bookings is **7 calendar days before the scheduled training/event date**. If the required balance remains outstanding after that deadline, cancellation occurs immediately with **zero grace period**. Release the reserved capacity and calendar allocations, and notify both the customer and owner. Preserve the owner-managed workflow and payment tracking.

A reminder before the deadline is required in principle, but its exact timing remains to be specified. Any configurable deposit or payment schedule must preserve the confirmed seven-day final-payment rule unless the client explicitly approves a change.

Training and event payments are online only. Cash is not accepted for these bookings.

## 5. Calendar and availability

- Provide an internal admin calendar for appointments, blocked periods, promotions, training dates, and events.
- Support day, week, and month views.
- Google Calendar synchronisation is excluded at launch.
- No fixed advance-booking window; future requests are subject to availability and owner approval.

## 6. Payments and notifications

- Online payment is offered after owner approval.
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
- VIP classification is loyalty-based and owner-overridable. The exact qualification threshold is unresolved.
- Award loyalty points only for eligible appointments that are both completed and paid.
- Allow the owner to configure points per rand, reward thresholds/value, expiry, and programme enablement.
- Initial loyalty expiry is 12 months and must be owner-configurable. Customers can view points and expiry dates.
- Allow redemption during booking; deduct points only when the required booking/payment conditions are met.
- Notify customers when points are earned, redeemed, or nearing/at expiry.
- Manual loyalty adjustments require a reason and audit entry.
- Referral programme is limited to registered users and supports unique codes/links, points/vouchers, configurable rewards and qualification, CRM tracking, fraud controls, and independent pause/resume.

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
5. Exact timing and content of pre-deadline training/event payment reminders.
6. VIP qualification threshold and override semantics.
7. Loyalty earning rate, reward thresholds/values, redemption conditions, and expiry notification timing.
8. Referral reward values, qualification conditions, and fraud-control policy.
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
