-- Owner weekly calendar: timezone boundaries, confirmed reservations, blocks and privacy.
begin;

do $cbbs_owner_weekly_calendar_tests$
declare
  v_owner_id uuid := '54000000-0000-4000-8000-000000000001';
  v_non_owner_id uuid := '54000000-0000-4000-8000-000000000002';
  v_customer_id uuid := '54000000-0000-4000-8000-000000000010';
  v_category_id uuid := '54000000-0000-4000-8000-000000000020';
  v_service_id uuid := '54000000-0000-4000-8000-000000000021';
  v_programme_id uuid := '54000000-0000-4000-8000-000000000030';
  v_session_id uuid := '54000000-0000-4000-8000-000000000031';
  v_enrolment_id uuid := '54000000-0000-4000-8000-000000000032';
  v_enquiry_id uuid;
  v_quote_id uuid;
  v_event_booking_id uuid;
  v_appointment_id uuid;
  v_missing_appointment_id uuid;
  v_pending_appointment_id uuid;
  v_outside_appointment_id uuid;
  v_block_id uuid;
  v_inactive_block_id uuid;
  v_week_start date;
  v_week_start_at timestamptz;
  v_row record;
  v_seen_appointment boolean := false;
  v_seen_missing boolean := false;
  v_seen_training boolean := false;
  v_seen_event boolean := false;
  v_seen_block boolean := false;
  v_count integer := 0;
begin
  -- Resolve the test week from Johannesburg local date, then move to Monday.
  v_week_start := timezone('Africa/Johannesburg', now())::date + 14;
  v_week_start := v_week_start - (extract(isodow from v_week_start)::integer - 1);
  v_week_start_at := v_week_start::timestamp without time zone at time zone 'Africa/Johannesburg';

  insert into auth.users(id, email, email_confirmed_at) values
    (v_owner_id, 'weekly-calendar-owner@example.invalid', clock_timestamp()),
    (v_non_owner_id, 'weekly-calendar-non-owner@example.invalid', clock_timestamp());
  insert into public.user_roles(user_id, role) values (v_owner_id, 'owner');

  insert into public.customers(id, full_name, email, phone)
  values (v_customer_id, 'Weekly Calendar Test Customer', 'weekly-calendar@example.invalid', '+27821112222');

  insert into public.service_categories(id, slug, name)
  values (v_category_id, 'weekly-calendar-test-category', 'Weekly calendar test category');
  insert into public.services(id, category_id, slug, name)
  values (v_service_id, v_category_id, 'weekly-calendar-test-service', 'Weekly calendar test service');

  insert into public.appointments(
    customer_id, status, requested_start_at, requested_end_at, location_type, address, customer_message
  ) values (
    v_customer_id, 'confirmed',
    v_week_start_at + interval '9 hours', v_week_start_at + interval '10 hours',
    'house_call', 'Private address must not be returned', 'Private message must not be returned'
  ) returning id into v_appointment_id;

  insert into public.appointment_items(
    appointment_id, service_id, service_name_snapshot, price_label_snapshot,
    minimum_amount_snapshot, maximum_amount_snapshot, quantity
  ) values (
    v_appointment_id, v_service_id, 'Snapshot service', 'R500', 500, 500, 1
  );

  insert into public.calendar_allocations(
    appointment_id, starts_at, ends_at, units, status
  ) values (
    v_appointment_id,
    v_week_start_at + interval '9 hours',
    v_week_start_at + interval '10 hours',
    1, 'reserved'
  );

  insert into public.appointments(customer_id, status, requested_start_at, requested_end_at)
  values (
    v_customer_id, 'confirmed',
    v_week_start_at + interval '4 days 11 hours',
    v_week_start_at + interval '4 days 12 hours'
  ) returning id into v_missing_appointment_id;

  insert into public.appointments(customer_id, status, requested_start_at, requested_end_at)
  values (
    v_customer_id, 'requested',
    v_week_start_at + interval '5 days 9 hours',
    v_week_start_at + interval '5 days 10 hours'
  ) returning id into v_pending_appointment_id;

  insert into public.appointments(customer_id, status, requested_start_at, requested_end_at)
  values (
    v_customer_id, 'confirmed',
    v_week_start_at + interval '8 days 9 hours',
    v_week_start_at + interval '8 days 10 hours'
  ) returning id into v_outside_appointment_id;
  insert into public.calendar_allocations(appointment_id, starts_at, ends_at, units)
  values (
    v_outside_appointment_id,
    v_week_start_at + interval '8 days 9 hours',
    v_week_start_at + interval '8 days 10 hours',
    1
  );

  insert into public.training_programmes(id, slug, name)
  values (v_programme_id, 'weekly-calendar-test-programme', 'Weekly calendar test programme');
  insert into public.training_sessions(
    id, programme_id, session_name, scheduled_date, starts_at, ends_at, capacity, status
  ) values (
    v_session_id, v_programme_id, 'Training session label',
    (v_week_start + 1),
    v_week_start_at + interval '1 day 10 hours',
    v_week_start_at + interval '1 day 12 hours',
    4, 'scheduled'
  );
  insert into public.training_enrolments(id, session_id, customer_id, status, seats_requested)
  values (v_enrolment_id, v_session_id, v_customer_id, 'confirmed', 1);
  insert into public.calendar_allocations(training_enrolment_id, starts_at, ends_at, units)
  values (
    v_enrolment_id,
    v_week_start_at + interval '1 day 10 hours',
    v_week_start_at + interval '1 day 12 hours',
    1
  );

  insert into public.event_enquiries(customer_id, event_type, event_date, group_size)
  values (
    v_customer_id, 'Test event',
    (v_week_start + 2), 8
  ) returning id into v_enquiry_id;
  insert into public.event_quotes(enquiry_id, quote_reference, total_amount, deposit_percentage)
  values (v_enquiry_id, 'WEEKLY-CALENDAR-TEST-QUOTE', 1000, 50)
  returning id into v_quote_id;
  insert into public.event_bookings(
    quote_id, customer_id, event_date, starts_at, ends_at, group_size
  ) values (
    v_quote_id, v_customer_id, (v_week_start + 2),
    v_week_start_at + interval '2 days 13 hours',
    v_week_start_at + interval '2 days 14 hours',
    8
  ) returning id into v_event_booking_id;
  insert into public.calendar_allocations(event_booking_id, starts_at, ends_at, units)
  values (
    v_event_booking_id,
    v_week_start_at + interval '2 days 13 hours',
    v_week_start_at + interval '2 days 14 hours',
    1
  );

  insert into public.calendar_blocks(title, reason, starts_at, ends_at, is_active)
  values (
    'Staff break', 'Private internal reason is not returned',
    v_week_start_at + interval '3 days 12 hours',
    v_week_start_at + interval '3 days 13 hours',
    true
  ) returning id into v_block_id;
  insert into public.calendar_blocks(title, reason, starts_at, ends_at, is_active)
  values (
    'Inactive maintenance', 'Must not be returned',
    v_week_start_at + interval '5 days 12 hours',
    v_week_start_at + interval '5 days 13 hours',
    false
  ) returning id into v_inactive_block_id;

  set local role authenticated;
  perform set_config('request.jwt.claim.sub', v_owner_id::text, true);

  for v_row in
    select * from public.cbbs_owner_week_calendar(v_week_start)
  loop
    v_count := v_count + 1;
    if v_row.calendar_item_id = v_appointment_id and v_row.item_type = 'appointment' then
      v_seen_appointment := true;
      if v_row.title <> 'Weekly Calendar Test Customer'
         or v_row.detail not like '%Snapshot service%'
         or v_row.detail not like '%House call%'
         or v_row.calendar_allocation_status <> 'reserved'
         or v_row.starts_at <> v_week_start_at + interval '9 hours' then
        raise exception 'Confirmed appointment projection is incorrect';
      end if;
    elsif v_row.calendar_item_id = v_missing_appointment_id then
      v_seen_missing := true;
      if v_row.calendar_allocation_status <> 'missing'
         or v_row.ends_at <> v_week_start_at + interval '4 days 12 hours' then
        raise exception 'Missing-allocation appointment warning was not preserved';
      end if;
    elsif v_row.calendar_item_id = v_session_id and v_row.item_type = 'training' then
      v_seen_training := true;
      if v_row.title <> 'Training session label'
         or v_row.calendar_allocation_status <> 'reserved' then
        raise exception 'Confirmed training reservation is incorrect';
      end if;
    elsif v_row.calendar_item_id = v_event_booking_id and v_row.item_type = 'event' then
      v_seen_event := true;
      if v_row.title <> 'Event booking'
         or v_row.calendar_allocation_status <> 'reserved' then
        raise exception 'Confirmed event reservation is incorrect';
      end if;
    elsif v_row.calendar_item_id = v_block_id and v_row.item_type = 'blocked' then
      v_seen_block := true;
      if v_row.title <> 'Staff break'
         or v_row.detail <> 'Studio unavailable'
         or v_row.calendar_allocation_status <> 'not_applicable' then
        raise exception 'Active calendar block projection is incorrect';
      end if;
    elsif v_row.calendar_item_id in (
      v_pending_appointment_id, v_outside_appointment_id, v_inactive_block_id
    ) then
      raise exception 'Unconfirmed, out-of-week or inactive calendar item was returned';
    end if;
  end loop;

  if not v_seen_appointment or not v_seen_missing or not v_seen_training
     or not v_seen_event or not v_seen_block or v_count <> 5 then
    raise exception 'Weekly calendar omitted an expected item or returned an unexpected row';
  end if;

  if pg_get_function_result('public.cbbs_owner_week_calendar(date)'::regprocedure)
     like any (array[
       '%email%', '%phone%', '%address%', '%customer_message%',
       '%payment%', '%reason%'
     ]) then
    raise exception 'Weekly calendar result schema exposes customer or internal fields';
  end if;

  begin
    perform * from public.cbbs_owner_week_calendar(v_week_start + 1);
    raise exception 'Non-Monday calendar week unexpectedly succeeded';
  exception when invalid_parameter_value then null;
  end;

  reset role;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', v_non_owner_id::text, true);
  begin
    perform * from public.cbbs_owner_week_calendar(v_week_start);
    raise exception 'Non-owner unexpectedly read the weekly calendar';
  exception when insufficient_privilege then null;
  end;

  reset role;
  if has_function_privilege('anon', 'public.cbbs_owner_week_calendar(date)', 'EXECUTE') then
    raise exception 'Anonymous role unexpectedly has execute privilege on the weekly calendar';
  end if;
end;
$cbbs_owner_weekly_calendar_tests$;

rollback;

select 'CBBS owner weekly calendar tests passed' as result;
