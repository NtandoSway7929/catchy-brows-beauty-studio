-- Authenticated owners may read critical operational records but cannot mutate them directly.
-- Writes must pass through explicitly granted, owner-checked SECURITY DEFINER RPCs.

do $$
declare
  v_table text;
  v_tables text[] := array[
    'appointments',
    'training_enrolments',
    'training_sessions',
    'event_bookings',
    'calendar_blocks',
    'calendar_allocations',
    'payment_obligations',
    'payment_transactions',
    'payment_allocations'
  ];
begin
  foreach v_table in array v_tables loop
    if has_table_privilege('authenticated', format('public.%I',v_table), 'SELECT') is not true then
      raise exception 'authenticated must retain SELECT on public.%', v_table;
    end if;
    if has_table_privilege('authenticated', format('public.%I',v_table), 'INSERT')
       or has_table_privilege('authenticated', format('public.%I',v_table), 'UPDATE')
       or has_table_privilege('authenticated', format('public.%I',v_table), 'DELETE')
       or has_table_privilege('authenticated', format('public.%I',v_table), 'TRUNCATE')
       or has_table_privilege('authenticated', format('public.%I',v_table), 'REFERENCES')
       or has_table_privilege('authenticated', format('public.%I',v_table), 'TRIGGER') then
      raise exception 'authenticated retains an unexpected direct write/DDL privilege on public.%', v_table;
    end if;
    if has_table_privilege('service_role', format('public.%I',v_table), 'INSERT') is not true
       or has_table_privilege('service_role', format('public.%I',v_table), 'UPDATE') is not true
       or has_table_privilege('service_role', format('public.%I',v_table), 'DELETE') is not true then
      raise exception 'service_role lost required server-side write privileges on public.%', v_table;
    end if;
  end loop;
end;
$$;

select 'CBBS owner direct-DML boundary tests passed' as result;
