-- Customer-requested appointment rescheduling regression tests.
-- Run as postgres after all migrations.

begin;
do $$
declare
  owner_id uuid := '41000000-0000-4000-8000-000000000004';
  customer_auth_id uuid := '42000000-0000-4000-8000-000000000004';
  customer_id uuid;
  service_id uuid;
  category_id uuid;
  v_appointment_id uuid;
  request_id uuid;
  start_at timestamptz := (current_date + 15)::timestamp at time zone 'Africa/Johannesburg' + interval '10 hours';
  end_at timestamptz;
  proposed_start timestamptz;
begin
  end_at := start_at + interval '1 hour';
  proposed_start := start_at + interval '3 hours';

  insert into auth.users(id,email) values
    (owner_id,'reschedule-owner@example.invalid'),
    (customer_auth_id,'reschedule-customer@example.invalid');
  insert into public.user_roles(user_id,role) values (owner_id,'owner'),(customer_auth_id,'customer');
  insert into public.customers(auth_user_id,full_name,email)
  values(customer_auth_id,'Reschedule Customer','reschedule-customer@example.invalid')
  returning id into customer_id;
  select id into category_id from public.service_categories limit 1;
  insert into public.services(category_id,slug,name)
  values(category_id,'ci-reschedule-service','CI Reschedule Service') returning id into service_id;

  insert into public.appointments(customer_id,status,requested_start_at,requested_end_at)
  values(customer_id,'requested',start_at,end_at) returning id into v_appointment_id;
  insert into public.appointment_items(appointment_id,service_id,service_name_snapshot,price_label_snapshot,minimum_amount_snapshot,maximum_amount_snapshot)
  values(v_appointment_id,service_id,'CI Reschedule Service','R100',100,100);

  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  perform public.cbbs_owner_confirm_appointment(v_appointment_id);

  -- The customer submits a request; the existing reservation must not move.
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',customer_auth_id::text,true);
  request_id := public.cbbs_customer_request_appointment_reschedule(
    v_appointment_id, proposed_start, proposed_start + interval '1 hour','Please move my appointment.'
  );
  reset role;

  if (select a.requested_start_at from public.appointments a where a.id=v_appointment_id) <> start_at
     or not exists(select 1 from public.calendar_allocations ca
       where ca.appointment_id=v_appointment_id and ca.status='reserved' and ca.starts_at=start_at and ca.ends_at=end_at) then
    raise exception 'Customer request changed the original appointment reservation';
  end if;

  -- A second pending request for the same appointment is rejected.
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',customer_auth_id::text,true);
  begin
    perform public.cbbs_customer_request_appointment_reschedule(
      v_appointment_id, proposed_start + interval '4 hours', proposed_start + interval '5 hours',null
    );
    raise exception 'Duplicate pending request unexpectedly succeeded';
  exception when unique_violation then null;
  end;
  reset role;

  -- Only owner may review; approval moves the appointment and its allocation together.
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  perform public.cbbs_owner_review_appointment_reschedule(request_id,'approved','Approved');
  reset role;

  if (select a.requested_start_at from public.appointments a where a.id=v_appointment_id) <> proposed_start
     or not exists(select 1 from public.calendar_allocations ca
       where ca.appointment_id=v_appointment_id and ca.status='reserved'
         and ca.starts_at=proposed_start and ca.ends_at=proposed_start + interval '1 hour') then
    raise exception 'Owner approval did not atomically move appointment and reservation';
  end if;
  if (select status from public.appointment_reschedule_requests where id=request_id) <> 'approved' then
    raise exception 'Approved request status was not recorded';
  end if;

  if not exists(select 1 from public.audit_events
    where entity_id=request_id and action='appointment.reschedule_requested')
     or not exists(select 1 from public.audit_events
    where entity_id=request_id and action='appointment.reschedule_approved') then
    raise exception 'Reschedule request and approval audit events are missing';
  end if;
end;
$$;
rollback;
select 'CBBS appointment rescheduling tests passed' as result;
