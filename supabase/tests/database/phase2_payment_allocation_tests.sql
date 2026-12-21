-- Run after the foundation and payment-integrity migrations as postgres.
-- Uses savepoint-like exception blocks to prove that invalid ledger changes fail.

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

  insert into public.payment_transactions (method, amount, status)
  values ('cash', 100, 'succeeded')
  returning id into payment_one;

  insert into public.payment_transactions (method, amount, status)
  values ('cash', 100, 'succeeded')
  returning id into payment_two;

  insert into public.payment_transactions (method, amount, status)
  values ('cash', 100, 'failed')
  returning id into failed_payment;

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
