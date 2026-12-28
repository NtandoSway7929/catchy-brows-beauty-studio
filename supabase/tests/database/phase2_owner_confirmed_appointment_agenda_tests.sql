-- Owner confirmed-appointment agenda: owner access, upcoming filter, allocation warning and minimal projection.
begin;

do $cbbs_owner_confirmed_appointment_agenda_tests$
declare
  v_owner_id uuid := '53000000-0000-4000-8000-000000000001';
  v_non_owner_id uuid := '53000000-0000-4000-8000-000000000002';
  v_customer_id uuid := '53000000-0000-4000-8000-000000000010';
  v_category_id uuid := '53000000-0000-4000-8000-000000000020';
  v_service_id uuid := '53000000-0000-4000-8000-000000000021';
  v_reserved_id uuid;
  v_missing_allocation_id uuid;
  v_past_id uuid;
  v_pending_id uuid;
  v_row record;
  v_found_reserved boolean := false;
  v_found_missing boolean := false;
  v_count integer := 0;
begin
  insert into auth.users(id, email, email_confirmed_at) values
    (v_owner_id, 'agenda-owner@example.invalid', clock_timestamp()),
    (v_non_owner_id, 'agenda-non-owner@example.invalid', clock_timestamp());
  insert into public.user_roles(user_id, role) values (v_owner_id, 'owner');

  insert into public.customers(id, full_name, email, phone)
  values (v_customer_id, 'Agenda Test Customer', 'agenda.customer@example.invalid', '+27820000000');

  insert into public.service_categories(id, slug, name)
  values (v_category_id, 'agenda-test-category', 'Agenda test category');
  insert into public.services(id, category_id, slug, name)
  values (v_service_id, v_category_id, 'agenda-test-service', 'Agenda test service');

  insert into public.appointments(
    customer_id, status, requested_start_at, requested_end_at, location_type, address
  ) values (
    v_customer_id, 'confirmed',
    now() + interval '2 days', now() + interval '2 days 1 hour',
    'house_call', '12 Test Road, Matsulu'
  ) returning id into v_reserved_id;

  insert into public.appointment_items(
    appointment_id, service_id, service_name_snapshot, price_label_snapshot,
    minimum_amount_snapshot, maximum_amount_snapshot, quantity
  ) values (
    v_reserved_id, v_service_id, 'Snapshot brow service', 'R500', 500, 500, 2
  );

  insert into public.calendar_allocations(
    appointment_id, starts_at, ends_at, units, status
  ) values (
    v_reserved_id, now() + interval '2 days', now() + interval '2 days 1 hour', 1, 'reserved'
  );

  insert into public.appointments(
    customer_id, status, requested_start_at, requested_end_at, location_type, address
  ) values (
    v_customer_id, 'confirmed',
    now() + interval '3 days', now() + interval '3 days 1 hour',
    'studio', 'This studio address must not appear'
  ) returning id into v_missing_allocation_id;

  insert into public.appointments(
    customer_id, status, requested_start_at, requested_end_at
  ) values (
    v_customer_id, 'confirmed',
    now() - interval '2 days', now() - interval '1 day 23 hours'
  ) returning id into v_past_id;

  insert into public.appointments(
    customer_id, status, requested_start_at, requested_end_at
  ) values (
    v_customer_id, 'requested',
    now() + interval '1 day', now() + interval '1 day 1 hour'
  ) returning id into v_pending_id;

  perform set_config('request.jwt.claim.sub', v_owner_id::text, true);
  set local role authenticated;

  for v_row in
    select *
    from public.cbbs_owner_upcoming_confirmed_appointments(100, 0)
  loop
    if v_row.appointment_id = v_reserved_id then
      v_found_reserved := true;
      if v_row.customer_name <> 'Agenda Test Customer'
         or v_row.service_summary <> '2 × Snapshot brow service'
         or v_row.location_type <> 'house_call'
         or v_row.house_call_address <> '12 Test Road, Matsulu'
         or v_row.calendar_allocation_status <> 'reserved'
         or v_row.scheduled_start_at < now() + interval '47 hours' then
        raise exception 'Reserved appointment did not return the expected safe agenda details';
      end if;
    elsif v_row.appointment_id = v_missing_allocation_id then
      v_found_missing := true;
      if v_row.calendar_allocation_status <> 'missing'
         or v_row.location_type <> 'studio'
         or v_row.house_call_address is not null then
        raise exception 'Missing allocation or studio-address privacy indicator is incorrect';
      end if;
    elsif v_row.appointment_id in (v_past_id, v_pending_id) then
      raise exception 'Past or unconfirmed appointment appeared in the upcoming confirmed agenda';
    end if;
    v_count := v_count + 1;
  end loop;

  if not v_found_reserved or not v_found_missing then
    raise exception 'Upcoming agenda omitted a confirmed appointment or a missing-allocation warning';
  end if;
  if v_count < 2 then
    raise exception 'Upcoming agenda returned fewer than the two test appointments';
  end if;

  if pg_get_function_result(
       'public.cbbs_owner_upcoming_confirmed_appointments(integer,integer)'::regprocedure
     ) like any (array['%email%', '%phone%', '%customer_message%', '%payload%', '%payment%']) then
    raise exception 'Appointment agenda result schema exposes customer contact, message or payment fields';
  end if;

  begin
    perform * from public.cbbs_owner_upcoming_confirmed_appointments(0, 0);
    raise exception 'Invalid agenda page size unexpectedly succeeded';
  exception when invalid_parameter_value then null;
  end;

  reset role;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', v_non_owner_id::text, true);
  begin
    perform * from public.cbbs_owner_upcoming_confirmed_appointments(50, 0);
    raise exception 'Non-owner unexpectedly read the confirmed appointment agenda';
  exception when insufficient_privilege then null;
  end;

  reset role;
  if has_function_privilege('anon', 'public.cbbs_owner_upcoming_confirmed_appointments(integer,integer)', 'EXECUTE') then
    raise exception 'Anonymous role unexpectedly has execute privilege on the owner agenda';
  end if;
end;
$cbbs_owner_confirmed_appointment_agenda_tests$;

rollback;
