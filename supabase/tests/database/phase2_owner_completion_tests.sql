-- Owner-only completion tests for appointment, training and event bookings.
do $$
declare
  v_owner uuid := '60000000-0000-4000-8000-000000000006';
  v_non_owner uuid := '60000000-0000-4000-8000-000000000007';
  v_customer uuid; v_category uuid; v_service uuid; v_programme uuid; v_session uuid;
  v_appointment uuid; v_enrolment uuid; v_enquiry uuid; v_quote uuid; v_booking uuid;
  v_claimed_id uuid; v_claimed_path text;\n  v_claimed_id uuid; v_claimed_path text;
  v_start timestamptz := clock_timestamp()-interval '3 hours';
  v_end timestamptz := clock_timestamp()-interval '2 hours';
begin
  insert into auth.users(id,email) values
    (v_owner,'completion-owner@example.invalid'),(v_non_owner,'completion-non-owner@example.invalid');
  insert into public.user_roles(user_id,role) values(v_owner,'owner');
  insert into public.customers(full_name,email) values('Completion Customer','completion@example.invalid') returning id into v_customer;
  select id into v_category from public.service_categories limit 1;
  insert into public.services(category_id,slug,name) values(v_category,'ci-completion-service','Completion Service') returning id into v_service;
  insert into public.appointments(customer_id,status,requested_start_at,requested_end_at)
  values(v_customer,'confirmed',v_start,v_end) returning id into v_appointment;
  insert into public.appointment_items(appointment_id,service_id,service_name_snapshot,price_label_snapshot,minimum_amount_snapshot,maximum_amount_snapshot)
  values(v_appointment,v_service,'Completion Service','R100',100,100);
  insert into public.calendar_allocations(appointment_id,starts_at,ends_at) values(v_appointment,v_start,v_end);
  insert into public.appointment_reference_images(appointment_id,object_path,content_type,size_bytes,status)
  values(v_appointment,v_appointment::text || '/reference.webp','image/webp',1024,'ready');\n  insert into public.appointment_reference_images(appointment_id,object_path,content_type,size_bytes,status)\n  values(v_appointment,v_appointment::text || '/reference.webp','image/webp',1024,'ready');

  insert into public.training_programmes(slug,name,fee_amount) values('ci-completion-training','Completion Training',500) returning id into v_programme;
  insert into public.training_sessions(programme_id,scheduled_date,starts_at,ends_at,capacity,status)
  values(v_programme,current_date-1,v_start,v_end,5,'completed') returning id into v_session;
  insert into public.training_enrolments(session_id,customer_id,status) values(v_session,v_customer,'confirmed') returning id into v_enrolment;
  insert into public.calendar_allocations(training_enrolment_id,starts_at,ends_at) values(v_enrolment,v_start,v_end);

  insert into public.event_enquiries(customer_id,event_type,event_date,group_size)
  values(v_customer,'Private event',current_date-1,2) returning id into v_enquiry;
  insert into public.event_quotes(enquiry_id,quote_reference,total_amount,deposit_percentage,status)
  values(v_enquiry,'CI-COMPLETE-001',1000,30,'accepted') returning id into v_quote;
  insert into public.event_bookings(quote_id,customer_id,event_date,starts_at,ends_at,group_size)
  values(v_quote,v_customer,current_date-1,v_start,v_end,2) returning id into v_booking;
  insert into public.calendar_allocations(event_booking_id,starts_at,ends_at) values(v_booking,v_start,v_end);

  set local role authenticated;
  perform set_config('request.jwt.claim.sub',v_non_owner::text,true);
  begin
    perform public.cbbs_owner_complete_booking('appointment',v_appointment);
    raise exception 'Non-owner unexpectedly completed appointment';
  exception when sqlstate '42501' then null; end;
  if (select status from public.appointments where id=v_appointment)<>'confirmed' then
    raise exception 'Non-owner changed appointment status';
  end if;

  perform set_config('request.jwt.claim.sub',v_owner::text,true);
  perform public.cbbs_owner_complete_booking('appointment',v_appointment);
  perform public.cbbs_owner_complete_booking('training',v_enrolment);
  perform public.cbbs_owner_complete_booking('event',v_booking);

  if (select status from public.appointments where id=v_appointment)<>'completed'
     or (select status from public.training_enrolments where id=v_enrolment)<>'completed'
     or (select status from public.event_bookings where id=v_booking)<>'completed' then
    raise exception 'Completion did not update all booking states';
  end if;
  if (select count(*) from public.calendar_allocations
      where (appointment_id=v_appointment or training_enrolment_id=v_enrolment or event_booking_id=v_booking)
      and status='released' and release_reason='completed')<>3 then
    raise exception 'Completion did not release all calendar allocations';
  end if;
  if (select status from public.appointment_reference_images where appointment_id=v_appointment)<>'deletion_pending' then
    raise exception 'Appointment completion did not queue its reference image for deletion';
  end if;
  if (select count(*) from public.audit_events where entity_id in (v_appointment,v_enrolment,v_booking)
      and action in ('appointment.completed','training_enrolment.completed','event_booking.completed'))<>3 then
    raise exception 'Completion audit records missing';
  end if;
  perform public.cbbs_owner_complete_booking('appointment',v_appointment);
  if (select count(*) from public.audit_events where entity_id=v_appointment and action='appointment.completed')<>1 then
    raise exception 'Completion retry duplicated audit event';
  end if;

  -- Only service_role may claim, retry or finalize deletion work.
  perform set_config('request.jwt.claim.role','service_role',true);
  set local role service_role;
  select appointment_id, object_path into v_claimed_id, v_claimed_path
  from public.cbbs_claim_appointment_reference_image_deletions(10);
  if v_claimed_id is distinct from v_appointment or v_claimed_path<>v_appointment::text || '/reference.webp' then
    raise exception 'Reference image deletion claim returned the wrong object';
  end if;
  if (select delete_attempts from public.appointment_reference_images where appointment_id=v_appointment)<>1 then
    raise exception 'Reference image deletion attempt was not counted';
  end if;
  if not public.cbbs_fail_appointment_reference_image_deletion(v_appointment,'storage_remove_failed') then
    raise exception 'Reference image deletion failure was not recorded';
  end if;
  if (select deletion_claimed_at from public.appointment_reference_images where appointment_id=v_appointment) is not null then
    raise exception 'Failed reference image deletion was not released for retry';
  end if;
  select appointment_id into v_claimed_id
  from public.cbbs_claim_appointment_reference_image_deletions(10);
  if v_claimed_id is distinct from v_appointment then
    raise exception 'Failed reference image deletion was not retryable';
  end if;
  if not public.cbbs_finalize_appointment_reference_image_deletion(v_appointment) then
    raise exception 'Verified reference image deletion could not be finalized';
  end if;
  if exists(select 1 from public.appointment_reference_images where appointment_id=v_appointment) then
    raise exception 'Reference image metadata remained after finalization';
  end if;
  if (select count(*) from public.audit_events where entity_id=v_appointment and action='appointment.reference_image_deleted')<>1 then
    raise exception 'Reference image deletion audit event missing or duplicated';
  end if;
  reset role;
end;
$$;
select 'CBBS owner completion tests passed' as result;
