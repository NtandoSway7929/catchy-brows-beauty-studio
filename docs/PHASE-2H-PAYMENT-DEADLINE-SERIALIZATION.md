# CBBS Phase 2h — Payment allocation and deadline serialization

**Status:** Implemented on the Phase 2 draft branch; CI validation pending. Not applied to Supabase.

The payment-allocation trigger now locks the payment transaction, then its obligation, then the associated training enrolment or event booking. It verifies that a training/event parent is still confirmed before permitting allocation.

The deadline worker already locks the same training/event parent row before reading the allocated ledger and deciding whether to cancel. This creates a shared serialization point:
- If allocation obtains the parent lock first, the deadline worker waits or skips the locked row and subsequently evaluates the committed allocation.
- If the deadline worker obtains the parent lock first and cancels, the allocation waits, sees the committed cancelled status, and is rejected.

This is intended to close the uncoordinated allocation-vs-deadline status race for training and event obligations at the database row-lock level. It does not solve late provider webhooks arriving after cancellation, and it does not prove correctness under every isolation level or multi-session interleaving. A true concurrent-session CI test remains required before this is considered fully verified.

The migration preserves the existing payment -> obligation lock order and adds the parent booking lock last. The worker only locks the parent row and reads ledger rows, avoiding an inverse payment/obligation lock order in this path.

No production migration, application deployment or merge has occurred.
