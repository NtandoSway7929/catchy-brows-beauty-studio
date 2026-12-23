-- Run after all CBBS migrations as postgres in disposable PostgreSQL.
-- Proves every material payment-evidence and obligation-identity field is frozen
-- after allocation, while unallocated records remain correctable.

do $$
declare
  customer_id uuid;
  appointment_one uuid;
  appointment_two uuid;
  programme_id uuid;
  session_id uuid;
  enrolment_id uuid;
  enquiry_id uuid;
  quote_id uuid;
  event_booking_id uuid;
  obligation_id uuid;
  payment_id uuid;
  unallocated_obligation_id uuid;
  unallocated_payment_id uuid;
  actor_id uuid := '30000000-0000-4000-8000-000000000003';
  sql_statement text;
  violation_message text;
  rejected boolean;
begin
  insert into auth.users (id, email)
  values (actor_id, 'immutable-ledger-actor@example.invalid')
  on conflict (id) do nothing;

  insert into public.customers (full_name, email)
  values ('CI Immutable Ledger Customer', 'immutable-ledger@example.invalid')
  returning id into customer_id;

  insert into public.appointments (customer_id, requested_start_at)
  values (customer_id, now() + interval '10 days')
  returning id into appointment_one;

  insert into public.appointments (customer_id, requested_start_at)
  values (customer_id, now() + interval '11 days')
  returning id into appointment_two;

  insert into public.training_programmes (slug, name)
  values ('ci-immutable-ledger-training', 'CI Immutable Ledger Training')
  returning id into programme_id;

  insert into public.training_sessions
    (programme_id, scheduled_date, starts_at, ends_at, capacity)
  values (
    programme_id,
    current_date + 40,
    (current_date + 40)::timestamp at time zone 'Africa/Johannesburg',
    ((current_date + 40)::timestamp + interval '2 hours') at time zone 'Africa/Johannesburg',
    3
  )
  returning id into session_id;

  insert into public.training_enrolments (session_id, customer_id, status)
  values (session_id, customer_id, 'confirmed')
  returning id into enrolment_id;

  insert into public.event_enquiries (customer_id, event_type, event_date, group_size)
  values (customer_id, 'CI immutable ledger event', current_date + 50, 1)
  returning id into enquiry_id;

  insert into public.event_quotes
    (enquiry_id, quote_reference, total_amount, deposit_percentage, status)
  values (enquiry_id, 'CI-IMMUTABLE-EVENT-001', 100, 30, 'accepted')
  returning id into quote_id;

  insert into public.event_bookings
    (quote_id, customer_id, event_date, group_size, status)
  values (quote_id, customer_id, current_date + 50, 1, 'confirmed')
  returning id into event_booking_id;

  -- Before allocation, legitimate provider reconciliation and owner corrections
  -- must remain possible.
  insert into public.payment_transactions (method, amount, status)
  values ('payfast', 50, 'pending')
  returning id into unallocated_payment_id;

  update public.payment_transactions
  set provider_name = 'PayFast',
      provider_transaction_reference = 'CI-IMMUTABLE-UNALLOCATED-001',
      amount = 60,
      status = 'succeeded',
      provider_completed_at = now(),
      received_at = now(),
      verified_at = now(),
      verified_by = actor_id,
      failure_reason_code = 'reconciled',
      metadata = '{"source":"pre-allocation-reconciliation"}'::jsonb,
      created_at = now() + interval '1 minute'
  where id = unallocated_payment_id;

  if not exists (
    select 1 from public.payment_transactions
    where id = unallocated_payment_id
      and amount = 60
      and status = 'succeeded'
      and provider_transaction_reference = 'CI-IMMUTABLE-UNALLOCATED-001'
  ) then
    raise exception 'A valid pre-allocation payment correction did not persist';
  end if;

  insert into public.payment_obligations
    (appointment_id, obligation_type, description, required_amount, due_at)
  values
    (appointment_one, 'appointment', 'Pre-allocation obligation', 50, now() + interval '5 days')
  returning id into unallocated_obligation_id;

  update public.payment_obligations
  set appointment_id = appointment_two,
      description = 'Corrected before allocation',
      required_amount = 75,
      due_at = now() + interval '6 days',
      created_at = now() + interval '1 minute',
      created_by = actor_id
  where id = unallocated_obligation_id;

  if not exists (
    select 1 from public.payment_obligations
    where id = unallocated_obligation_id
      and appointment_id = appointment_two
      and description = 'Corrected before allocation'
      and required_amount = 75
      and created_by = actor_id
  ) then
    raise exception 'A valid pre-allocation obligation correction did not persist';
  end if;

  -- Create the allocated payment and obligation whose material fields must freeze.
  insert into public.payment_obligations
    (appointment_id, obligation_type, description, required_amount, due_at)
  values (
    appointment_one, 'appointment', 'Immutable test obligation', 100, now() + interval '5 days'
  )
  returning id into obligation_id;

  insert into public.payment_transactions
    (method, provider_name, provider_transaction_reference, amount, status,
     provider_completed_at, received_at, metadata)
  values (
    'payfast', 'PayFast', 'CI-IMMUTABLE-ALLOCATED-001', 100, 'succeeded',
    now(), now(), '{"verified":true}'::jsonb
  )
  returning id into payment_id;

  insert into public.payment_allocations
    (payment_transaction_id, payment_obligation_id, allocated_amount)
  values (payment_id, obligation_id, 100);

  -- Every field used to identify, verify or date the payment evidence is frozen.
  foreach sql_statement in array array[
    format('update public.payment_transactions set method = %L where id = %L', 'yoco', payment_id),
    format('update public.payment_transactions set provider_name = %L where id = %L', 'Changed provider', payment_id),
    format('update public.payment_transactions set provider_transaction_reference = %L where id = %L', 'CHANGED-REF', payment_id),
    format('update public.payment_transactions set amount = 101 where id = %L', payment_id),
    format('update public.payment_transactions set currency = %L where id = %L', 'EUR', payment_id),
    format('update public.payment_transactions set status = %L where id = %L', 'refunded', payment_id),
    format('update public.payment_transactions set provider_completed_at = now() + interval ''1 day'' where id = %L', payment_id),
    format('update public.payment_transactions set received_at = now() + interval ''1 day'' where id = %L', payment_id),
    format('update public.payment_transactions set verified_at = now() + interval ''1 day'' where id = %L', payment_id),
    format('update public.payment_transactions set verified_by = %L where id = %L', actor_id, payment_id),
    format('update public.payment_transactions set failure_reason_code = %L where id = %L', 'changed', payment_id),
    format('update public.payment_transactions set metadata = %L::jsonb where id = %L', '{"verified":false}', payment_id),
    format('update public.payment_transactions set created_at = now() + interval ''1 day'' where id = %L', payment_id)
  ] loop
    rejected := false;
    begin
      execute sql_statement;
    exception when check_violation then
      get stacked diagnostics violation_message = message_text;
      if violation_message <> 'Allocated payment evidence is immutable; use a separately reviewed reversal and correction workflow' then
        raise exception 'Payment mutation failed for an unexpected reason: %', violation_message;
      end if;
      rejected := true;
    end;
    if not rejected then
      raise exception 'Allocated payment evidence mutation was accepted: %', sql_statement;
    end if;
  end loop;

  -- updated_at is operational bookkeeping, not payment evidence, and remains writable.
  update public.payment_transactions
  set updated_at = now() + interval '1 minute'
  where id = payment_id;

  -- Every obligation parent, classification, descriptive, financial and deadline
  -- field is frozen once a payment has been allocated to it.
  foreach sql_statement in array array[
    format('update public.payment_obligations set appointment_id = %L where id = %L', appointment_two, obligation_id),
    format('update public.payment_obligations set appointment_id = null, training_enrolment_id = %L where id = %L', enrolment_id, obligation_id),
    format('update public.payment_obligations set appointment_id = null, training_enrolment_id = null, event_booking_id = %L where id = %L', event_booking_id, obligation_id),
    format('update public.payment_obligations set obligation_type = %L where id = %L', 'event', obligation_id),
    format('update public.payment_obligations set description = %L where id = %L', 'Changed description', obligation_id),
    format('update public.payment_obligations set required_amount = 101 where id = %L', obligation_id),
    format('update public.payment_obligations set currency = %L where id = %L', 'EUR', obligation_id),
    format('update public.payment_obligations set due_at = now() + interval ''9 days'' where id = %L', obligation_id),
    format('update public.payment_obligations set created_at = now() + interval ''1 day'' where id = %L', obligation_id),
    format('update public.payment_obligations set created_by = %L where id = %L', actor_id, obligation_id)
  ] loop
    rejected := false;
    begin
      execute sql_statement;
    exception when check_violation then
      get stacked diagnostics violation_message = message_text;
      if violation_message <> 'Allocated payment obligation identity and terms are immutable; use a separately reviewed reversal and correction workflow' then
        raise exception 'Obligation mutation failed for an unexpected reason: %', violation_message;
      end if;
      rejected := true;
    end;
    if not rejected then
      raise exception 'Allocated payment obligation mutation was accepted: %', sql_statement;
    end if;
  end loop;
end;
$$;

select 'CBBS allocated payment evidence and obligation immutability tests passed' as result;
