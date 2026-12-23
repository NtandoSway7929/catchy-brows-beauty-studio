-- Run after all CBBS migrations as postgres in disposable PostgreSQL.
-- Proves allocated payment evidence and obligation identity/terms cannot be edited.

do $$
declare
  customer_id uuid;
  appointment_one uuid;
  appointment_two uuid;
  obligation_id uuid;
  payment_id uuid;
  rejected boolean;
begin
  insert into public.customers (full_name, email)
  values ('CI Immutable Ledger Customer', 'immutable-ledger@example.invalid')
  returning id into customer_id;

  insert into public.appointments (customer_id, requested_start_at)
  values (customer_id, now() + interval '10 days')
  returning id into appointment_one;

  insert into public.appointments (customer_id, requested_start_at)
  values (customer_id, now() + interval '11 days')
  returning id into appointment_two;

  insert into public.payment_obligations
    (appointment_id, obligation_type, description, required_amount, due_at)
  values (appointment_one, 'appointment', 'Immutable test obligation', 100, now() + interval '5 days')
  returning id into obligation_id;

  insert into public.payment_transactions
    (method, provider_name, provider_transaction_reference, amount, status,
     provider_completed_at, received_at, metadata)
  values ('payfast', 'PayFast', 'CI-IMMUTABLE-001', 100, 'succeeded',
          now(), now(), '{"verified":true}'::jsonb)
  returning id into payment_id;

  insert into public.payment_allocations
    (payment_transaction_id, payment_obligation_id, allocated_amount)
  values (payment_id, obligation_id, 100);

  -- Every material payment field is evidence and must be frozen after allocation.
  rejected := false;
  begin update public.payment_transactions set method = 'yoco' where id = payment_id;
  exception when check_violation then rejected := true; end;
  if not rejected then raise exception 'Allocated payment method was mutable'; end if;

  rejected := false;
  begin update public.payment_transactions set provider_name = 'Changed provider' where id = payment_id;
  exception when check_violation then rejected := true; end;
  if not rejected then raise exception 'Allocated payment provider was mutable'; end if;

  rejected := false;
  begin update public.payment_transactions set provider_transaction_reference = 'CHANGED-REF' where id = payment_id;
  exception when check_violation then rejected := true; end;
  if not rejected then raise exception 'Allocated provider reference was mutable'; end if;

  rejected := false;
  begin update public.payment_transactions set amount = 101 where id = payment_id;
  exception when check_violation then rejected := true; end;
  if not rejected then raise exception 'Allocated payment amount was mutable'; end if;

  rejected := false;
  begin update public.payment_transactions set status = 'refunded' where id = payment_id;
  exception when check_violation then rejected := true; end;
  if not rejected then raise exception 'Allocated payment status was mutable'; end if;

  rejected := false;
  begin update public.payment_transactions set provider_completed_at = now() + interval '1 day' where id = payment_id;
  exception when check_violation then rejected := true; end;
  if not rejected then raise exception 'Allocated provider completion evidence was mutable'; end if;

  rejected := false;
  begin update public.payment_transactions set received_at = now() + interval '1 day' where id = payment_id;
  exception when check_violation then rejected := true; end;
  if not rejected then raise exception 'Allocated receipt timestamp was mutable'; end if;

  rejected := false;
  begin update public.payment_transactions set verified_at = now() + interval '1 day' where id = payment_id;
  exception when check_violation then rejected := true; end;
  if not rejected then raise exception 'Allocated verification timestamp was mutable'; end if;

  rejected := false;
  begin update public.payment_transactions set verified_by = '30000000-0000-4000-8000-000000000003'::uuid where id = payment_id;
  exception when check_violation then rejected := true; end;
  if not rejected then raise exception 'Allocated verifier identity was mutable'; end if;

  rejected := false;
  begin update public.payment_transactions set failure_reason_code = 'changed' where id = payment_id;
  exception when check_violation then rejected := true; end;
  if not rejected then raise exception 'Allocated failure evidence was mutable'; end if;

  rejected := false;
  begin update public.payment_transactions set metadata = '{"verified":false}'::jsonb where id = payment_id;
  exception when check_violation then rejected := true; end;
  if not rejected then raise exception 'Allocated payment metadata was mutable'; end if;

  -- An allocation freezes the obligation's parent, classification, amount and deadline.
  rejected := false;
  begin update public.payment_obligations set appointment_id = appointment_two where id = obligation_id;
  exception when check_violation then rejected := true; end;
  if not rejected then raise exception 'Allocated obligation parent was mutable'; end if;

  rejected := false;
  begin update public.payment_obligations set obligation_type = 'event' where id = obligation_id;
  exception when check_violation then rejected := true; end;
  if not rejected then raise exception 'Allocated obligation type was mutable'; end if;

  rejected := false;
  begin update public.payment_obligations set description = 'Changed description' where id = obligation_id;
  exception when check_violation then rejected := true; end;
  if not rejected then raise exception 'Allocated obligation description was mutable'; end if;

  rejected := false;
  begin update public.payment_obligations set required_amount = 101 where id = obligation_id;
  exception when check_violation then rejected := true; end;
  if not rejected then raise exception 'Allocated obligation amount was mutable'; end if;

  rejected := false;
  begin update public.payment_obligations set due_at = now() + interval '9 days' where id = obligation_id;
  exception when check_violation then rejected := true; end;
  if not rejected then raise exception 'Allocated obligation deadline was mutable'; end if;
end;
$$;

select 'CBBS allocated payment evidence and obligation immutability tests passed' as result;
