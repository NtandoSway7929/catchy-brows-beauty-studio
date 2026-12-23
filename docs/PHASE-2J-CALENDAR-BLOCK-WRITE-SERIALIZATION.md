# CBBS Phase 2j — Calendar-block write serialization

**Status:** Draft implementation on PR #25. Disposable PostgreSQL CI pending.
**Migration:** `20261223183000_cbbs_calendar_block_write_serialization.sql`

## Problem

Appointment and training confirmation acquire Johannesburg date advisory locks before checking active calendar blocks. Calendar-block writes previously did not acquire those locks. A block could therefore be inserted or moved concurrently with a confirmation, allowing both transactions to commit despite the conflict.

## Change

A private `BEFORE INSERT OR UPDATE OR DELETE` trigger now serializes active calendar-block changes using the same `cbbs-calendar:<Johannesburg date>` lock namespace.

- Inserting an active block locks its occupied dates.
- Deactivating or deleting an active block locks its former dates.
- Moving an active block locks the bounding interval spanning its old and new ranges. This is deliberately conservative and locks dates in ascending order, avoiding lock-order inversions.
- Activating or editing a block is rejected if it overlaps an existing reserved calendar allocation.
- The trigger helper is not executable by `anon` or `authenticated`; it runs as a trigger under its fixed-search-path security-definer function.

## Regression coverage

The two-session script exercises both race orderings across Johannesburg midnight:

1. Block insertion wins the lock; subsequent appointment confirmation waits and rejects the overlap.
2. Appointment confirmation wins the lock; subsequent block insertion waits and rejects the existing reservation.

The CI workflow runs this script after the other stateful concurrency suites.

## Scope and limitations

This closes the calendar-block-versus-confirmation race for writes performed through PostgreSQL triggers. It does not implement event quote acceptance or event calendar allocation. It does not yet establish managed Supabase compatibility. No production migration or application deployment has occurred.
