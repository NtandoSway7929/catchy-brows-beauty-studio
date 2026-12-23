# CBBS Phase 2i — Cross-midnight calendar serialization

**Status:** Forward-only migration and a genuine two-session regression test are on the Phase 2 draft branch. CI validation is pending. No hosted migration has been applied.

## Problem

The previous appointment confirmation RPC locked only the Johannesburg date on which the appointment started. Training confirmation locked the scheduled date. Two overlapping reservations that crossed midnight could therefore lock different dates and both pass their availability checks.

## Change

Migration `20261223180000_cbbs_cross_midnight_calendar_locking.sql` introduces the private helper `app_private.lock_calendar_interval(start,end)`.

- It converts the interval boundaries to `Africa/Johannesburg`.
- It locks every local calendar date intersected by the half-open interval `[start,end)`.
- It acquires locks in ascending date order, preventing reverse-order multi-date deadlocks.
- An interval ending exactly at midnight does not lock the following date; the implementation subtracts one PostgreSQL timestamp microsecond before determining the final occupied date.
- Appointment and training confirmation both call the helper before checking calendar conflicts.
- The helper is not executable by `anon` or `authenticated`; it is reached through the existing owner-only SECURITY DEFINER confirmation RPCs.

The lock namespace remains `cbbs-calendar:<Johannesburg date>`, preserving compatibility with the previous single-date lock convention for ordinary same-day reservations.

## Regression test

`phase2_calendar_midnight_concurrency.sh` creates two overlapping appointments:

- Reservation A: 23:30 to 00:30.
- Reservation B: 00:00 to 01:00 on the following Johannesburg date.

It confirms A in one PostgreSQL session while holding the transaction open, then attempts B in a second session. B must wait on the shared next-day lock, observe A's committed allocation, and fail with the expected availability conflict. The test verifies A remains confirmed and B remains requested.

The test is wired into the disposable PostgreSQL 17 workflow after the other stateful suites.

## Verification boundary

A successful disposable PostgreSQL CI run will establish the tested lock ordering and RPC behavior in that harness. It does not establish managed Supabase compatibility, frontend integration, or correctness of any calendar write path that bypasses these confirmation RPCs. Those paths must be inspected before release.

No production migration, application deployment, merge, or change to the hosted CBBS Supabase project is included.
