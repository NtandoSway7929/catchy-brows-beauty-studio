-- Owner schedule-setting and 24-hour confirmation lead-time regression tests.
begin;
do $$
<<owner_schedule_test>>
declare
  v_owner_id uuid := '45000000-0000-4000-8000-000000000001';
  v_customer_auth_id uuid := '45000000-0000-4000-8000-000000000002';
  v_customer_id uuid;
  v_category_id uuid;
  v_service_id uuid;
  v_appointment_id uuid;
  v_too_soon_id uuid;
  v_valid_start timestamptz := clock_timestamp() + interval '10 days';
  v_valid_end timestamptz := clock_timestamp() + interval '10 days 2 hours';
  v_too_soon_start timestamptz := clock_timestamp() + interval '23 hours';
  v_too_soon_end timestamptz := clock_timestamp() + interval '24 hours';
begin
  insert into auth.users(id,email,email_confirmed_at) values
    (v_owner_id,'owner-schedule@example.invalid',clock_timestamp()),
    (v_customer_auth_id,'customer-schedule@example.invalid',clock_timestamp());
  insert into public.user_roles(user_id,role) values
    (v_owner_id,'owner'),(v_customer_auth_id,'customer');
  insert into public.customers(full_name,email)
  values('Schedule Test Customer','customer-schedule@example.invalid')
  returning id into v_customer_id;

  insert into public.service_categories(slug,name)
  values('ci-owner-schedule-category','CI Owner Schedule Category')
  returning id into v_category_id;
  insert into public.services(category_id,slug,name)
  values(v_category_id,'ci-owner-schedule-service','CI Owner Schedule Service')
  returning id into v_service_id;

  insert into public.appointments(customer_id,status,requested_start_at,requested_end_at)
  values(v_customer_id,'requested',v_valid_start,null)
  returning id into v_appointment_id;
  insert into public.appointment_items(
    appointment_id,service_id,service_name_snapshot,price_label_snapshot,
    minimum_amount_snapshot,maximum_amount_snapshot
  ) values(v_appointment_id,v_service_id,'CI Owner Schedule Service','R100',100,100);

  insert into public.appointments(customer_id,status,requested_start_at,requested_end_at)
  values(v_customer_id,'requested',v_too_soon_start,v_too_soon_end)
  returning id into v_too_soon_id;
  insert into public.appointment_items(
    appointment_id,service_id,service_name_snapshot,price_label_snapshot,
    minimum_amount_snapshot,maximum_amount_snapshot
  ) values(v_too_soon_id,v_service_id,'CI Owner Schedule Service','R100',100,100);

  -- Customers cannot set the studio's appointment window.
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',v_customer_auth_id::text,true);
  begin
    perform public.cbbs_owner_set_appointment_schedule(v_appointment_id,v_valid_start,v_valid_end);
    raise exception 'Customer unexpectedly changed an appointment schedule';
  exception when insufficient_privilege then null;
  end;
  reset role;

  set local role authenticated;
  perform set_config('request.jwt.claim.sub',v_owner_id::text,true);

  -- Invalid intervals and times inside the 24-hour lead time are rejected.
  begin
    perform public.cbbs_owner_set_appointment_schedule(v_appointment_id,v_valid_start,v_valid_start);
    raise exception 'Zero-length appointment interval unexpectedly succeeded';
  exception when invalid_parameter_value then null;
  end;

  begin
    perform public.cbbs_owner_set_appointment_schedule(
      v_appointment_id,clock_timestamp()+interval '23 hours',clock_timestamp()+interval '24 hours'
    );
    raise exception 'Appointment inside the 24-hour lead time unexpectedly succeeded';
  exception when check_violation then null;
  end;

  perform public.cbbs_owner_set_appointment_schedule(v_appointment_id,v_valid_start,v_valid_end);

  if (select requested_start_at from public.appointments where id=v_appointment_id) <> v_valid_start
     or (select requested_end_at from public.appointments where id=v_appointment_id) <> v_valid_end then
    raise exception 'Owner schedule window was not stored';
  end if;

  if not exists(select 1 from public.audit_events
    where entity_id=v_appointment_id and action='appointment.schedule_set') then
    raise exception 'Owner schedule change was not audited';
  end if;

  perform public.cbbs_owner_confirm_appointment(v_appointment_id);

  -- Confirmation also rejects short-notice appointments when called directly.
  begin
    perform public.cbbs_owner_confirm_appointment(v_too_soon_id);
    raise exception 'Direct confirmation inside 24 hours unexpectedly succeeded';
  exception when check_violation then null;
  end;

  if (select status from public.appointments where id=v_appointment_id) <> 'confirmed'
     or not exists(select 1 from public.calendar_allocations
       where appointment_id=v_appointment_id and status='reserved'
         and starts_at=v_valid_start and ends_at=v_valid_end) then
    raise exception 'Confirmed appointment and calendar reservation do not match';
  end if;
  if exists(select 1 from public.calendar_allocations
    where appointment_id=v_too_soon_id and status='reserved') then
    raise exception 'Short-notice appointment unexpectedly reserved calendar time';
  end if;

  reset role;
end;
$$;
rollback;
select 'CBBS owner appointment scheduling tests passed' as result;
