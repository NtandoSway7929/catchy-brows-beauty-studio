-- Owner-only decline tests for unconfirmed appointment and training requests.
do $$
declare
  v_owner uuid := '50000000-0000-4000-8000-000000000005';
  v_non_owner uuid := '50000000-0000-4000-8000-000000000006';
  v_customer uuid;
  v_category uuid;
  v_service uuid;
  v_programme uuid;
  v_session uuid;
  v_appointment uuid;
  v_enrolment uuid;
begin
  insert into auth.users(id,email) values
    (v_owner,'decline-owner@example.invalid'),
    (v_non_owner,'decline-non-owner@example.invalid');
  insert into public.user_roles(user_id,role) values (v_owner,'owner');
  insert into public.customers(full_name,email)
  values ('Decline Test Customer','decline@example.invalid') returning id into v_customer;
  select id into v_category from public.service_categories limit 1;
  insert into public.services(category_id,slug,name)
  values(v_category,'ci-decline-service','CI Decline Service') returning id into v_service;

  insert into public.appointments(customer_id,status,requested_start_at)
  values(v_customer,'requested',clock_timestamp() + interval '10 days') returning id into v_appointment;
  insert into public.appointment_items
    (appointment_id,service_id,service_name_snapshot,price_label_snapshot,minimum_amount_snapshot,maximum_amount_snapshot)
  values(v_appointment,v_service,'CI Decline Service','R100',100,100);

  insert into public.training_programmes(slug,name,fee_amount)
  values('ci-decline-training','CI Decline Training',500) returning id into v_programme;
  insert into public.training_sessions(programme_id,scheduled_date,capacity)
  values(v_programme,(current_date + 30),5) returning id into v_session;
  insert into public.training_enrolments(session_id,customer_id)
  values(v_session,v_customer) returning id into v_enrolment;

  set local role authenticated;
  perform set_config('request.jwt.claim.sub',v_non_owner::text,true);
  begin
    perform public.cbbs_owner_decline_appointment(v_appointment,'Should not be allowed');
    raise exception 'Non-owner unexpectedly declined an appointment';
  exception when sqlstate '42501' then
    null;
  end;
  begin
    perform public.cbbs_owner_decline_training_enrolment(v_enrolment,'Should not be allowed');
    raise exception 'Non-owner unexpectedly declined a training enrolment';
  exception when sqlstate '42501' then
    null;
  end;
  if (select status from public.appointments where id=v_appointment) <> 'requested'
     or (select status from public.training_enrolments where id=v_enrolment) <> 'requested' then
    raise exception 'Non-owner changed a request before rejection';
  end if;

  perform set_config('request.jwt.claim.sub',v_owner::text,true);
  perform public.cbbs_owner_decline_appointment(v_appointment,'Unable to accommodate this time.');
  perform public.cbbs_owner_decline_training_enrolment(v_enrolment,'Please contact us about another date.');

  if (select status from public.appointments where id=v_appointment) <> 'declined'
     or (select status from public.training_enrolments where id=v_enrolment) <> 'declined' then
    raise exception 'Owner decline did not update both request statuses';
  end if;

  if (select owner_response from public.appointments where id=v_appointment) <> 'Unable to accommodate this time.'
     or (select owner_response from public.training_enrolments where id=v_enrolment) <> 'Please contact us about another date.'
     or (select reviewed_by from public.appointments where id=v_appointment) <> v_owner
     or (select reviewed_by from public.training_enrolments where id=v_enrolment) <> v_owner then
    raise exception 'Owner response or reviewer metadata was not persisted';
  end if;

  if (select count(*) from public.audit_events
      where entity_id in (v_appointment,v_enrolment)
        and action in ('appointment.declined','training_enrolment.declined')) <> 2 then
    raise exception 'Decline audit events were not recorded';
  end if;

  -- Idempotent retries do not create duplicate audit events.
  perform public.cbbs_owner_decline_appointment(v_appointment,null);
  if (select count(*) from public.audit_events where entity_id=v_appointment and action='appointment.declined') <> 1 then
    raise exception 'Repeated decline created a duplicate audit event';
  end if;
  reset role;
end;
$$;
select 'CBBS owner decline tests passed' as result;
