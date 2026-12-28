-- Verify CBBS appointment lifecycle event production and six-hour reminder queueing.
begin;

do $$
declare
  v_owner_id uuid := '7a000000-0000-4000-8000-000000000001';
  v_customer_email_id uuid;
  v_customer_whatsapp_id uuid;
  v_appointment_id uuid;
  v_declined_appointment_id uuid;
  v_reschedule_appointment_id uuid;
  v_reschedule_request_id uuid;
  v_second_reschedule_id uuid;
  v_reminder_appointment_id uuid;
  v_count integer;
  v_email_count integer;
  v_whatsapp_count integer;
  v_old_start timestamptz;
  v_new_start timestamptz;
begin
  insert into auth.users(id,email,email_confirmed_at)
  values (v_owner_id,'appointment-notification-owner@example.invalid',clock_timestamp());

  insert into public.customers(full_name,email,phone,email_transactional_enabled)
  values ('Appointment Email Customer','appointment.email@example.invalid',null,true)
  returning id into v_customer_email_id;

  insert into public.appointments(
    customer_id,status,requested_start_at,requested_end_at,location_type
  ) values (
    v_customer_email_id,'requested',clock_timestamp()+interval '2 days',
    null,'studio'
  ) returning id into v_appointment_id;

  if not exists (
    select 1 from public.notification_outbox
    where idempotency_key='appointment:'||v_appointment_id::text||':requested:owner'
      and event_type='appointment.requested'
      and channel='internal'
      and purpose='transactional'
  ) then
    raise exception 'Appointment request did not queue an internal owner alert';
  end if;
  if not exists (
    select 1 from public.notification_outbox
    where idempotency_key='appointment:'||v_appointment_id::text||':request-received:email'
      and event_type='appointment.request_received'
      and channel='email'
      and purpose='transactional'
  ) then
    raise exception 'Appointment request did not queue the customer email acknowledgement';
  end if;
  if exists (
    select 1 from public.notification_outbox
    where idempotency_key like 'appointment:'||v_appointment_id::text||':request-received:whatsapp'
  ) then
    raise exception 'Phone number without recorded WhatsApp transactional consent was messaged';
  end if;

  update public.appointments
  set requested_end_at=requested_start_at+interval '1 hour',
      status='confirmed',
      confirmed_at=clock_timestamp()
  where id=v_appointment_id;

  if not exists (
    select 1 from public.notification_outbox
    where idempotency_key='appointment:'||v_appointment_id::text||':confirmed:email'
      and event_type='appointment.confirmed'
  ) then
    raise exception 'Appointment confirmation did not queue the customer email';
  end if;

  update public.appointments set owner_response='Reviewed by owner'
  where id=v_appointment_id;
  select count(*) into v_email_count
  from public.notification_outbox
  where idempotency_key='appointment:'||v_appointment_id::text||':confirmed:email';
  if v_email_count <> 1 then
    raise exception 'Unrelated appointment updates duplicated a confirmation notification';
  end if;

  insert into public.customers(
    full_name,email,phone,email_transactional_enabled,whatsapp_transactional_consent_at
  ) values (
    'Appointment WhatsApp Customer','appointment.whatsapp@example.invalid','082 111 2233',true,clock_timestamp()
  ) returning id into v_customer_whatsapp_id;

  insert into public.appointments(
    customer_id,status,requested_start_at,requested_end_at,location_type
  ) values (
    v_customer_whatsapp_id,'requested',clock_timestamp()+interval '2 days',
    null,'house_call'
  ) returning id into v_declined_appointment_id;

  if not exists (
    select 1 from public.notification_outbox
    where idempotency_key='appointment:'||v_declined_appointment_id::text||':request-received:whatsapp'
      and event_type='appointment.request_received'
      and channel='whatsapp'
  ) then
    raise exception 'Explicit WhatsApp transactional consent was not respected for the request acknowledgement';
  end if;

  update public.appointments
  set status='declined', reviewed_by=v_owner_id, reviewed_at=clock_timestamp()
  where id=v_declined_appointment_id;

  if not exists (
    select 1 from public.notification_outbox
    where idempotency_key='appointment:'||v_declined_appointment_id::text||':declined:whatsapp'
      and event_type='appointment.declined'
  ) then
    raise exception 'Appointment decline did not queue a WhatsApp customer notice';
  end if;

  insert into public.appointments(
    customer_id,status,requested_start_at,requested_end_at,location_type
  ) values (
    v_customer_whatsapp_id,'requested',clock_timestamp()+interval '3 days',
    clock_timestamp()+interval '3 days 1 hour','studio'
  ) returning id into v_reschedule_appointment_id;

  update public.appointments set status='confirmed', confirmed_at=clock_timestamp()
  where id=v_reschedule_appointment_id;

  select requested_start_at into v_old_start
  from public.appointments where id=v_reschedule_appointment_id;
  v_new_start := v_old_start+interval '1 day';

  insert into public.appointment_reschedule_requests(
    appointment_id,customer_id,proposed_start_at,proposed_end_at,customer_message
  ) values (
    v_reschedule_appointment_id,v_customer_whatsapp_id,
    v_new_start,v_new_start+interval '1 hour','Please move my appointment.'
  ) returning id into v_reschedule_request_id;

  if not exists (
    select 1 from public.notification_outbox
    where idempotency_key='appointment-reschedule:'||v_reschedule_request_id::text||':requested:owner'
      and event_type='appointment.reschedule_requested'
      and channel='internal'
  ) then
    raise exception 'Reschedule request did not queue an owner alert';
  end if;
  if not exists (
    select 1 from public.notification_outbox
    where idempotency_key='appointment-reschedule:'||v_reschedule_request_id::text||':received:email'
      and event_type='appointment.reschedule_received'
  ) then
    raise exception 'Reschedule request did not queue a customer acknowledgement';
  end if;

  update public.appointments
  set requested_start_at=v_new_start,
      requested_end_at=v_new_start+interval '1 hour'
  where id=v_reschedule_appointment_id;
  update public.appointment_reschedule_requests
  set status='approved', reviewed_at=clock_timestamp(), reviewed_by=v_owner_id
  where id=v_reschedule_request_id;

  if not exists (
    select 1 from public.notification_outbox
    where idempotency_key='appointment-reschedule:'||v_reschedule_request_id::text||':approved:whatsapp'
      and event_type='appointment.reschedule_approved'
  ) then
    raise exception 'Approved reschedule did not queue a customer WhatsApp notice';
  end if;

  insert into public.appointment_reschedule_requests(
    appointment_id,customer_id,proposed_start_at,proposed_end_at
  ) values (
    v_reschedule_appointment_id,v_customer_whatsapp_id,
    v_new_start+interval '2 days',v_new_start+interval '2 days 1 hour'
  ) returning id into v_second_reschedule_id;

  update public.appointment_reschedule_requests
  set status='declined', reviewed_at=clock_timestamp(), reviewed_by=v_owner_id
  where id=v_second_reschedule_id;

  if not exists (
    select 1 from public.notification_outbox
    where idempotency_key='appointment-reschedule:'||v_second_reschedule_id::text||':declined:email'
      and event_type='appointment.reschedule_declined'
  ) then
    raise exception 'Declined reschedule did not queue a customer email notice';
  end if;

  insert into public.appointments(
    customer_id,status,requested_start_at,requested_end_at,location_type
  ) values (
    v_customer_whatsapp_id,'requested',clock_timestamp()+interval '6 hours',
    clock_timestamp()+interval '7 hours','studio'
  ) returning id into v_reminder_appointment_id;

  update public.appointments
  set status='confirmed', confirmed_at=clock_timestamp()
  where id=v_reminder_appointment_id;

  set local role service_role;
  select public.cbbs_enqueue_due_appointment_reminders() into v_count;
  reset role;

  if v_count <> 2 then
    raise exception 'Six-hour reminder should enqueue one email and one consented WhatsApp message; got %',v_count;
  end if;

  set local role service_role;
  select public.cbbs_enqueue_due_appointment_reminders() into v_count;
  reset role;

  if v_count <> 0 then
    raise exception 'Repeated six-hour reminder run created duplicate messages';
  end if;

  select count(*) into v_whatsapp_count
  from public.notification_outbox
  where event_type='appointment.reminder_6h'
    and idempotency_key like 'appointment:'||v_reminder_appointment_id::text||':reminder-6h:%'
    and channel='whatsapp'
    and purpose='transactional';
  if v_whatsapp_count <> 1 then
    raise exception 'Reminder idempotency or WhatsApp channel routing failed';
  end if;

  -- A later approved time change invalidates a reminder still waiting in the outbox.
  update public.appointments
  set requested_start_at=requested_start_at+interval '1 day',
      requested_end_at=requested_end_at+interval '1 day'
  where id=v_reminder_appointment_id;

  if exists (
    select 1 from public.notification_outbox
    where event_type='appointment.reminder_6h'
      and idempotency_key like 'appointment:'||v_reminder_appointment_id::text||':reminder-6h:%'
      and status in ('pending','failed','processing')
  ) then
    raise exception 'Outdated six-hour reminder remained active after the appointment time changed';
  end if;

  if has_function_privilege('anon','public.cbbs_enqueue_due_appointment_reminders()','EXECUTE')
     or has_function_privilege('authenticated','public.cbbs_enqueue_due_appointment_reminders()','EXECUTE') then
    raise exception 'Appointment reminder enqueue function is exposed to API roles';
  end if;
  if not has_function_privilege('service_role','public.cbbs_enqueue_due_appointment_reminders()','EXECUTE') then
    raise exception 'Service role cannot execute the appointment reminder enqueue function';
  end if;
end;
$$;

rollback;
select 'CBBS appointment lifecycle notification tests passed' as result;
