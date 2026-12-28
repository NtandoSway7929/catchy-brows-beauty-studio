-- Notification outbox lease and acknowledgement regression tests.
-- Run as postgres after all CBBS migrations.

begin;

do $$
declare
  v_id uuid := gen_random_uuid();
  v_internal_id uuid := gen_random_uuid();
  v_claim record;
  v_retry_claim record;
  v_attempt_count integer;
begin
  insert into public.notification_outbox(
    id, idempotency_key, event_type, recipient_email, channel, purpose, payload
  ) values (
    v_id, 'test-notification-' || v_id::text, 'test.dispatch',
    'delivery-test@example.invalid', 'email', 'transactional',
    jsonb_build_object('message','test')
  );

  insert into public.notification_outbox(
    id, idempotency_key, event_type, channel, purpose, payload
  ) values (
    v_internal_id, 'test-internal-notification-' || v_internal_id::text,
    'appointment.requested', 'internal', 'transactional',
    jsonb_build_object('message','owner inbox only')
  );

  -- A claim exposes the payload only to the service-role worker and records
  -- an expiring token which is required for acknowledgement.
  select * into v_claim
  from public.cbbs_claim_notification_batch(1, 30)
  where notification_id = v_id;

  if v_claim.notification_id is null or v_claim.notification_id <> v_id
     or v_claim.channel <> 'email'
     or v_claim.lease_token is null
     or v_claim.attempt_number <> 1 then
    raise exception 'External notification was not claimed with a valid lease';
  end if;

  if exists (
    select 1 from public.cbbs_claim_notification_batch(100,30)
    where notification_id = v_internal_id
  ) then
    raise exception 'Internal owner inbox notification was exposed to the external delivery worker';
  end if;

  if (select status from public.notification_outbox where id = v_internal_id) <> 'pending'
     or (select attempts from public.notification_outbox where id = v_internal_id) <> 0
     or (select lease_token from public.notification_outbox where id = v_internal_id) is not null then
    raise exception 'Internal owner inbox notification was leased or modified by external dispatch';
  end if;

  if (select status from public.notification_outbox where id = v_id) <> 'processing' then
    raise exception 'Claim did not move notification to processing';
  end if;

  -- Failure must record an attempt and schedule an explicit future retry.
  perform public.cbbs_complete_notification_attempt(
    v_id, v_claim.lease_token, 'failed',
    clock_timestamp() + interval '1 hour', null, 'temporary_delivery_failure'
  );

  if (select status from public.notification_outbox where id = v_id) <> 'failed' then
    raise exception 'Failed delivery did not return notification to failed state';
  end if;

  select count(*) into v_attempt_count
  from public.notification_attempts
  where notification_id = v_id and outcome = 'failed';
  if v_attempt_count <> 1 then
    raise exception 'Failed delivery attempt was not recorded';
  end if;

  -- Force retry eligibility without waiting for the retry window.
  update public.notification_outbox
  set available_at = clock_timestamp() - interval '1 second'
  where id = v_id;

  select * into v_retry_claim
  from public.cbbs_claim_notification_batch(1, 30)
  where notification_id = v_id;

  if v_retry_claim.notification_id is null
     or v_retry_claim.lease_token = v_claim.lease_token
     or v_retry_claim.attempt_number <> 2 then
    raise exception 'Retry did not receive a fresh lease and incremented attempt number';
  end if;

  -- A stale worker cannot acknowledge a notification after its lease changes.
  begin
    perform public.cbbs_complete_notification_attempt(
      v_id, v_claim.lease_token, 'sent', null, 'stale-ref', null
    );
    raise exception 'Stale lease token unexpectedly acknowledged notification';
  exception when sqlstate '55000' then
    null;
  end;

  perform public.cbbs_complete_notification_attempt(
    v_id, v_retry_claim.lease_token, 'sent', null, 'test-provider-ref', null
  );

  if (select status from public.notification_outbox where id = v_id) <> 'sent'
     or (select sent_at from public.notification_outbox where id = v_id) is null then
    raise exception 'Successful delivery was not acknowledged';
  end if;

  select count(*) into v_attempt_count
  from public.notification_attempts
  where notification_id = v_id;
  if v_attempt_count <> 2 then
    raise exception 'Expected exactly two delivery attempt records';
  end if;

  -- A sent notification cannot be claimed again.
  if exists (
    select 1 from public.cbbs_claim_notification_batch(100, 30)
    where notification_id = v_id
  ) then
    raise exception 'Sent notification was unexpectedly reclaimed';
  end if;

  delete from public.notification_attempts where notification_id = v_id;
  delete from public.notification_outbox where id in (v_id, v_internal_id);
end;
$$;

rollback;

select 'CBBS notification outbox lease tests passed' as result;
