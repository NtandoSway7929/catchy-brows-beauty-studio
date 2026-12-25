-- CBBS: deadline worker must hold training/event bookings for unresolved timely checkouts.
do $$
declare
  customer_id uuid;
  programme_id uuid;
  session_id uuid;
  training_id uuid;
  training_obligation_id uuid;
  training_payment_id uuid;
  training_attempt_id uuid;
  enquiry_id uuid;
  quote_id uuid;
  event_id uuid;
  event_obligation_id uuid;
  event_payment_id uuid;
  event_attempt_id uuid;
  training_start timestamptz;
  training_end timestamptz;
  event_start timestamptz;
  event_end timestamptz;
  cancelled_count integer;
begin
  insert into public.customers (full_name, email, phone)
  values ('CI Verification Hold Customer', 'verification-hold@example.invalid', '+27820000002')
  returning id into customer_id;

  insert into public.training_programmes (slug, name)
  values ('ci-verification-hold', 'CI verification hold')
  returning id into programme_id;

  training_start := ((current_date + 30)::timestamp) at time zone 'Africa/Johannesburg';
  training_end := (((current_date + 30)::timestamp + interval '4 hours')) at time zone 'Africa/Johannesburg';
  insert into public.training_sessions
    (programme_id, scheduled_date, starts_at, ends_at, capacity)
  values (programme_id, current_date + 30, training_start, training_end, 5)
  returning id into session_id;

  insert into public.training_enrolments
    (session_id, customer_id, status, payment_deadline_at)
  values (session_id, customer_id, 'confirmed', clock_timestamp() - interval '1 hour')
  returning id into training_id;

  insert into public.payment_obligations
    (training_enrolment_id, obligation_type, description, required_amount)
  values (training_id, 'training', 'Unresolved training checkout', 300)
  returning id into training_obligation_id;

  insert into public.payment_transactions
    (method, provider_name, provider_transaction_reference, amount, currency, status)
  values ('payfast', 'payfast', 'CI-HOLD-PF-001', 300, 'ZAR', 'pending')
  returning id into training_payment_id;

  insert into public.payment_checkout_attempts
    (payment_obligation_id, payment_transaction_id, provider_name, attempt_reference,
     provider_session_reference, amount, currency, status, initiated_at)
  values (training_obligation_id, training_payment_id, 'payfast', 'CI-HOLD-TRAINING-001',
          'CI-HOLD-TRAINING-SESSION-001', 300, 'ZAR', 'awaiting_provider',
          clock_timestamp() - interval '2 hours')
  returning id into training_attempt_id;

  insert into public.calendar_allocations
    (training_enrolment_id, starts_at, ends_at)
  values (training_id, training_start, training_end);

  insert into public.event_enquiries
    (customer_id, event_type, event_date, group_size)
  values (customer_id, 'CI verification hold event', current_date + 40, 1)
  returning id into enquiry_id;

  insert into public.event_quotes
    (enquiry_id, quote_reference, total_amount, deposit_percentage, status)
  values (enquiry_id, 'CI-HOLD-EVENT-001', 400, 30, 'accepted')
  returning id into quote_id;

  event_start := ((current_date + 40)::timestamp) at time zone 'Africa/Johannesburg';
  event_end := (((current_date + 40)::timestamp + interval '4 hours')) at time zone 'Africa/Johannesburg';
  insert into public.event_bookings
    (quote_id, customer_id, event_date, starts_at, ends_at, group_size, payment_deadline_at)
  values (quote_id, customer_id, current_date + 40, event_start, event_end, 1,
          clock_timestamp() - interval '1 hour')
  returning id into event_id;

  insert into public.payment_obligations
    (event_booking_id, obligation_type, description, required_amount)
  values (event_id, 'event', 'Unresolved event checkout', 400)
  returning id into event_obligation_id;

  insert into public.payment_transactions
    (method, provider_name, provider_transaction_reference, amount, currency, status)
  values ('yoco', 'yoco', 'CI-HOLD-YOCO-001', 400, 'ZAR', 'pending')
  returning id into event_payment_id;

  insert into public.payment_checkout_attempts
    (payment_obligation_id, payment_transaction_id, provider_name, attempt_reference,
     provider_session_reference, amount, currency, status, initiated_at)
  values (event_obligation_id, event_payment_id, 'yoco', 'CI-HOLD-EVENT-001',
          'CI-HOLD-EVENT-SESSION-001', 400, 'ZAR', 'checkout_open',
          clock_timestamp() - interval '2 hours')
  returning id into event_attempt_id;

  insert into public.calendar_allocations (event_booking_id, starts_at, ends_at)
  values (event_id, event_start, event_end);

  cancelled_count := public.process_expired_payment_deadlines(100);
  if cancelled_count <> 0 then
    raise exception 'Unresolved checkout attempts must not be cancelled; worker cancelled %', cancelled_count;
  end if;

  if (select status from public.training_enrolments where id = training_id) <> 'confirmed'
     or (select status from public.event_bookings where id = event_id) <> 'confirmed' then
    raise exception 'A booking with an unresolved checkout was not held in confirmed state';
  end if;

  if (select status from public.payment_checkout_attempts where id = training_attempt_id) <> 'verification_required'
     or (select verification_required_at from public.payment_checkout_attempts where id = training_attempt_id) is null
     or (select status from public.payment_checkout_attempts where id = event_attempt_id) <> 'verification_required' then
    raise exception 'Open checkout attempts were not moved into verification-required state';
  end if;

  if (select count(*) from public.calendar_allocations
      where status = 'reserved'
        and (training_enrolment_id = training_id or event_booking_id = event_id)) <> 2 then
    raise exception 'A verification hold must preserve both calendar allocations';
  end if;

  if (select count(*) from public.notification_outbox
      where channel = 'internal'
        and idempotency_key in (
          'deadline-verification-hold:training:' || training_id::text,
          'deadline-verification-hold:event:' || event_id::text
        )) <> 2 then
    raise exception 'Owner verification alerts were not queued for both booking types';
  end if;

  -- A definitive failed result removes the hold; the zero-grace deadline then applies.
  update public.payment_checkout_attempts
  set status = 'failed', verification_required_at = null, resolved_at = clock_timestamp()
  where id in (training_attempt_id, event_attempt_id);

  cancelled_count := public.process_expired_payment_deadlines(100);
  if cancelled_count <> 2 then
    raise exception 'Resolved failed attempts should allow deadline cancellation; cancelled %', cancelled_count;
  end if;

  if (select status from public.training_enrolments where id = training_id) <> 'cancelled'
     or (select status from public.event_bookings where id = event_id) <> 'cancelled' then
    raise exception 'Bookings with definitively failed payment attempts were not cancelled';
  end if;

  if (select count(*) from public.calendar_allocations
      where status = 'released'
        and (training_enrolment_id = training_id or event_booking_id = event_id)) <> 2 then
    raise exception 'Calendar allocations were not released after failed payment resolution';
  end if;
end;
$$;

select 'CBBS payment deadline verification hold tests passed' as result;
