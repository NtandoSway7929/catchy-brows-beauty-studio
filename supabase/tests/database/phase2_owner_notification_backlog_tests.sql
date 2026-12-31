-- Owner notification backlog review, expiry and concurrency-boundary tests.
-- Run as postgres after all CBBS migrations.

begin;

do $cbbs_owner_notification_backlog_tests$
declare
  v_owner_id uuid := '52000000-0000-4000-8000-000000000001';
  v_non_owner_id uuid := '52000000-0000-4000-8000-000000000002';
  v_email_old_id uuid;
  v_whatsapp_old_id uuid;
  v_email_recent_id uuid;
  v_internal_id uuid;
  v_processing_id uuid;
  v_sent_id uuid;
  v_projection jsonb;
  v_result jsonb;
  v_audits integer;
  v_row jsonb;
begin
  insert into auth.users(id,email,email_confirmed_at) values
    (v_owner_id,'backlog-owner@example.invalid',clock_timestamp()),
    (v_non_owner_id,'backlog-customer@example.invalid',clock_timestamp());
  insert into public.user_roles(user_id,role) values(v_owner_id,'owner');

  insert into public.notification_outbox(
    idempotency_key,event_type,recipient_email,channel,purpose,payload,
    status,created_at,available_at,last_error_code
  ) values (
    'backlog-old-email','appointment.confirmed','private@example.invalid',
    'email','transactional','{}'::jsonb,'pending',
    clock_timestamp() - interval '4 days',clock_timestamp() - interval '4 days',null
  ) returning id into v_email_old_id;

  insert into public.notification_outbox(
    idempotency_key,event_type,recipient_phone,channel,purpose,payload,
    status,created_at,available_at,last_error_code
  ) values (
    'backlog-old-whatsapp','appointment.confirmed','+27820000000',
    'whatsapp','transactional','{}'::jsonb,'failed',
    clock_timestamp() - interval '3 days',clock_timestamp() + interval '1 hour','temporary_failure'
  ) returning id into v_whatsapp_old_id;

  insert into public.notification_outbox(
    idempotency_key,event_type,recipient_email,channel,purpose,payload,
    status,created_at,available_at
  ) values (
    'backlog-recent-email','appointment.confirmed','recent@example.invalid',
    'email','transactional','{}'::jsonb,'pending',
    clock_timestamp() - interval '2 hours',clock_timestamp()
  ) returning id into v_email_recent_id;

  insert into public.notification_outbox(
    idempotency_key,event_type,channel,purpose,payload,status,created_at,available_at
  ) values (
    'backlog-internal','appointment.requested','internal','transactional','{}'::jsonb,
    'pending',clock_timestamp() - interval '5 days',clock_timestamp() - interval '5 days'
  ) returning id into v_internal_id;

  insert into public.notification_outbox(
    idempotency_key,event_type,recipient_email,channel,purpose,payload,
    status,attempts,created_at,available_at,locked_at,lease_token,lease_expires_at
  ) values (
    'backlog-processing','appointment.confirmed','processing@example.invalid',
    'email','transactional','{}'::jsonb,'processing',1,
    clock_timestamp() - interval '5 days',clock_timestamp() - interval '5 days',
    clock_timestamp() - interval '2 minutes',gen_random_uuid(),clock_timestamp() - interval '1 minute'
  ) returning id into v_processing_id;

  insert into public.notification_outbox(
    idempotency_key,event_type,recipient_email,channel,purpose,payload,
    status,created_at,available_at,sent_at
  ) values (
    'backlog-sent','appointment.confirmed','sent@example.invalid',
    'email','transactional','{}'::jsonb,'sent',
    clock_timestamp() - interval '5 days',clock_timestamp() - interval '5 days',clock_timestamp()
  ) returning id into v_sent_id;

  perform set_config('request.jwt.claim.sub',v_owner_id::text,true);
  set local role authenticated;

  v_projection := public.cbbs_owner_notification_backlog(100);
  if (v_projection->'summary'->>'pending_email')::integer <> 2
     or (v_projection->'summary'->>'failed_whatsapp')::integer <> 1
     or (v_projection->'summary'->>'processing_email')::integer <> 1 then
    raise exception 'Backlog channel/status counters are incorrect: %',v_projection->'summary';
  end if;
  if jsonb_array_length(v_projection->'rows') <> 3 then
    raise exception 'Backlog list must contain pending/failed email and WhatsApp only';
  end if;
  if v_projection::text like '%private@example.invalid%'
     or v_projection::text like '%private payload%'
     or v_projection::text like '%recipient_email%'
     or v_projection::text like '%payload%' then
    raise exception 'Backlog projection exposed recipient fields or raw payload';
  end if;

  select value into v_row
  from jsonb_array_elements(v_projection->'rows') as rows(value)
  where value->>'notification_id' = v_email_old_id::text;
  if v_row is null
     or v_row->>'can_expire' <> 'true'
     or v_row->>'channel' <> 'email'
     or v_row->>'queue_status' <> 'pending' then
    raise exception 'Old email row was not safely marked eligible';
  end if;

  select value into v_row
  from jsonb_array_elements(v_projection->'rows') as rows(value)
  where value->>'notification_id' = v_email_recent_id::text;
  if v_row is null or v_row->>'can_expire' <> 'false' then
    raise exception 'Recent notification was incorrectly marked eligible for expiry';
  end if;

  v_result := public.cbbs_owner_expire_notification_backlog(
    array[
      v_email_old_id,
      v_whatsapp_old_id,
      v_email_recent_id,
      v_internal_id,
      v_processing_id,
      v_sent_id
    ]::uuid[],
    'Stale queued message no longer required'
  );
  if (v_result->>'expired_count')::integer <> 2
     or (v_result->>'skipped_count')::integer <> 4 then
    raise exception 'Expiry result did not distinguish expired from skipped IDs: %',v_result;
  end if;

  -- Verify underlying state as the privileged test role. The owner session
  -- deliberately has no direct SELECT privilege on notification_outbox.
  reset role;

  if (select status from public.notification_outbox where id=v_email_old_id) <> 'cancelled'
     or (select status from public.notification_outbox where id=v_whatsapp_old_id) <> 'cancelled' then
    raise exception 'Eligible stale external notifications were not cancelled';
  end if;
  if (select status from public.notification_outbox where id=v_email_recent_id) <> 'pending'
     or (select status from public.notification_outbox where id=v_internal_id) <> 'pending'
     or (select status from public.notification_outbox where id=v_processing_id) <> 'processing'
     or (select status from public.notification_outbox where id=v_sent_id) <> 'sent' then
    raise exception 'Expiry changed a recent, internal, processing or sent notification';
  end if;

  select count(*) into v_audits
  from public.audit_events a
  where a.action = 'notification.backlog.expired'
    and a.entity_type = 'notification_outbox'
    and a.entity_id in (v_email_old_id,v_whatsapp_old_id)
    and a.actor_user_id = v_owner_id
    and a.details->>'reason' = 'Stale queued message no longer required'
    and a.details->>'minimum_age_hours' = '24';
  if v_audits <> 2 then
    raise exception 'Each expired notification must have an owner audit record';
  end if;

  if has_function_privilege('anon','public.cbbs_owner_notification_backlog(integer)','EXECUTE')
     or has_function_privilege('anon','public.cbbs_owner_expire_notification_backlog(uuid[],text)','EXECUTE') then
    raise exception 'Backlog owner RPCs are exposed to anonymous/PUBLIC callers';
  end if;
  if has_function_privilege('authenticated','public.cbbs_owner_notification_backlog(integer)','EXECUTE') is not true
     or has_function_privilege('authenticated','public.cbbs_owner_expire_notification_backlog(uuid[],text)','EXECUTE') is not true then
    raise exception 'Authenticated owner RPC grants are missing';
  end if;
  if has_table_privilege('authenticated','public.notification_outbox','SELECT') then
    raise exception 'Authenticated users gained direct outbox table access';
  end if;

  perform set_config('request.jwt.claim.sub',v_non_owner_id::text,true);
  set local role authenticated;
  begin
    perform public.cbbs_owner_notification_backlog(100);
    raise exception 'Non-owner was allowed to inspect notification backlog';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.cbbs_owner_expire_notification_backlog(
      array[v_email_recent_id]::uuid[],'Non-owner should not be allowed'
    );
    raise exception 'Non-owner was allowed to expire notification backlog';
  exception when insufficient_privilege then null;
  end;
  reset role;
end;
$cbbs_owner_notification_backlog_tests$;

rollback;
select 'CBBS owner notification backlog tests passed' as result;
