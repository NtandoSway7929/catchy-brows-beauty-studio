# CBBS owner customer directory and appointment history

**Status:** Draft implementation in PR #25. Not deployed.

## Owner workflow

The studio owner opens `/studio/customers` and signs in with the existing owner account. The screen searches existing CBBS customer records by name, email or phone. Phone searches ignore spaces and punctuation, so a customer can be found using the digits alone. Search returns up to 50 matching records and shows the customer status, account-link status, appointment count and latest requested appointment date.

Selecting a customer loads that customer's appointment history, up to 100 records. History includes:

- Appointment status and requested start/end window.
- Studio or house-call location and recorded address.
- Customer message and owner response.
- Original service name, quantity and price snapshots.
- Confirmation and completion timestamps, where present.

The customer account linking workflow remains separate at `/studio/customer-accounts`. The directory links to it and identifies guest records versus linked accounts.

Selecting a customer also opens a read-only possible-match review. It checks for other records with an exact normalised email match (trimmed and case-insensitive) or phone match (punctuation and spacing removed). The screen explains the matched field and shows each candidate's current status, account-link state and appointment count. These are review candidates, not confirmed duplicates: relatives can share an email address or phone number. The screen does not merge, relink or alter any record.

Selecting a customer also opens a direct-marketing evidence panel. It displays the newest recorded email and WhatsApp decision and lets the owner append a customer grant or withdrawal with its source and, for a grant, the privacy-notice version. Transactional service messages are kept separate. Older consent timestamps are not silently converted into verified choices because they lack the source and notice-version evidence.

Selecting a customer also opens an owner-managed profile form. The owner can correct the customer's name, contact details and status (active, inactive or archived). The database validates every value and records an audit event for each actual change. Audit details list changed field names and any status transition, not raw email addresses or phone numbers.

Email is read-only for a customer whose account is already linked. The link is based on a verified Auth email; changing the customer email alone could break the match used for account access. Those customers can still have their name, phone number and status updated. A future email change must use a separate verified account-email workflow.

## Data access and privacy boundaries

The frontend does not query the `customers`, `appointments` or `appointment_items` tables directly. It uses seven owner-only database functions:

- `cbbs_owner_search_customers(text, integer)`
- `cbbs_owner_customer_appointment_history(uuid, integer)`
- `cbbs_owner_customer_audit_history(uuid,integer)`
- `cbbs_owner_customer_possible_matches(uuid,integer)`
- `cbbs_owner_customer_consent_history(uuid,integer)`
- `cbbs_owner_record_customer_marketing_consent(uuid,text,text,text,text)`
- `cbbs_owner_update_customer_profile(uuid,text,text,text,text)`

All owner operations run as SECURITY DEFINER with a pinned `pg_catalog` search path, check `app_private.is_owner()` at execution time, and grant execution only to the authenticated API role. Anonymous callers are denied at the function privilege boundary. A signed-in customer who is not an owner is rejected inside the database function.

Profile updates use `cbbs_owner_update_customer_profile(uuid,text,text,text,text)`. It locks the customer row during validation and update, changes only name/email/phone/status, preserves legacy consent and Auth linkage fields, and writes its audit event in the same database transaction. Direct-marketing choices are recorded separately in the append-only consent evidence ledger.

The customer activity timeline uses `cbbs_owner_customer_audit_history(uuid,integer)`. It returns only profile-change field names, valid status transitions and the verified-email account-link method. It deliberately does not return raw `audit_events.details`, contact values, actor IDs or Auth user IDs. The UI shows the newest 50 matching events.

The functions return customer profile fields and service/price snapshots required for studio operations. They do not expose Auth user IDs, payment transactions, payment credentials or raw audit data. The profile update RPC does not permit customer deletion, duplicate merging, consent edits or direct Auth-account changes.

Search input is limited to 120 characters. The UI requests 50 customer rows, at most 100 appointment-history rows, 50 audit events and at most 20 possible-match candidates; the database caps possible-match requests at 25.

## What this does not do

The directory now supports limited customer profile edits alongside read-only appointment history. It does not provide customer deletion, duplicate merging, automatic duplicate resolution, loyalty administration, payment reconciliation, receipts or refunds. It does not add direct table access to the browser. Changing customer status does not delete prior appointments or automatically cancel existing bookings.

## Verification

The database tests cover name/email/phone searches, appointment counts, service price snapshots, profile validation, linked-account email protection, preservation of legacy consent values, append-only direct-marketing consent evidence, source/notice-version validation, privacy-conscious audit records and timeline projection, possible-match normalisation and candidate reasons, result limits, and rejection of anonymous and non-owner calls. The schema privilege test explicitly allowlists the owner update RPC for authenticated execution and ensures it is not executable by anonymous users.

The static website verification checks formatting and GitHub Pages export.

Production remains gated on review and application of the draft migration set to the separate CBBS Supabase project. No production database or website change is part of this source update.


## Direct-marketing consent evidence

The migration `20261227194500_cbbs_customer_marketing_consent_evidence.sql` introduces `public.customer_consent_events`. Each event records one customer, one channel (`email` or `whatsapp`), the fixed purpose (`direct_marketing`), the decision (`granted` or `withdrawn`), the source, the privacy-notice version for a grant, the owner account that recorded it, and the database recording timestamp.

The ledger is append-only. Customer and API roles have no direct table privileges; the owner uses narrowly scoped SECURITY DEFINER RPCs with owner checks. A minimal audit event is written in the same transaction and excludes customer contact values, message contents and Auth identifiers. The owner history RPC returns only the consent fields needed for the directory and caps the result at 100.

The evidence panel does not change the legacy `email_transactional_enabled`, `whatsapp_transactional_consent_at`, `email_marketing_consent_at` or `whatsapp_marketing_consent_at` fields. Historical timestamps without notice/source evidence are not treated as verified grants in this new ledger. The panel records evidence only: the notification outbox worker has not yet been changed to consult it, and no marketing send/suppression behaviour is claimed.

Before marketing messages are enabled, CBBS still needs an approved privacy notice and lawful-purpose review, a documented source/retention policy, customer-facing capture and withdrawal routes, dispatch-time preference enforcement, and tests for queued-message suppression and withdrawal races. This implementation is a technical evidence foundation, not a POPIA compliance determination.
