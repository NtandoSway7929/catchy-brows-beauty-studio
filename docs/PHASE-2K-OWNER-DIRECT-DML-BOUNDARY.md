# CBBS Phase 2k — Restrict direct owner writes to critical records

**Status:** Draft implementation on PR #25; disposable PostgreSQL CI pending.
**Migration:** `20261223190000_cbbs_owner_direct_dml_boundary.sql`

## Why this is necessary

The foundation initially grants authenticated users broad table DML (insert, update and delete) and relies on owner-only RLS policies. That means an owner session could directly change a confirmed appointment's requested time without updating its calendar allocation, or mutate payment/calendar ledgers without using their controlled workflows.

The current public frontend has no Supabase write integration: enquiry forms use the existing contact flow and the account screen is a preview. The existing owner workflows are database RPCs, so there are no current frontend direct-write calls to preserve.

## Change

Authenticated users retain SELECT access, subject to existing RLS, but lose direct INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES and TRIGGER privileges on:

- appointments
- training enrolments and sessions
- event bookings
- calendar blocks and allocations
- payment obligations, transactions and allocations

The existing owner-checked SECURITY DEFINER RPCs continue to perform their controlled writes. `service_role` retains server-side privileges.

## Deliberate capability boundary

This temporarily makes the above tables read-only to authenticated sessions until each required owner/customer action has a reviewed RPC. In particular, calendar-block management, training schedule edits, event quote acceptance/booking creation, manual cash payment recording and payment verification need dedicated RPCs before their UI workflows are connected.

This is intentional fail-closed behavior, not a completed owner dashboard. Do not restore direct DML as a workaround.

## Regression coverage

The new privilege test verifies that authenticated retains SELECT but has no direct write/DDL privileges on the protected tables, while `service_role` retains server-side DML. Existing owner RPC execution checks remain in the privilege-boundary suite.

No production migration or application deployment has occurred.
