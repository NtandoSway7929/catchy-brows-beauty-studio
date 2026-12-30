-- CBBS Phase 2k: prevent direct authenticated writes to critical booking, calendar and payment ledgers.
-- Controlled SECURITY DEFINER owner RPCs remain the only current write path for these records.
begin;

do $$
declare
  v_table text;
begin
  foreach v_table in array array[
    'appointments',
    'training_enrolments',
    'training_sessions',
    'event_bookings',
    'calendar_blocks',
    'calendar_allocations',
    'payment_obligations',
    'payment_transactions',
    'payment_allocations'
  ] loop
    execute format('revoke insert, update, delete, truncate, references, trigger on public.%I from authenticated', v_table);
    execute format('grant select on public.%I to authenticated', v_table);
  end loop;
end $$;

commit;
