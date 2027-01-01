# CBBS data retention and deletion decision register

**Review date:** 29 December 2026  
**Scope:** CBBS application data, authentication, notifications, operational logs and backups  
**Status:** **DRAFT FOR RESPONSIBLE-PARTY APPROVAL — NO RETENTION PERIODS HAVE BEEN AUTHORISED**

This register maps the principal data sets visible in the current database migrations and backend source. It is a decision record, not a data deletion job or a legal retention schedule. It deliberately does not invent fixed retention periods. The CBBS responsible party must approve each period after checking applicable tax, accounting, consumer, contract, limitation and other recordkeeping duties with its accountant or legal adviser.

No production rows were deleted, updated or anonymised as part of this review. No migration, scheduled deletion job or provider lifecycle policy was added.

## 1. Legal rule and operating principle

POPIA section 14(1) says personal information must not be retained longer than necessary for the purpose for which it was collected or subsequently processed, subject to statutory exceptions for legal requirements, lawful business purposes, contract and consent. Section 14(3) also addresses records used to make decisions about a data subject: retain them for a legally prescribed period or, where none applies, long enough to afford the person a reasonable opportunity to request access. Under section 14(4)–(5), records must be destroyed/deleted or de-identified as soon as reasonably practicable once retention is no longer authorised, using a method that prevents intelligible reconstruction. Section 14(6) provides for restricted processing in specified circumstances, including where records must be held for proof although the original processing purpose has ended. [Official Act, section 14](https://www.dffe.gov.za/sites/default/files/legislations/popia04of2013_vol581no37067.pdf)

This means that:
- one blanket period for every table is inappropriate;
- a customer becoming inactive is not, by itself, proof that every related record can immediately be deleted;
- a legal/accounting hold must be recorded separately from ordinary operational use;
- information retained only as proof should be access-restricted and not reused for marketing or ordinary operations;
- deletion from the live database is not complete lifecycle deletion if copies remain in backups or provider systems.

## 2. Data-set inventory and retention decisions

**No period in the table below is approved yet.** “Decision required” means CBBS must record the approved event that starts the retention clock, the period, any legal exception, and the deletion/de-identification action.

| Data set / source | Personal or potentially identifying fields | Current technical behaviour | Decision required |
|---|---|---|---|
| Customer profile — public.customers | Full name, email, phone, linked Auth user ID, customer status, transactional preferences and marketing-consent timestamps | Profile can be marked active, inactive or archived. Owner update workflow records changed field names, not previous contact values. No general timed customer purge was identified in the reviewed migrations. | Define end of customer relationship, inactive/archived transition rules, last-service/enquiry triggers, and whether contact data is deleted, de-identified or restricted while linked business records remain. |
| Customer identity — Supabase auth.users, identities, factors and sessions | Login email, user identifier, password verifier, MFA factor material and session/refresh-token data | Managed Supabase Auth stores identity/session records. No CBBS Auth users are currently provisioned. Owner registration is not enabled. | Define account closure, session revocation, factor removal and identity deletion triggers. Coordinate Auth deletion with linked customer, audit and business records; deleting a user alone must not be treated as a substitute for revoking sessions. |
| Appointment requests and service delivery — public.appointments, public.appointment_items | Customer link; requested/confirmed/cancelled/completed times; house-call address; customer message; owner response; reviewer identity; service and price snapshots | Owner review and lifecycle status are retained in database records. Appointment items cascade with an appointment, but the customer link uses restrictive deletion. No timed appointment purge was identified in the reviewed table definition. | Decide separate periods for abandoned/declined requests and completed/cancelled appointments. Check decision-access obligations, service disputes and any financial record dependency before deletion. Define when a house-call address and free-text message cease to be necessary. |
| Training — public.training_enrolments, public.training_sessions, public.training_programmes | Customer link, enrolment state, seat count, customer message, owner response, cancellation reason, programme/session attendance and payment deadline | The application records enrolment decisions, capacity, completion/cancellation and deadlines. No timed purge for enrolment records was identified in the reviewed migration. | Decide periods for unsuccessful enquiries, cancelled enrolments, completed training, attendance/completion evidence and certificate records. Separate public programme catalogue information from participant data. |
| Event enquiries, quotes and bookings — public.event_enquiries, public.event_quotes, public.event_quote_items, public.event_bookings, public.event_booking_items | Customer link, event type/date, venue name/address, group size, requested services, customer message, quote terms, customer response note and booking/cancellation history | Quote links have expiry/revocation checks. Expiry of a quote link limits access; it does not itself delete the quote, enquiry or customer information. No general timed purge for these business records was identified in the reviewed migrations. | Define separate periods for unaccepted/declined/expired enquiries and quotes, and confirmed/cancelled/completed event bookings. Determine when venue addresses, free-text notes and quote terms may be removed or de-identified. |
| Payment and accounting evidence — public.payment_obligations, public.payment_transactions, public.payment_allocations, public.payment_checkout_attempts, public.payment_provider_events | Amounts, payment method/status, provider and transaction references, checkout/session references, timestamps, verification actor, failure codes, allocation evidence, metadata and obligation links | Payment allocation evidence is protected by restrictive foreign keys and immutability controls. Provider-event inbox stores event identity and a SHA-256 payload digest rather than the raw provider payload. Checkout attempts store references and expiry metadata, not card data. | Obtain accountant/legal adviser approval for periods covering accounting, tax, refunds, chargebacks and contractual disputes. Preserve required evidence while restricting access and removing unnecessary contact fields. Review payment transaction metadata before any provider is activated to ensure no unnecessary personal data or raw payload is stored. |
| Audit history — public.audit_events and customer audit projections | Actor Auth ID, action, entity type/ID, timestamps, correlation ID and action-specific JSON details | audit_events is append-only; its trigger prevents update/delete. Customer profile audit records whitelisted changed-field names and status transitions, not old email/phone values. Customer entity IDs can remain linkable even where the profile is changed. | Set a distinct audit retention period and permitted access purpose. Decide how to retain necessary proof while removing or de-identifying direct and indirect identifiers when no longer authorised. Do not weaken append-only protections without an approved replacement evidence design. |
| Direct-marketing consent evidence — public.customer_consent_events | Customer ID, channel, purpose, grant/withdrawal decision, privacy-notice version, source, recording user ID and timestamp | Append-only by trigger; customer foreign key uses ON DELETE RESTRICT. The event records choices for direct marketing only; it is not itself a delivery suppression mechanism. | Determine how long proof of consent/withdrawal is needed and how the customer’s right to deletion is handled after marketing ends. A withdrawal must remain effective immediately. Design a legally reviewed minimal-proof/de-identification method before enabling self-service deletion; do not silently delete or mutate append-only consent evidence. |
| Notification outbox and attempts — public.notification_outbox, public.notification_attempts | Recipient name/email/phone, customer ID, event type, JSON message payload, status, provider reference, error code, delivery/attempt timestamps | Outbox can contain identifiable destination data and message content. The owner expiry action can cancel eligible pending/failed external messages at least 24 hours old when no provider handoff is authorised. It changes state to cancelled; it does **not** delete or redact recipient fields or payload. Sent and processing rows are not eligible for this expiry action. | Set short operational retention for message payloads and delivery troubleshooting, separately from business records. Define how and when recipient fields and payloads are redacted after dispatch/expiry, while preserving only necessary provider reference and delivery evidence. |
| Provider delivery events — public.notification_delivery_events | Notification ID, provider event identity/status/time and limited delivery metadata | The Resend reconciliation design avoids recipient address, subject, message body and raw webhook payload in the CBBS event ledger. The webhook and dispatcher are deployed, but dispatch remains disabled; live checks on 1 January 2027 found zero event rows. No CBBS deletion schedule was identified. Resend separately states that message content, delivery logs, webhook payloads and account records are stored in the United States, with email/log data retained for 30 days on standard plans. | Define a minimal troubleshooting/anti-duplication period for CBBS ledger events, then purge or de-identify them while preserving only necessary evidence. Record and periodically recheck Resend's separate US-side retention and deletion terms. |
| Owner internal notifications and summaries | Event/notification summaries, entity IDs, dates and operational activity counts | Internal notification channel and daily/weekly summary flows are separate from external customer delivery. Some summary rows may refer to customer or business event identifiers. | Set operational retention for internal inbox items and summary history. Avoid retaining full customer details in summary payloads when counts or identifiers are sufficient. |
| Public intake rate-limit state — app_private.cbbs_public_event_enquiry_rate_limits, app_private.cbbs_public_event_quote_rate_limits | Pseudonymous request fingerprint, rate window/count and update timestamp | The reviewed public event enquiry and quote functions delete rows whose updated_at is older than 24 hours when those functions run. This is traffic-triggered cleanup, not a guaranteed daily purge. | Confirm fingerprint construction and data minimisation, then decide whether the 24-hour TTL remains proportionate. Add monitored scheduled cleanup only after the scheduler and legal gates are approved. |
| Session and authentication rate-limit state — proposed Worker Durable Objects | Encrypted Supabase access/refresh tokens in session storage; pseudonymous HMAC keys, counters and timestamps for rate limits | Source config uses EU-jurisdiction Durable Objects. Session alarm source defaults to a 30-minute idle timeout and 12-hour absolute lifetime. These are code defaults only; the Worker is not deployed. | Approve session lifetime, revocation and key recovery; verify deletion alarms in a deployed environment. Set and test an independent expiry rule for rate-limit rows. Do not treat undeployed source defaults as an operational retention control. |
| Database and Storage backups — proposed private CBBS R2 bucket | Encrypted database archives may contain all database/Auth categories; encrypted object copies may contain uploaded personal information | Backup workflow remains disabled. No live backup export/upload or restore rehearsal is verified. No R2 lifecycle/retention policy is configured. | Approve backup frequency, rotation, snapshot retention, deletion propagation, legal holds and key destruction. Confirm how an individual deletion request is reflected in future backups and when prior snapshots expire. |
| Vendor/platform operational records | Account/contact details, support tickets, IP/technical logs, request metadata, usage/telemetry, email delivery records and security events | Supabase and Cloudflare contracts describe some operational data and logging outside the project’s selected data region. GitHub Pages and other providers may retain separate service logs. Resend states that message content, delivery logs, webhook payloads and account records are stored in the United States; its Free, Pro and Scale plans retain email and log data for 30 days. The account-copy DPA separately says customer/user data is processed while the Agreement is active and deleted within 90 days after account termination. These statements have different scopes; the DPA does not set separate periods here for each email, delivery log or webhook payload. The customer fields in the downloaded DPA are blank, so the account acceptance record and customer identity remain to be verified. | Obtain current vendor retention schedules and deletion terms. Confirm how the 30-day plan-level email/log schedule interacts with the DPA's 90-day account-termination deletion, and whether webhook payloads, backups and controller-side account/usage data have different schedules. Record categories/locations, support access, subprocessors, incident notice times, backup deletion and legal-retention exceptions. Do not assume deleting a CBBS database row deletes a vendor log. |

## 3. Existing expiry behaviour is not a complete retention programme

The following controls were found in the reviewed source and must not be mistaken for whole-record deletion:

1. **Event intake rate limits:** stale request-fingerprint rows older than 24 hours are deleted when the event enquiry or quote rate-limit function is invoked. This is opportunistic cleanup; it is not a scheduled purge.
2. **Quote acceptance links:** a quote token is rejected after its expiry or revocation check. That does not erase the token row, quote, enquiry or customer record.
3. **Notification backlog:** owner expiry marks certain stale, unhanded-off pending/failed email/WhatsApp rows as cancelled once at least 24 hours old. It preserves the row, recipient fields, message payload and audit evidence.
4. **Session broker source:** session alarms are designed to expire encrypted session state after idle/absolute deadlines. The Worker is not deployed, so these are not active production controls.
5. **Backups:** no R2 retention/lifecycle policy or successful restore/delete rehearsal is recorded. Encryption alone does not set an expiry date.

No new automated deletion, database schedule, R2 lifecycle rule or vendor deletion request has been configured by this review.

## 4. High-priority technical design issues before implementing deletion

### 4.1 Linked and append-only records

The current schema intentionally protects evidence and relationships:
- customer_consent_events.customer_id references customers.id with ON DELETE RESTRICT, and a trigger blocks updates/deletes from the consent evidence table.
- audit_events is append-only. Its entity_id is not a foreign key, so customer-related entity IDs may remain in the audit history after the customer record changes or is deleted through another authorised path.
- Appointments, training enrolments, event enquiries/bookings and payment evidence use restrictive relationships in several places to preserve business integrity.

A general “delete customer” operation would therefore fail or risk destroying required evidence if implemented as a cascade. Before offering erasure, define a controlled workflow that:
1. verifies the request and identity;
2. identifies all linked records across operational, financial, audit, consent, notification, Auth, Storage and provider systems;
3. checks statutory duties, contractual needs, disputes and legal holds;
4. restricts ordinary processing while a permitted proof/hold record is retained;
5. deletes or irreversibly de-identifies records when the retention authority ends;
6. records the action without duplicating the personal information being removed; and
7. tracks backup and vendor deletion/expiry separately.

### 4.2 Consent withdrawal is not the same as data deletion

A withdrawal of direct-marketing consent must update suppression/enforcement immediately through the consent workflow. It must not wait for a general customer-record retention or deletion process. Consent evidence should retain only what CBBS can lawfully justify as necessary proof, for the approved period, with restricted access. Do not retain contact information in the evidence record simply because a notification or consent event once existed.

### 4.3 Backup expiry and restores

Once live backups exist, the retention process must address:
- deletion from the active database and Storage;
- snapshots that already contain the removed data;
- expiry of those snapshots under the approved lifecycle;
- restore procedures that re-apply deletions or a deletion ledger before the restored system is returned to service;
- key separation and destruction only after the approved backup recovery period ends; and
- vendor-side retention of support/log/telemetry records.

A database deletion request must not be represented as fully completed until these copies have been considered and the responsible party can explain any limited lawful retention that remains.

## 5. Approval worksheet

The following decisions must be recorded by the CBBS responsible party and, where relevant, reviewed by an accountant or legal adviser. This worksheet intentionally leaves the periods blank until the applicable recordkeeping duties and purposes have been checked.

| Decision | Required approval |
|---|---|
| Customer profile retention trigger and period | CBBS owner / responsible party |
| Appointment, training and event record periods | CBBS owner, with legal review of decision/access and dispute needs |
| Payment, refund and accounting record periods | CBBS owner and accountant |
| Audit and consent evidence periods | CBBS owner / Information Officer, with legal review |
| Notification payload and delivery evidence periods | CBBS owner / Information Officer |
| Auth identity, session and MFA deletion process | CBBS owner plus security review |
| Backup frequency, rotation, expiry and deletion propagation | CBBS owner plus recovery/security review |
| Supabase, Cloudflare, GitHub and future-provider deletion terms | CBBS owner / Information Officer |
| Legal hold authority, review cadence and release process | CBBS owner / legal adviser |

For each data set, the approved schedule should record: **purpose; data fields; system/vendor; lawful basis; start event; retention duration; exception/hold rule; deletion or de-identification method; access restriction; responsible person; verification evidence; and schedule review date.**

## 6. Immediate actions

1. Do not add a generic cascade delete or hard-delete RPC for customer records.
2. Do not change the append-only audit or consent-event controls to make deletion easier.
3. Review notification payload construction and storage before turning on Brevo/WhatsApp; the current stale-backlog cancellation action is not a purge.
4. Confirm the accounting/tax retention requirements for payment and transaction evidence before assigning periods.
5. Agree and publish a retention schedule and privacy notice before live customer data is collected.
6. Only after approval, implement data-subject request, deletion/de-identification, backup-expiry and provider-deletion workflows as separately tested changes.

## 7. Sources and implementation evidence

### Legal source
- Protection of Personal Information Act 4 of 2013, section 14 (Retention and restriction of records), official South African government publication: https://www.dffe.gov.za/sites/default/files/legislations/popia04of2013_vol581no37067.pdf
- Information Regulator, POPIA guidance and FAQs: https://inforegulator.org.za/popia/

### Repository evidence reviewed
- supabase/migrations/20261221180000_cbbs_database_foundation.sql — customer, appointment, training, event, payment, calendar, audit and notification tables.
- supabase/migrations/20261223210000_cbbs_payment_provider_event_inbox.sql — minimised provider event inbox and payload digest.
- supabase/migrations/20261224010000_cbbs_payment_checkout_attempts.sql — hosted-checkout references and expiry field.
- supabase/migrations/20261224060000_cbbs_notification_outbox_leases.sql — outbox records, payload, recipients and attempt history.
- supabase/migrations/20261227183000_cbbs_owner_customer_profile_updates.sql and 20261227190000_cbbs_owner_customer_audit_history.sql — profile changes and privacy-conscious audit projection.
- supabase/migrations/20261227194500_cbbs_customer_marketing_consent_evidence.sql — append-only consent evidence.
- supabase/migrations/20261227200000_cbbs_notification_marketing_consent_enforcement.sql — customer consent checks for external channel dispatch.
- supabase/migrations/20261228220000_cbbs_event_enquiry_workflow.sql and 20261228230000_cbbs_event_quote_acceptance_and_owner_booking.sql — event and quote records, token checks and rate-limit cleanup.
- supabase/migrations/20261228234000_cbbs_brevo_delivery_reconciliation.sql — minimised provider delivery events.
- supabase/migrations/20261228235000_cbbs_owner_notification_backlog_review.sql — audited cancellation of stale unhanded-off notifications.
- workers/cbbs-session-broker/README.md and src/index.ts — proposed session and rate-limit storage/expiry controls; source only, not deployed.

**Decision:** No retention periods are approved by this document. The retention register remains an open production release gate until CBBS approves the schedule and the corresponding deletion/recovery controls are implemented and tested.
