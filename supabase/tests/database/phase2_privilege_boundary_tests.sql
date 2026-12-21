-- Effective schema and function privilege regression checks.
-- Run as postgres after all CBBS migrations have been applied.

do $$
declare
  v_function text;
  v_internal_functions text[] := array[
    'app_private.set_updated_at()',
    'app_private.prevent_audit_mutation()',
    'app_private.enforce_payment_allocation_limits()',
    'app_private.prevent_payment_allocation_mutation()',
    'app_private.protect_allocated_payment_transaction()',
    'app_private.protect_allocated_payment_obligation()',
    'app_private.cbbs_final_payment_deadline(date)',
    'public.rls_auto_enable()'
  ];
  v_owner_rpcs text[] := array[
    'public.cbbs_owner_confirm_appointment(uuid)',
    'public.cbbs_owner_confirm_training_enrolment(uuid)',
    'public.cbbs_owner_decline_appointment(uuid,text)',
    'public.cbbs_owner_decline_training_enrolment(uuid,text)',
    'public.cbbs_owner_complete_booking(text,uuid)'
  ];
begin
  if has_schema_privilege('anon', 'app_private', 'USAGE') then
    raise exception 'anon must not have USAGE on app_private';
  end if;
  if has_schema_privilege('authenticated', 'app_private', 'USAGE') is not true then
    raise exception 'authenticated must have USAGE on app_private for RLS owner checks';
  end if;

  if has_function_privilege('anon', 'app_private.is_owner()', 'EXECUTE') then
    raise exception 'anon must not execute app_private.is_owner()';
  end if;
  if has_function_privilege('authenticated', 'app_private.is_owner()', 'EXECUTE') is not true then
    raise exception 'authenticated must execute app_private.is_owner() for RLS';
  end if;

  foreach v_function in array v_internal_functions loop
    if has_function_privilege('anon', v_function, 'EXECUTE')
       or has_function_privilege('authenticated', v_function, 'EXECUTE') then
      raise exception 'API role unexpectedly has EXECUTE on internal function %', v_function;
    end if;
  end loop;

  foreach v_function in array v_owner_rpcs loop
    if has_function_privilege('anon', v_function, 'EXECUTE') then
      raise exception 'anon unexpectedly has EXECUTE on owner RPC %', v_function;
    end if;
    if has_function_privilege('authenticated', v_function, 'EXECUTE') is not true then
      raise exception 'authenticated is missing EXECUTE on owner RPC %', v_function;
    end if;
  end loop;

  if has_function_privilege('anon', 'public.process_expired_payment_deadlines(integer)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.process_expired_payment_deadlines(integer)', 'EXECUTE') then
    raise exception 'API role unexpectedly has EXECUTE on payment deadline worker';
  end if;
  if has_function_privilege('service_role', 'public.process_expired_payment_deadlines(integer)', 'EXECUTE') is not true then
    raise exception 'service_role is missing EXECUTE on payment deadline worker';
  end if;
end;
$$;

select 'CBBS schema and function privilege boundary tests passed' as result;
