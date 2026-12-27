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

## Data access and privacy boundaries

The frontend does not query the `customers`, `appointments` or `appointment_items` tables directly. It calls two owner-only database functions:

- `cbbs_owner_search_customers(text, integer)`
- `cbbs_owner_customer_appointment_history(uuid, integer)`

Both functions run as SECURITY DEFINER with a pinned `pg_catalog` search path, check `app_private.is_owner()` at execution time, and grant execution only to the authenticated API role. Anonymous callers are denied at the function privilege boundary. A signed-in customer who is not an owner is rejected inside the database function.

The functions return customer profile fields and service/price snapshots required for studio operations. They do not expose Auth user IDs, payment transactions, payment credentials or raw audit data. They do not allow editing or deleting customer details.

Search input is limited to 120 characters and a caller cannot request more than 100 rows. The UI requests 50 customer rows and at most 100 history rows.

## What this does not do

This is a read-only directory. It does not provide customer profile edits, duplicate merging, marketing consent changes, loyalty administration, payment reconciliation, receipts or refunds. It does not add direct table access to the browser.

## Verification

The database test covers name/email/phone searches, appointment counts, service price snapshots, result limits, and rejection of anonymous and non-owner calls. The schema privilege test also ensures these SECURITY DEFINER functions are explicitly allowlisted for authenticated owner use and are not executable by anonymous users.

The static website verification checks formatting and GitHub Pages export.

Production remains gated on review and application of the draft migration set to the separate CBBS Supabase project. No production database or website change is part of this source update.
