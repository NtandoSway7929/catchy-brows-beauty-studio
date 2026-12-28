-- Training enrolment lifecycle notifications: owner inbox, customer outbox, consent and idempotency.
begin;

do $cbbs_training_notification_tests$
declare
  v_owner_id uuid := '72000000-0000-4000-8000-000000000001';
  v_customer_email_id uuid;
  v_customer_whatsapp_id uuid;
  v_programme_id uuid;
  v_session_id uuid;
  v_enrolment_id uuid;
  v_declined_id uuid;
  v_owner_request_id uuid;
  v_owner_confirmed_id uuid;
  v_owner_declined_id uuid;
  v_date date := (clock_timestamp() at time zone 'Africa/Johannesburg')::date + 14;
  v_start timestamptz;
  v_row record;
  v_count integer;
begin
  insert into auth.users(id,email,email_confirmed_at)
  values (v_owner_id,'training-notification-owner@example.invalid',clock_timestamp());
  insert into public.user_roles(user_id,role) values (v_owner_id,'owner');

  insert into public.customers(full_name,email,phone,email_transactional_enabled)
  values ('Training Email Customer','training.email@example.invalid','082 111 0001',true)
  returning id into v_customer_email_id;

  insert into public.customers(
    full_name,email,phone,email_transactional_enabled,whatsapp_transactional_consent_at
  ) values (
    'Training WhatsApp Customer','training.whatsapp@example.invalid','082 111 0002',false,clock_timestamp()
  ) returning id into v_customer_whatsapp_id;

  insert into public.training_programmes(slug,name,fee_amount,is_published,is_active)
  values ('notification-test-programme','Notification Test Programme',1500,true,true)
  returning id into v_programme_id;

  v_start := (v_date::timestamp + time '10:00') at time zone 'Africa/Johannesburg';
  insert into public.training_sessions(
    programme_id,session_name,scheduled_date,starts_at,ends_at,capacity,fee_amount,status
  ) values (
    v_programme_id,'Notification Test Session',v_date,v_start,v_start+interval '2 hours',8,null,'scheduled'
  ) returning id into v_session_id;

  insert into public.training_enrolments(
    session_id,customer_id,status,seats_requested,customer_message
  ) values (
    v_session_id,v_customer_email_id,'requested',2,'Private enrolment note must never appear in notification copy'
  ) returning id into v_enrolment_id;

  select id into v_owner_request_id
  from public.notification_outbox
  where idempotency_key='training-enrolment:'||v_enrolment_id::text||':requested:owner'
    and event_type='training.enrolment_requested'
    and channel='internal'
    and purpose='transactional';
  if v_owner_request_id is null then
    raise exception 'Training enrolment request did not queue an owner inbox alert';
  end if;

  if not exists (
    select 1 from public.notification_outbox
    where idempotency_key='training-enrolment:'||v_enrolment_id::text||':received:email'
      and event_type='training.enrolment_received'
      and channel='email'
      and purpose='transactional'
  ) then
    raise exception 'Training request did not queue the transactional email receipt';
  end if;
  if exists (
    select 1 from public.notification_outbox
    where idempotency_key like 'training-enrolment:'||v_enrolment_id::text||':received:whatsapp'
  ) then
    raise exception 'Training request treated a phone number as WhatsApp consent';
  end if;

  update public.training_enrolments
  set status='confirmed',
      confirmed_at=clock_timestamp(),
      payment_deadline_at=v_start-interval '7 days'
  where id=v_enrolment_id;

  select id into v_owner_confirmed_id
  from public.notification_outbox
  where idempotency_key='training-enrolment:'||v_enrolment_id::text||':confirmed:owner'
    and event_type='training.enrolment_confirmed'
    and channel='internal';
  if v_owner_confirmed_id is null then
    raise exception 'Training confirmation did not queue an owner inbox event';
  end if;
  if not exists (
    select 1 from public.notification_outbox
    where idempotency_key='training-enrolment:'||v_enrolment_id::text||':confirmed:email'
      and event_type='training.enrolment_confirmed'
      and channel='email'
  ) then
    raise exception 'Training confirmation did not queue the customer email';
  end if;

  update public.training_enrolments set owner_response='Private owner response must not be echoed'
  where id=v_enrolment_id;
  select count(*) into v_count
  from public.notification_outbox
  where idempotency_key like 'training-enrolment:'||v_enrolment_id::text||':confirmed:%';
  if v_count <> 2 then
    raise exception 'Unrelated enrolment updates duplicated the confirmation notices; found %',v_count;
  end if;

  insert into public.training_enrolments(
    session_id,customer_id,status,seats_requested,customer_message
  ) values (
    v_session_id,v_customer_whatsapp_id,'awaiting_review',1,'Another private note'
  ) returning id into v_declined_id;

  if not exists (
    select 1 from public.notification_outbox
    where idempotency_key='training-enrolment:'||v_declined_id::text||':received:whatsapp'
      and event_type='training.enrolment_received'
      and channel='whatsapp'
  ) then
    raise exception 'Explicit WhatsApp transactional consent was not respected for the training receipt';
  end if;
  if exists (
    select 1 from public.notification_outbox
    where idempotency_key='training-enrolment:'||v_declined_id::text||':received:email'
  ) then
    raise exception 'Email-disabled customer received a training email';
  end if;

  update public.training_enrolments
  set status='declined',owner_response='Private decline explanation'
  where id=v_declined_id;

  select id into v_owner_declined_id
  from public.notification_outbox
  where idempotency_key='training-enrolment:'||v_declined_id::text||':declined:owner'
    and event_type='training.enrolment_declined'
    and channel='internal';
  if v_owner_declined_id is null then
    raise exception 'Training decline did not queue an owner inbox event';
  end if;
  if not exists (
    select 1 from public.notification_outbox
    where idempotency_key='training-enrolment:'||v_declined_id::text||':declined:whatsapp'
      and event_type='training.enrolment_declined'
      and channel='whatsapp'
  ) then
    raise exception 'Training decline did not queue the consented WhatsApp customer update';
  end if;

  perform set_config('request.jwt.claim.sub',v_owner_id::text,true);
  set local role authenticated;

  select * into v_row
  from public.cbbs_owner_notification_inbox(50,false)
  where notification_id=v_owner_request_id;
  if v_row.title <> 'New training enrolment request'
     or v_row.severity <> 'info'
     or v_row.summary not like 'A customer has requested a place on a training session.%'
     or v_row.read_at is not null then
    raise exception 'Training request was not safely projected into the owner inbox';
  end if;

  select * into v_row
  from public.cbbs_owner_notification_inbox(50,false)
  where notification_id=v_owner_confirmed_id;
  if v_row.title <> 'Training enrolment confirmed'
     or v_row.summary not like 'A training enrolment was confirmed.%' then
    raise exception 'Training confirmation was not projected into the owner inbox';
  end if;

  select * into v_row
  from public.cbbs_owner_notification_inbox(50,false)
  where notification_id=v_owner_declined_id;
  if v_row.title <> 'Training enrolment declined'
     or v_row.summary not like 'A training enrolment request was declined.%'
     or v_row.summary like '%Private%' then
    raise exception 'Training decline inbox projection was inaccurate or leaked private text';
  end if;

  if has_function_privilege('anon','app_private.cbbs_enqueue_customer_transactional_message(uuid,text,text,jsonb)','EXECUTE')
     or has_function_privilege('authenticated','app_private.cbbs_enqueue_customer_transactional_message(uuid,text,text,jsonb)','EXECUTE')
     or has_function_privilege('anon','app_private.cbbs_enqueue_owner_internal_message(text,text,uuid,jsonb)','EXECUTE')
     or has_function_privilege('authenticated','app_private.cbbs_enqueue_owner_internal_message(text,text,uuid,jsonb)','EXECUTE') then
    raise exception 'Private notification producer helpers are exposed to API roles';
  end if;

  reset role;
end;
$cbbs_training_notification_tests$;

rollback;
select 'CBBS training enrolment lifecycle notification tests passed' as result;
