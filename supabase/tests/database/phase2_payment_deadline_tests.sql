-- Run after all CBBS migrations as postgres in the disposable PostgreSQL test database.
-- Verifies exact Johannesburg deadline calculation, timely/late payment evidence,
-- zero-grace cancellation, capacity release, notification queuing and idempotency.

do $$
declare
  customer_id uuid;
  owner_auth_id uuid := '30000000-0000-4000-8000-000000000003';
  programme_id uuid;
  session_id uuid;
  deadline_at timestamptz := clock_timestamp() - interval '1 second';
  partial_enrolment uuid;
  paid_enrolment uuid;
  late_enrolment uuid;
  eft_enrolment uuid;
  missing_obligation_enrolment uuid;
  partial_obligation uuid;
  paid_obligation uuid;
  late_obligation uuid;
  eft_obligation uuid;
  partial_payment uuid;
  paid_payment uuid;
  late_payment uuid;
  eft_payment uuid;
  event_enquiry_unpaid uuid;
  event_quote_unpaid uuid;
  event_booking_unpaid uuid;
  event_obligation_unpaid uuid;
  event_enquiry_paid uuid;
  event_quote_paid uuid;
  event_booking_paid uuid;
  event_obligation_paid uuid;
  event_paid_payment uuid;
  cancelled_count integer;
  outbox_count integer;
  session_start timestamptz;
  session_end timestamptz;
begin
  if app_private.cbbs_final_payment_deadline(date '2027-01-10')
     <> timestamptz '2027-01-03 23:59:59+02' then
    raise exception 'Final payment deadline is not 23:59:59 Africa/Johannesburg seven days before the event';
  end if;

  insert into auth.users (id, email)
  values (owner_auth_id, 'ci-owner@example.invalid');

  insert into public.customers
    (full_name, email, phone, whatsapp_transactional_consent_at)
  values
    ('CI Deadline Customer', 'deadline-customer@example.invalid', '+27820000000', now())
  returning id into customer_id;

  insert into public.training_programmes (slug, name)
  values ('ci-deadline-training', 'CI deadline training')
  returning id into programme_id;

  session_start := (current_date + 30)::timestamp at time zone 'Africa/Johannesburg';
  session_end := ((current_date + 30)::timestamp + interval '4 hours') at time zone 'Africa/Johannesburg';

  insert into public.training_sessions
    (programme_id, scheduled_date, starts_at, ends_at, capacity)
  values (programme_id, current_date + 30, session_start, session_end, 20)
  returning id into session_id;

  insert into public.training_enrolments
    (session_id, customer_id, status, payment_deadline_at)
  values (session_id, customer_id, 'confirmed', deadline_at)
  returning id into partial_enrolment;

  insert into public.training_enrolments
    (session_id, customer_id, status, payment_deadline_at)
  values (session_id, customer_id, 'confirmed', deadline_at)
  returning id into paid_enrolment;

  insert into public.training_enrolments
    (session_id, customer_id, status, payment_deadline_at)
  values (session_id, customer_id, 'confirmed', deadline_at)
  returning id into late_enrolment;

  insert into public.training_enrolments
    (session_id, customer_id, status, payment_deadline_at)
  values (session_id, customer_id, 'confirmed', deadline_at)
  returning id into eft_enrolment;

  insert into public.training_enrolments
    (session_id, customer_id, status, payment_deadline_at)
  values (session_id, customer_id, 'confirmed', deadline_at)
  returning id into missing_obligation_enrolment;

  insert into public.payment_obligations
    (training_enrolment_id, obligation_type, description, required_amount)
  values (partial_enrolment, 'training', 'Partial training balance', 100)
  returning id into partial_obligation;

  insert into public.payment_obligations
    (training_enrolment_id, obligation_type, description, required_amount)
  values (paid_enrolment, 'training', 'Paid training balance', 100)
  returning id into paid_obligation;

  insert into public.payment_obligations
    (training_enrolment_id, obligation_type, description, required_amount)
  values (late_enrolment, 'training', 'Late training payment', 100)
  returning id into late_obligation;

  insert into public.payment_obligations
    (training_enrolment_id, obligation_type, description, required_amount)
  values (eft_enrolment, 'training', 'EFT training payment', 100)
  returning id into eft_obligation;

  insert into public.payment_transactions
    (method, amount, status, provider_completed_at)
  values ('payfast', 40, 'succeeded', deadline_at - interval '1 hour')
  returning id into partial_payment;

  insert into public.payment_transactions
    (method, amount, status, provider_completed_at)
  values ('payfast', 100, 'succeeded', deadline_at - interval '1 hour')
  returning id into paid_payment;

  insert into public.payment_transactions
    (method, amount, status, provider_completed_at)
  values ('payfast', 100, 'succeeded', deadline_at + interval '1 second')
  returning id into late_payment;

  insert into public.payment_transactions
    (method, amount, status, verified_at, verified_by)
  values ('eft', 100, 'succeeded', deadline_at - interval '1 hour', owner_auth_id)
  returning id into eft_payment;

  insert into public.payment_allocations
    (payment_transaction_id, payment_obligation_id, allocated_amount)
  values
    (partial_payment, partial_obligation, 40),
    (paid_payment, paid_obligation, 100),
    (late_payment, late_obligation, 100),
    (eft_payment, eft_obligation, 100);

  insert into public.calendar_allocations
    (training_enrolment_id, starts_at, ends_at)
  values
    (partial_enrolment, session_start, session_end),
    (paid_enrolment, session_start, session_end),
    (late_enrolment, session_start, session_end),
    (eft_enrolment, session_start, session_end),
    (missing_obligation_enrolment, session_start, session_end);

  insert into public.event_enquiries
    (customer_id, event_type, event_date, group_size)
  values (customer_id, 'CI unpaid event', current_date + 40, 1)
  returning id into event_enquiry_unpaid;

  insert into public.event_quotes
    (enquiry_id, quote_reference, total_amount, deposit_percentage, status)
  values (event_enquiry_unpaid, 'CI-DEADLINE-UNPAID', 100, 30, 'accepted')
  returning id into event_quote_unpaid;

  insert into public.event_bookings
    (quote_id, customer_id, event_date, starts_at, ends_at, group_size, payment_deadline_at)
  values (
    event_quote_unpaid, customer_id, current_date + 40,
    now() + interval '40 days', now() + interval '40 days 4 hours',
    1, deadline_at
  )
  returning id into event_booking_unpaid;

  insert into public.payment_obligations
    (event_booking_id, obligation_type, description, required_amount)
  values (event_booking_unpaid, 'event', 'Unpaid event balance', 100)
  returning id into event_obligation_unpaid;

  insert into public.event_enquiries
    (customer_id, event_type, event_date, group_size)
  values (customer_id, 'CI paid event', current_date + 41, 1)
  returning id into event_enquiry_paid;

  insert into public.event_quotes
    (enquiry_id, quote_reference, total_amount, deposit_percentage, status)
  values (event_enquiry_paid, 'CI-DEADLINE-PAID', 100, 30, 'accepted')
  returning id into event_quote_paid;

  insert into public.event_bookings
    (quote_id, customer_id, event_date, starts_at, ends_at, group_size, payment_deadline_at)
  values (
    event_quote_paid, customer_id, current_date + 41,
    now() + interval '41 days', now() + interval '41 days 4 hours',
    1, deadline_at
  )
  returning id into event_booking_paid;

  insert into public.payment_obligations
    (event_booking_id, obligation_type, description, required_amount)
  values (event_booking_paid, 'event', 'Paid event balance', 100)
  returning id into event_obligation_paid;

  insert into public.payment_transactions
    (method, amount, status, provider_completed_at)
  values ('yoco', 100, 'succeeded', deadline_at - interval '1 hour')
  returning id into event_paid_payment;

  insert into public.payment_allocations
    (payment_transaction_id, payment_obligation_id, allocated_amount)
  values (event_paid_payment, event_obligation_paid, 100);

  insert into public.calendar_allocations
    (event_booking_id, starts_at, ends_at)
  values
    (event_booking_unpaid, now() + interval '40 days', now() + interval '40 days 4 hours'),
    (event_booking_paid, now() + interval '41 days', now() + interval '41 days 4 hours');

  cancelled_count := public.process_expired_payment_deadlines(100);
  if cancelled_count <> 3 then
    raise exception 'Expected 3 unpaid/late bookings to cancel; worker cancelled %', cancelled_count;
  end if;

  if (select status from public.training_enrolments where id = partial_enrolment) <> 'cancelled'
     or (select status from public.training_enrolments where id = late_enrolment) <> 'cancelled'
     or (select status from public.event_bookings where id = event_booking_unpaid) <> 'cancelled' then
    raise exception 'An unpaid or late-paid booking was not cancelled';
  end if;

  if (select status from public.training_enrolments where id = paid_enrolment) <> 'confirmed'
     or (select status from public.training_enrolments where id = eft_enrolment) <> 'confirmed'
     or (select status from public.event_bookings where id = event_booking_paid) <> 'confirmed' then
    raise exception 'A booking paid in full by the deadline was incorrectly cancelled';
  end if;

  if (select status from public.training_enrolments where id = missing_obligation_enrolment) <> 'confirmed' then
    raise exception 'A booking with no payment obligation should be held for owner review, not auto-cancelled';
  end if;

  if (select count(*) from public.calendar_allocations
      where status = 'released'
        and (training_enrolment_id in (partial_enrolment, late_enrolment)
             or event_booking_id = event_booking_unpaid)) <> 3 then
    raise exception 'Cancelled booking calendar allocations were not released';
  end if;

  if (select count(*) from public.calendar_allocations
      where status = 'reserved'
        and (training_enrolment_id in (paid_enrolment, eft_enrolment, missing_obligation_enrolment)
             or event_booking_id = event_booking_paid)) <> 4 then
    raise exception 'Paid or owner-review bookings lost their calendar allocations';
  end if;

  -- Appointment lifecycle triggers may also queue unrelated records when this
  -- shared test fixture creates appointments. Count only this worker's rows.
  select count(*) into outbox_count
  from public.notification_outbox
  where idempotency_key like 'deadline-%';
  if outbox_count <> 10 then
    raise exception 'Expected 9 cancellation notifications and 1 missing-obligation owner alert; found %', outbox_count;
  end if;

  if (select count(*) from public.notification_outbox where channel = 'email' and event_type in ('training.payment_deadline_cancelled','event.payment_deadline_cancelled')) <> 3
     or (select count(*) from public.notification_outbox where channel = 'whatsapp' and event_type in ('training.payment_deadline_cancelled','event.payment_deadline_cancelled')) <> 3
     or (select count(*) from public.notification_outbox where channel = 'internal' and event_type in ('training.payment_deadline_cancelled','event.payment_deadline_cancelled')) <> 3 then
    raise exception 'Customer email/WhatsApp or owner internal notification rows are missing';
  end if;

  if public.process_expired_payment_deadlines(100) <> 0 then
    raise exception 'A second worker pass must not cancel or notify the same booking again';
  end if;

  if (select count(*) from public.notification_outbox where idempotency_key like 'deadline-%') <> outbox_count then
    raise exception 'Repeated worker execution created duplicate deadline notification rows';
  end if;
end;
$$;

select 'CBBS seven-day payment deadline cancellation tests passed' as result;
