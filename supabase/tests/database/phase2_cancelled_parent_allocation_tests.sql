-- Run after all CBBS migrations as postgres in disposable PostgreSQL.
-- A cancelled training/event parent must never accept a new payment allocation.

do $$
declare
  customer_id uuid;
  programme_id uuid;
  session_id uuid;
  enrolment_id uuid;
  obligation_id uuid;
  payment_id uuid;
  enquiry_id uuid;
  quote_id uuid;
  booking_id uuid;
  event_obligation_id uuid;
  training_rejected boolean := false;
  event_rejected boolean := false;
begin
  insert into public.customers (full_name, email)
  values ('CI Cancelled Parent Allocation', 'cancelled-parent@example.invalid')
  returning id into customer_id;

  insert into public.training_programmes (slug, name)
  values ('ci-cancelled-parent', 'CI Cancelled Parent')
  returning id into programme_id;

  insert into public.training_sessions
    (programme_id, scheduled_date, starts_at, ends_at, capacity)
  values (programme_id, current_date + 50,
          (current_date + 50)::timestamp at time zone 'Africa/Johannesburg',
          ((current_date + 50)::timestamp + interval '2 hours') at time zone 'Africa/Johannesburg',
          5)
  returning id into session_id;

  insert into public.training_enrolments (session_id, customer_id, status)
  values (session_id, customer_id, 'cancelled')
  returning id into enrolment_id;

  insert into public.payment_obligations
    (training_enrolment_id, obligation_type, description, required_amount)
  values (enrolment_id, 'training', 'Cancelled training obligation', 100)
  returning id into obligation_id;

  insert into public.payment_transactions (method, amount, status)
  values ('payfast', 100, 'succeeded')
  returning id into payment_id;

  begin
    insert into public.payment_allocations
      (payment_transaction_id, payment_obligation_id, allocated_amount)
    values (payment_id, obligation_id, 100);
  exception when check_violation then
    training_rejected := true;
  end;
  if not training_rejected then
    raise exception 'Allocation to a cancelled training enrolment was accepted';
  end if;

  insert into public.event_enquiries
    (customer_id, event_type, event_date, group_size)
  values (customer_id, 'CI cancelled event', current_date + 60, 1)
  returning id into enquiry_id;

  insert into public.event_quotes
    (enquiry_id, quote_reference, total_amount, deposit_percentage, status)
  values (enquiry_id, 'CI-CANCELLED-PARENT-001', 100, 30, 'accepted')
  returning id into quote_id;

  insert into public.event_bookings
    (quote_id, customer_id, event_date, starts_at, ends_at, group_size, status)
  values (quote_id, customer_id, current_date + 60, now() + interval '60 days',
          now() + interval '60 days 2 hours', 1, 'cancelled')
  returning id into booking_id;

  insert into public.payment_obligations
    (event_booking_id, obligation_type, description, required_amount)
  values (booking_id, 'event', 'Cancelled event obligation', 100)
  returning id into event_obligation_id;

  begin
    insert into public.payment_allocations
      (payment_transaction_id, payment_obligation_id, allocated_amount)
    values (payment_id, event_obligation_id, 100);
  exception when check_violation then
    event_rejected := true;
  end;
  if not event_rejected then
    raise exception 'Allocation to a cancelled event booking was accepted';
  end if;
end;
$$;

select 'CBBS cancelled parent payment allocation tests passed' as result;
