# CBBS Phase 2l — Owner calendar-block RPCs

**Status:** Draft implementation on PR #25; disposable PostgreSQL CI pending.

## Purpose

Phase 2k correctly removed direct authenticated writes to calendar blocks. This phase restores the required owner capability through narrowly scoped database functions rather than reopening direct table writes.

## Added functions

- `cbbs_owner_create_calendar_block`: creates an active block after validating title, reason and interval.
- `cbbs_owner_update_calendar_block`: updates the block and active state.
- `cbbs_owner_delete_calendar_block`: deletes a block.

All three functions:
- Verify the caller is an owner.
- Run as SECURITY DEFINER with `search_path=pg_catalog`.
- Are executable by authenticated users only; the owner check is performed inside each function.
- Write an audit event.
- Continue to invoke the Phase 2j calendar-block trigger, which serializes writes against appointment/training confirmation and rejects overlap with reserved allocations.

## Scope

This supplies the database interface for future calendar-block management. It does not connect or deploy a dashboard UI, and it does not implement event booking acceptance, training schedule editing, or payment entry/verification.

No production migration or deployment has occurred.
