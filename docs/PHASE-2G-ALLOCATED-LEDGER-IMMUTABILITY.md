# CBBS Phase 2g — Allocated ledger immutability

**Status:** Implemented on the Phase 2 draft branch; disposable CI validation pending. Not applied to Supabase.

This migration closes a source-level integrity gap in the Phase 2b ledger protections.

## Behaviour

Once any allocation references a payment transaction, its payment method, provider identity/reference, amount, currency, status, provider completion timestamp, receipt timestamp, verification timestamp/actor, failure reason, metadata and creation timestamp are immutable.

Once any allocation references a payment obligation, its parent booking reference, obligation type, description, required amount, currency, due date, creation timestamp and creator are immutable.

The existing update triggers are replaced with row-wide update triggers so a caller cannot bypass the checks by updating a field that was not previously listed in the trigger's `UPDATE OF` clause. The update of operational `updated_at` on a payment transaction remains permitted because it is not payment evidence.

This intentionally blocks silent edits after money has been allocated. A future correction/refund feature must use a separately reviewed reversal/correction ledger and append-only audit trail; it must not mutate the original evidence.

## Concurrency note

The trigger checks the allocation table while the target payment/obligation row is being updated. The allocation validation trigger already locks the payment row and obligation row with `FOR UPDATE` before inserting an allocation. This gives the two operations a common row-lock boundary for this immutability rule. It does **not** resolve the separate parent-booking/payment-deadline worker race; that remains outstanding and requires a multi-session test.

## Verification

A new SQL regression test attempts to mutate each material payment evidence field and the obligation parent/type/description/amount/deadline after allocation. The GitHub Actions workflow runs it after the existing allocation tests. The result must be green before this change can be considered validated.

This does not implement provider payment intents or webhooks, does not address late webhook arrival, and does not authorize production migration or deployment.
