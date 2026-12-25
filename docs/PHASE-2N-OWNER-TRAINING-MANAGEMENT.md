# CBBS Phase 2n — Owner-managed training programmes and sessions

**Status:** Implemented on the Phase 2 reconciliation branch; disposable PostgreSQL 17 CI is pending. Not applied to Supabase.
**Migration:** `20261223200000_cbbs_owner_training_management_rpcs.sql`

## Owner operations

All four functions are `SECURITY DEFINER`, pin `search_path` to `pg_catalog`, check `app_private.is_owner()`, and are executable by `authenticated` only. Direct authenticated table writes remain revoked.

| Function | Purpose |
|---|---|
| `cbbs_owner_create_training_programme(...)` | Create a programme with description, requirements, materials, starter kit, certificate, fee and publication/active state. |
| `cbbs_owner_update_training_programme(...)` | Update those catalogue fields and record publication, activity and fee changes. |
| `cbbs_owner_create_training_session(...)` | Create a draft or scheduled session with date, optional paired start/end times, capacity and optional session fee. |
| `cbbs_owner_update_training_session(...)` | Update session details and status with enrolment safeguards. |

Fees use ZAR and must be non-negative. Session fee overrides programme fee; the existing confirmation workflow snapshots the payable amount into a payment obligation.

## Commitment safeguards

- A session's start and end timestamps must both be supplied or both omitted; end must follow start.
- If timestamps are supplied, their Johannesburg local date must match `scheduled_date`.
- Capacity cannot be reduced below the sum of seats in confirmed enrolments.
- Date/time changes are rejected while any confirmed enrolment exists. This avoids silently invalidating calendar allocations, learner commitments and payment deadlines.
- A session with confirmed enrolments cannot be cancelled.
- A session cannot be marked completed before its scheduled end.
- A programme must be active before a new session can be scheduled.
- Every create/update operation appends an audit event.
- Non-owners are rejected even though the functions use privileged execution.

## Deliberately deferred

Rescheduling confirmed learners requires a separate workflow to obtain owner approval, coordinate customer communication, preserve payment obligations and safely update calendar allocations. This migration does not modify Google Calendar events or automatically reconcile external calendar state.

## Verification

The disposable PostgreSQL test covers non-owner rejection, programme create/update, session creation, capacity reduction rejection, confirmed-session reschedule/cancellation rejection, safe fee/capacity updates and audit records. The test is included in the PostgreSQL 17 GitHub Actions workflow and the functions are added to the explicit SECURITY DEFINER allowlist.

Disposable CI does not establish managed Supabase compatibility. No hosted migration, owner bootstrap, production data change, or deployment has occurred.
