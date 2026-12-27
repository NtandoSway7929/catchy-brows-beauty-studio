# CBBS owner-managed customer account linking

**Status:** Draft implementation in PR #25. Not deployed.

## Customer-facing sequence

1. A customer creates an account from the CBBS account page using the email already recorded on their customer profile.
2. Supabase Auth sends its normal confirmation email. The customer must complete that verification.
3. The owner opens `/studio/customer-accounts` and signs in with the studio owner account.
4. The queue shows only existing customer records with exactly one verified Auth account matching the recorded email, case-insensitively and after trimming whitespace.
5. The owner chooses **Link verified account**. The database resolves the matching Auth user privately, locks the customer row, rechecks verification and uniqueness, then links it and writes an audit event.
6. Once linked, the customer can sign in and the customer-specific appointment read RPC returns only their own records.

## Security boundaries

- The browser submits only a CBBS customer record UUID. It never queries `auth.users`, receives an Auth user UUID, or uses an Auth admin key.
- The queue and linking RPCs require an authenticated owner. Both functions re-check the owner role inside the database; hiding the page is not treated as an authorization control.
- The matching Auth email must be verified. Missing or ambiguous matches are rejected.
- A customer account already linked to another CBBS customer record cannot be linked again.
- An already-linked customer record is excluded from the queue and repeated linking is rejected.
- Every successful link uses the existing `cbbs_owner_link_verified_customer_account` operation, which records `customer.account_linked` in the audit log.
- No direct table grants to the browser, customer invitation, password reset, or email-sending workflow is added.

## What the workflow does not do

It does not create a customer profile from a new Auth signup, merge duplicate customer records, change a customer's email address, or link records by phone number alone. A customer whose signup email differs from the existing customer record remains unlinked; this prevents an owner from accidentally granting another account access to the customer's booking history.

## Verification

The draft database test checks:

- one unique verified match is listed and linked;
- unverified and missing accounts are not eligible;
- multiple verified accounts with the same normalized email are rejected;
- an Auth identity already linked elsewhere is rejected;
- an already-linked customer cannot be linked again;
- non-owner and anonymous callers cannot view or use the owner functions.

Production use still depends on the full CBBS database migration set being reviewed and applied to the dedicated Supabase project, and the owner Auth account being provisioned securely.
