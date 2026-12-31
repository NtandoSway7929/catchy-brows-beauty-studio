-- Notification outbox lease and acknowledgement regression tests.
-- Run as postgres after all CBBS migrations.

begin;

do $$
declare
  v_id uuid := gen_random_uuid();
  v_internal_id uuid := gen_random_uuid();
  v_whatsapp_id uuid := gen_random_uuid();
  v_whatsapp_claim record;
  v_authorization record;
  v_internal_lease uuid;
  v_claim record;
  v_retry_claim record;
  v_attempt_count integer;
  v_test_owner_id uuid := '52000000-0000-4000-8000-000000000005';
begin
  -- This test isolates lease mechanics after seeding the private channel gate
  -- as approved. The separate release-gate suite verifies owner approval.
  insert into auth.users(id,email,email_confirmed_at) values
    (v_test_owner_id,'notification-lease-test-owner@example.invalid',clock_timestamp());
  update app_private.notification_channel_release_gates
  set state = 'ready',
      review_started_at = clock_timestamp() - interval '1 hour',
      approved_at = clock_timestamp(),
      approved_by = v_test_owner_id,
      approval_reason = 'Approved test fixture for lease regression',
      reviewed_item_count = 0
  where channel in ('email','whatsapp');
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

  insert into public.notification_outbox(
    id, idempotency_key, event_type, recipient_phone, channel, purpose, payload
  ) values (
    v_whatsapp_id, 'test-whatsapp-notification-' || v_whatsapp_id::text,
    'appointment.confirmed', '+27820000000', 'whatsapp', 'transactional',
    jsonb_build_object('message','test whatsapp')
  );

  -- An email-only worker must not lease an otherwise eligible WhatsApp row
  -- or the internal owner inbox, even when both are pending.
  select * into v_claim
  from public.cbbs_claim_notification_batch(10, 30, array['email']::text[])
  where notification_id = v_id;

  if v_claim.notification_id is null or v_claim.notification_id <> v_id
     or v_claim.channel <> 'email'
     or v_claim.lease_token is null
     or v_claim.attempt_number <> 1 then
    raise exception 'External notification was not claimed with a valid lease';
  end if;

  if exists (
    select 1 from public.cbbs_claim_notification_batch(100,30,array['email']::text[])
    where notification_id in (v_whatsapp_id,v_internal_id)
  ) then
    raise exception 'Email-only dispatch claimed a WhatsApp or internal notification';
  end if;

  if (select status from public.notification_outbox where id = v_whatsapp_id) <> 'pending'
     or (select attempts from public.notification_outbox where id = v_whatsapp_id) <> 0 then
    raise exception 'Email-only dispatch modified a pending WhatsApp notification';
  end if;

  -- Enable WhatsApp in isolation. The email and internal rows must not be
  -- leased by this channel-specific claim.
  select * into v_whatsapp_claim
  from public.cbbs_claim_notification_batch(10,30,array['whatsapp']::text[])
  where notification_id = v_whatsapp_id;
  if v_whatsapp_claim.notification_id is null
     or v_whatsapp_claim.channel <> 'whatsapp'
     or v_whatsapp_claim.lease_token is null then
    raise exception 'WhatsApp-only dispatch did not claim its eligible message';
  end if;
  if exists (
    select 1 from public.cbbs_claim_notification_batch(100,30,array['whatsapp']::text[])
    where notification_id in (v_id,v_internal_id)
  ) then
    raise exception 'WhatsApp-only dispatch claimed an email or internal notification';
  end if;

  -- Unsupported channels and malformed lists must fail closed.
  begin
    perform * from public.cbbs_claim_notification_batch(1,30,array['internal']::text[]);
    raise exception 'Internal channel was accepted as an external dispatch filter';
  exception when sqlstate '22023' then null;
  end;
  begin
    perform * from public.cbbs_claim_notification_batch(1,30,null::text[]);
    raise exception 'Null channel filter was accepted';
  exception when sqlstate '22023' then null;
  end;
  begin
    perform * from public.cbbs_claim_notification_batch(1,30,array['email','email']::text[]);
    raise exception 'Duplicate channel filter was accepted';
  exception when sqlstate '22023' then null;
  end;

  if exists (
    select 1 from public.cbbs_claim_notification_batch(100,30,array['email','whatsapp']::text[])
    where notification_id = v_internal_id
  ) then
    raise exception 'Internal owner inbox notification was exposed to the external delivery worker';
  end if;

  if (select status from public.notification_outbox where id = v_internal_id) <> 'pending'
     or (select attempts from public.notification_outbox where id = v_internal_id) <> 0
     or (select lease_token from public.notification_outbox where id = v_internal_id) is not null then
    raise exception 'Internal owner inbox notification was leased or modified by external dispatch';
  end if;

  -- Even if an internal record somehow obtains a processing lease, the final
  -- pre-send authorization checkpoint must cancel it rather than expose it.
  update public.notification_outbox
  set status = 'processing',
      locked_at = clock_timestamp(),
      lease_token = gen_random_uuid(),
      lease_expires_at = clock_timestamp() + interval '30 seconds'
  where id = v_internal_id
  returning lease_token into v_internal_lease;
  select * into v_authorization
  from public.cbbs_authorize_notification_send(v_internal_id,v_internal_lease);
  if v_authorization.authorized is not false
     or v_authorization.reason <> 'channel_not_supported'
     or (select status from public.notification_outbox where id=v_internal_id) <> 'cancelled'
     or (select last_error_code from public.notification_outbox where id=v_internal_id) <> 'external_channel_not_supported' then
    raise exception 'Internal owner inbox event passed the final external dispatch authorization check';
  end if;

  if (select status from public.notification_outbox where id = v_id) <> 'processing' then
    raise exception 'Claim did not move notification to processing';
  end if;

  -- Failure must record an attempt and schedule an explicit future retry.
  perform public.cbbs_complete_notification_attempt(
    v_whatsapp_id, v_whatsapp_claim.lease_token, 'sent', null, 'whatsapp-test-provider-ref', null
  );

  if (select status from public.notification_outbox where id = v_whatsapp_id) <> 'sent' then
    raise exception 'WhatsApp-only notification was not acknowledged';
  end if;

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

  delete from public.notification_attempts where notification_id in (v_id, v_whatsapp_id);
  delete from public.notification_outbox where id in (v_id, v_whatsapp_id, v_internal_id);
end;
$$;

rollback;

select 'CBBS notification outbox lease tests passed' as result;
