-- Run after the foundation and payment-integrity migrations as postgres.
-- Uses exception blocks to prove invalid ledger changes fail.

do $$
declare
  customer_id uuid;
  appointment_one uuid;
  appointment_two uuid;
  obligation_one uuid;
  obligation_two uuid;
  payment_one uuid;
  payment_two uuid;
  failed_payment uuid;
  cash_restricted_payment uuid;
  programme_id uuid;
  session_id uuid;
  enrolment_id uuid;
  training_obligation_id uuid;
  enquiry_id uuid;
  quote_id uuid;
  booking_id uuid;
  event_obligation_id uuid;
  rejected boolean;
begin
  insert into public.customers (full_name, email)
  values ('CI Payment Test', 'payment-test@example.invalid')
  returning id into customer_id;

  insert into public.appointments (customer_id, requested_start_at)
  values (customer_id, now() + interval '1 day')
  returning id into appointment_one;

  insert into public.appointments (customer_id, requested_start_at)
  values (customer_id, now() + interval '2 days')
  returning id into appointment_two;

  insert into public.payment_obligations
    (appointment_id, obligation_type, description, required_amount)
  values (appointment_one, 'appointment', 'CI obligation one', 100)
  returning id into obligation_one;

  insert into public.payment_obligations
    (appointment_id, obligation_type, description, required_amount)
  values (appointment_two, 'appointment', 'CI obligation two', 100)
  returning id into obligation_two;

  insert into public.training_programmes (slug, name)
  values ('ci-payment-training', 'CI payment training')
  returning id into programme_id;

  insert into public.training_sessions
    (programme_id, scheduled_date, starts_at, ends_at, capacity)
  values (
    programme_id,
    current_date + 30,
    (current_date + 30)::timestamp at time zone 'Africa/Johannesburg',
    ((current_date + 30)::timestamp + interval '4 hours') at time zone 'Africa/Johannesburg',
    5
  )
  returning id into session_id;

  insert into public.training_enrolments (session_id, customer_id, status)
  values (session_id, customer_id, 'confirmed')
  returning id into enrolment_id;

  insert into public.payment_obligations
    (training_enrolment_id, obligation_type, description, required_amount)
  values (enrolment_id, 'training', 'CI training obligation', 100)
  returning id into training_obligation_id;

  insert into public.event_enquiries
    (customer_id, event_type, event_date, group_size)
  values (customer_id, 'CI event', current_date + 40, 1)
  returning id into enquiry_id;

  insert into public.event_quotes
    (enquiry_id, quote_reference, total_amount, deposit_percentage)
  values (enquiry_id, 'CI-PAYMENT-QUOTE-001', 100, 30)
  returning id into quote_id;

  insert into public.event_bookings (quote_id, customer_id, event_date, group_size)
  values (quote_id, customer_id, current_date + 40, 1)
  returning id into booking_id;

  insert into public.payment_obligations
    (event_booking_id, obligation_type, description, required_amount)
  values (booking_id, 'event', 'CI event obligation', 100)
  returning id into event_obligation_id;

  insert into public.payment_transactions (method, amount, status)
  values ('cash', 100, 'succeeded')
  returning id into payment_one;

  insert into public.payment_transactions (method, amount, status)
  values ('payfast', 100, 'succeeded')
  returning id into payment_two;

  insert into public.payment_transactions (method, amount, status)
  values ('cash', 100, 'failed')
  returning id into failed_payment;

  insert into public.payment_transactions (method, amount, status)
  values ('cash', 100, 'succeeded')
  returning id into cash_restricted_payment;

  insert into public.payment_allocations
    (payment_transaction_id, payment_obligation_id, allocated_amount)
  values (payment_one, obligation_one, 80);

  -- One payment cannot be allocated beyond the amount actually received.
  rejected := false;
  begin
    insert into public.payment_allocations
      (payment_transaction_id, payment_obligation_id, allocated_amount)
    values (payment_one, obligation_two, 30);
  exception when check_violation then
    rejected := true;
  end;
  if not rejected then
    raise exception 'Over-allocation of a payment transaction was not rejected';
  end if;

  -- One obligation cannot receive allocations beyond its required amount.
  rejected := false;
  begin
    insert into public.payment_allocations
      (payment_transaction_id, payment_obligation_id, allocated_amount)
    values (payment_two, obligation_one, 30);
  exception when check_violation then
    rejected := true;
  end;
  if not rejected then
    raise exception 'Over-allocation of a payment obligation was not rejected';
  end if;

  -- Failed transactions cannot be allocated.
  rejected := false;
  begin
    insert into public.payment_allocations
      (payment_transaction_id, payment_obligation_id, allocated_amount)
    values (failed_payment, obligation_two, 1);
  exception when check_violation then
    rejected := true;
  end;
  if not rejected then
    raise exception 'Allocation of a failed payment was not rejected';
  end if;

  -- Training and event bookings do not accept cash; appointment cash remains valid.
  rejected := false;
  begin
    insert into public.payment_allocations
      (payment_transaction_id, payment_obligation_id, allocated_amount)
    values (cash_restricted_payment, training_obligation_id, 50);
  exception when check_violation then
    rejected := true;
  end;
  if not rejected then
    raise exception 'Cash allocation to a training enrolment was not rejected';
  end if;

  rejected := false;
  begin
    insert into public.payment_allocations
      (payment_transaction_id, payment_obligation_id, allocated_amount)
    values (cash_restricted_payment, event_obligation_id, 50);
  exception when check_violation then
    rejected := true;
  end;
  if not rejected then
    raise exception 'Cash allocation to an event booking was not rejected';
  end if;

  -- Partial online payments may be allocated to separate training/event balances.
  insert into public.payment_allocations
    (payment_transaction_id, payment_obligation_id, allocated_amount)
  values
    (payment_two, training_obligation_id, 50),
    (payment_two, event_obligation_id, 50);

  -- Allocations are append-only until a reversal ledger is designed.
  rejected := false;
  begin
    update public.payment_allocations
    set allocated_amount = 79
    where payment_transaction_id = payment_one;
  exception when check_violation then
    rejected := true;
  end;
  if not rejected then
    raise exception 'Mutation of a payment allocation was not rejected';
  end if;

  rejected := false;
  begin
    delete from public.payment_allocations
    where payment_transaction_id = payment_one;
  exception when check_violation then
    rejected := true;
  end;
  if not rejected then
    raise exception 'Deletion of a payment allocation was not rejected';
  end if;

  -- Parent records cannot be changed into a state that contradicts the ledger.
  rejected := false;
  begin
    update public.payment_transactions
    set amount = 50
    where id = payment_one;
  exception when check_violation then
    rejected := true;
  end;
  if not rejected then
    raise exception 'Reducing an allocated payment amount was not rejected';
  end if;

  rejected := false;
  begin
    update public.payment_transactions
    set status = 'refunded'
    where id = payment_one;
  exception when check_violation then
    rejected := true;
  end;
  if not rejected then
    raise exception 'Refunding an allocated payment without reversal was not rejected';
  end if;

  rejected := false;
  begin
    update public.payment_obligations
    set required_amount = 50
    where id = obligation_one;
  exception when check_violation then
    rejected := true;
  end;
  if not rejected then
    raise exception 'Reducing an allocated obligation amount was not rejected';
  end if;
end;
$$;

select 'CBBS payment allocation integrity tests passed' as result;
