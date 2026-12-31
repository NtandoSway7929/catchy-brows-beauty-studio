-- Verify direct-marketing consent enforcement at claim and pre-provider handoff.
begin;

do $$
declare
  v_owner_id uuid := '4a000000-0000-4000-8000-000000000001';
  v_customer_id uuid;
  v_no_consent_id uuid;
  v_tx_id uuid;
  v_known_transactional_id uuid;
  v_unclassified_id uuid;
  v_race_id uuid;
  v_whatsapp_id uuid;
  v_authorized_id uuid;
  v_pending_id uuid;
  v_retry_id uuid;
  v_changed_recipient_id uuid;
  v_inactive_id uuid;
  v_claim record;
  v_race_claim record;
  v_authorized_claim record;
  v_retry_claim record;
  v_check record;
  v_reason text;
  v_status text;
begin
  insert into auth.users(id,email,email_confirmed_at)
  values (v_owner_id,'marketing-enforcement-owner@example.invalid',clock_timestamp());
  insert into public.user_roles(user_id,role) values(v_owner_id,'owner');

  -- This suite isolates consent enforcement; the release-gate suite separately
  -- verifies the owner approval workflow before channels may be claimed.
  update app_private.notification_channel_release_gates
  set state = 'ready',
      review_started_at = clock_timestamp() - interval '1 hour',
      approved_at = clock_timestamp(),
      approved_by = v_owner_id,
      approval_reason = 'Approved disposable fixture for marketing consent tests',
      reviewed_item_count = 0
  where channel in ('email','whatsapp');
  insert into public.customers(full_name,email,phone)
  values ('Marketing Enforcement Customer','marketing.customer@example.invalid','082 222 3344')
  returning id into v_customer_id;

  -- Legacy/general transactional rows remain claimable; unknown new rows do not.
  insert into public.notification_outbox(idempotency_key,event_type,channel,purpose,payload)
  values ('consent-enforcement-transactional','appointment.confirmed','email','transactional',
          jsonb_build_object('message','booking details'))
  returning id into v_tx_id;
  insert into public.notification_outbox(idempotency_key,event_type,channel,payload)
  values ('consent-enforcement-unclassified','unknown.message','email',
          jsonb_build_object('message','unclassified'))
  returning id into v_unclassified_id;

  insert into public.notification_outbox(idempotency_key,event_type,channel,payload)
  values ('consent-enforcement-known-transactional','payment.checkout_late_success_requires_owner_review','internal',
          jsonb_build_object('message','owner review'))
  returning id into v_known_transactional_id;
  -- Keep the explicit appointment transactional fixture in a distinct row.
  insert into public.notification_outbox(
    idempotency_key,event_type,channel,payload,customer_id,purpose,recipient_email
  ) values (
    'consent-enforcement-no-grant','marketing.campaign','email',
    jsonb_build_object('message','marketing'),v_customer_id,'direct_marketing',
    'marketing.customer@example.invalid'
  ) returning id into v_no_consent_id;

  select * into v_claim
  from public.cbbs_claim_notification_batch(10,30)
  where notification_id = v_tx_id;
  if v_claim.notification_id is null then
    raise exception 'Transactional notification was blocked by marketing controls';
  end if;
  if not exists (
    select 1 from public.notification_outbox
    where id=v_no_consent_id and status='cancelled'
      and last_error_code='marketing_permission_not_active'
  ) then
    raise exception 'Marketing message without a current grant was not cancelled at claim';
  end if;
  if not exists (
    select 1 from public.notification_outbox
    where id=v_unclassified_id and status='cancelled'
      and last_error_code='notification_purpose_unclassified'
  ) then
    raise exception 'Unclassified notification was not failed closed';
  end if;
  if (select purpose from public.notification_outbox where id=v_known_transactional_id)
       <> 'transactional' then
    raise exception 'Established payment owner alert was not classified as transactional';
  end if;
  select * into v_check
  from public.cbbs_authorize_notification_send(v_tx_id,v_claim.lease_token);
  if v_check.authorized is not true or v_check.reason <> 'transactional' then
    raise exception 'Transactional pre-send authorization changed existing service-message behavior';
  end if;
  perform public.cbbs_complete_notification_attempt(
    v_tx_id,v_claim.lease_token,'sent',null,'transactional-test-ref',null
  );

  -- An email grant authorizes email only; it must not implicitly authorize WhatsApp.
  perform set_config('request.jwt.claim.sub',v_owner_id::text,true);
  set local role authenticated;
  perform * from public.cbbs_owner_record_customer_marketing_consent(
    v_customer_id,'email','granted','customer_form','notice-v1'
  );
  reset role;

  insert into public.notification_outbox(
    idempotency_key,event_type,channel,payload,customer_id,purpose,recipient_email
  ) values (
    'consent-enforcement-claim-race','marketing.campaign','email',
    jsonb_build_object('message','email'),v_customer_id,'direct_marketing',
    'marketing.customer@example.invalid'
  ) returning id into v_race_id;

  insert into public.notification_outbox(
    idempotency_key,event_type,channel,payload,customer_id,purpose,recipient_phone
  ) values (
    'consent-enforcement-whatsapp-no-grant','marketing.campaign','whatsapp',
    jsonb_build_object('message','whatsapp'),v_customer_id,'direct_marketing','082 222 3344'
  ) returning id into v_whatsapp_id;

  select * into v_race_claim
  from public.cbbs_claim_notification_batch(10,30)
  where notification_id=v_race_id;
  if v_race_claim.notification_id is null then
    raise exception 'Current email grant did not authorize email claim';
  end if;
  if v_race_claim.payload is not null or v_race_claim.recipient_email is not null
     or v_race_claim.recipient_phone is not null then
    raise exception 'Claim exposed a marketing recipient or payload before pre-send authorization';
  end if;
  if not exists (
    select 1 from public.notification_outbox
    where id=v_whatsapp_id and status='cancelled'
      and last_error_code='marketing_permission_not_active'
  ) then
    raise exception 'Email grant incorrectly authorised WhatsApp marketing';
  end if;

  -- Withdrawal before the last pre-send checkpoint cancels a claimed message
  -- and invalidates the old lease before a worker can hand it to a provider.
  set local role authenticated;
  perform * from public.cbbs_owner_record_customer_marketing_consent(
    v_customer_id,'email','withdrawn','customer_email',null
  );
  reset role;
  select * into v_check
  from public.cbbs_authorize_notification_send(v_race_id,v_race_claim.lease_token);
  if v_check.authorized is not false or v_check.reason <> 'lease_not_current' then
    raise exception 'A pre-handoff withdrawal did not invalidate the claimed marketing lease';
  end if;
  if not exists (
    select 1 from public.notification_outbox
    where id=v_race_id and status='cancelled'
      and last_error_code='marketing_consent_withdrawn'
  ) then
    raise exception 'Claimed marketing message remained active after withdrawal';
  end if;

  -- A message that has passed the final checkpoint is the external-provider
  -- handoff boundary. Withdrawal cannot recall a provider request already in flight.
  set local role authenticated;
  perform * from public.cbbs_owner_record_customer_marketing_consent(
    v_customer_id,'email','granted','customer_portal','notice-v1'
  );
  reset role;

  insert into public.notification_outbox(
    idempotency_key,event_type,channel,payload,customer_id,purpose,recipient_email
  ) values (
    'consent-enforcement-authorized-boundary','marketing.campaign','email',
    jsonb_build_object('message','authorized'),v_customer_id,'direct_marketing',
    'marketing.customer@example.invalid'
  ) returning id into v_authorized_id;
  insert into public.notification_outbox(
    idempotency_key,event_type,channel,payload,customer_id,purpose,recipient_email
  ) values (
    'consent-enforcement-unauthed-processing','marketing.campaign','email',
    jsonb_build_object('message','pending'),v_customer_id,'direct_marketing',
    'marketing.customer@example.invalid'
  ) returning id into v_pending_id;

  select * into v_authorized_claim
  from public.cbbs_claim_notification_batch(10,30)
  where notification_id=v_authorized_id;
  if v_authorized_claim.notification_id is null then
    raise exception 'Granted marketing message was not claimed';
  end if;
  select * into v_check
  from public.cbbs_authorize_notification_send(v_authorized_id,v_authorized_claim.lease_token);
  if v_check.authorized is not true or v_check.reason <> 'consent_active' then
    raise exception 'Final pre-send consent check did not authorise valid marketing';
  end if;
  if v_check.recipient_email <> 'marketing.customer@example.invalid'
     or v_check.payload ->> 'message' <> 'authorized' then
    raise exception 'Authorised pre-send checkpoint did not release the recipient and payload';
  end if;

  set local role authenticated;
  perform * from public.cbbs_owner_record_customer_marketing_consent(
    v_customer_id,'email','withdrawn','customer_email',null
  );
  reset role;
  if not exists (
    select 1 from public.notification_outbox
    where id=v_pending_id and status='cancelled'
      and last_error_code='marketing_consent_withdrawn'
  ) then
    raise exception 'Withdrawal failed to cancel a claimed message not yet pre-authorised';
  end if;
  if not exists (
    select 1 from public.notification_outbox
    where id=v_authorized_id and status='processing'
      and handoff_authorized_at is not null
  ) then
    raise exception 'In-flight provider handoff boundary was changed unexpectedly';
  end if;
  perform public.cbbs_complete_notification_attempt(
    v_authorized_id,v_authorized_claim.lease_token,'sent',null,'authorized-test-ref',null
  );

  -- A failed delivery is eligible for retry only while the latest choice remains granted.
  set local role authenticated;
  perform * from public.cbbs_owner_record_customer_marketing_consent(
    v_customer_id,'email','granted','customer_portal','notice-v1'
  );
  reset role;
  insert into public.notification_outbox(
    idempotency_key,event_type,channel,payload,customer_id,purpose,recipient_email
  ) values (
    'consent-enforcement-retry-withdrawal','marketing.campaign','email',
    jsonb_build_object('message','retry'),v_customer_id,'direct_marketing',
    'marketing.customer@example.invalid'
  ) returning id into v_retry_id;
  select * into v_retry_claim
  from public.cbbs_claim_notification_batch(10,30)
  where notification_id=v_retry_id;
  if v_retry_claim.notification_id is null then
    raise exception 'Granted retry test notification was not claimed';
  end if;
  select * into v_check
  from public.cbbs_authorize_notification_send(v_retry_id,v_retry_claim.lease_token);
  if v_check.authorized is not true then
    raise exception 'Retry notification did not pass consent checkpoint';
  end if;
  perform public.cbbs_complete_notification_attempt(
    v_retry_id,v_retry_claim.lease_token,'failed',
    clock_timestamp()+interval '1 hour',null,'temporary_provider_failure'
  );
  set local role authenticated;
  perform * from public.cbbs_owner_record_customer_marketing_consent(
    v_customer_id,'email','withdrawn','customer_email',null
  );
  reset role;
  if not exists (
    select 1 from public.notification_outbox
    where id=v_retry_id and status='cancelled'
      and last_error_code='marketing_consent_withdrawn'
  ) then
    raise exception 'Withdrawal failed to cancel a queued marketing retry';
  end if;

  -- Changing the stored destination invalidates a queued message snapshot.
  set local role authenticated;
  perform * from public.cbbs_owner_record_customer_marketing_consent(
    v_customer_id,'email','granted','customer_portal','notice-v1'
  );
  reset role;
  insert into public.notification_outbox(
    idempotency_key,event_type,channel,payload,customer_id,purpose,recipient_email
  ) values (
    'consent-enforcement-contact-changed','marketing.campaign','email',
    jsonb_build_object('message','old address'),v_customer_id,'direct_marketing',
    'marketing.customer@example.invalid'
  ) returning id into v_changed_recipient_id;
  update public.customers set email='new.marketing.customer@example.invalid'
  where id=v_customer_id;
  perform * from public.cbbs_claim_notification_batch(10,30);
  if not exists (
    select 1 from public.notification_outbox
    where id=v_changed_recipient_id and status='cancelled'
      and last_error_code='marketing_permission_not_active'
  ) then
    raise exception 'Queued marketing message was not cancelled after contact destination changed';
  end if;

  -- Inactive and archived customers must not receive direct marketing.
  set local role authenticated;
  perform * from public.cbbs_owner_record_customer_marketing_consent(
    v_customer_id,'email','granted','customer_portal','notice-v1'
  );
  reset role;
  insert into public.notification_outbox(
    idempotency_key,event_type,channel,payload,customer_id,purpose,recipient_email
  ) values (
    'consent-enforcement-inactive','marketing.campaign','email',
    jsonb_build_object('message','inactive'),v_customer_id,'direct_marketing',
    'new.marketing.customer@example.invalid'
  ) returning id into v_inactive_id;
  update public.customers set status='inactive' where id=v_customer_id;
  perform * from public.cbbs_claim_notification_batch(10,30);
  if not exists (
    select 1 from public.notification_outbox
    where id=v_inactive_id and status='cancelled'
      and last_error_code='marketing_permission_not_active'
  ) then
    raise exception 'Inactive customer was not suppressed from direct marketing';
  end if;

  -- A direct-marketing message cannot be acknowledged as sent without preflight.
  set local role authenticated;
  perform * from public.cbbs_owner_record_customer_marketing_consent(
    v_customer_id,'email','granted','customer_portal','notice-v1'
  );
  reset role;
  update public.customers set status='active' where id=v_customer_id;
  insert into public.notification_outbox(
    idempotency_key,event_type,channel,payload,customer_id,purpose,recipient_email
  ) values (
    'consent-enforcement-requires-preflight','marketing.campaign','email',
    jsonb_build_object('message','must preflight'),v_customer_id,'direct_marketing',
    'new.marketing.customer@example.invalid'
  ) returning id into v_no_consent_id;
  select * into v_claim
  from public.cbbs_claim_notification_batch(10,30)
  where notification_id=v_no_consent_id;
  if v_claim.notification_id is null then
    raise exception 'Valid marketing notification was not claimed for preflight enforcement test';
  end if;
  if v_claim.payload is not null or v_claim.recipient_email is not null then
    raise exception 'Un-authorised marketing payload was visible to the worker';
  end if;
  begin
    perform public.cbbs_complete_notification_attempt(
      v_no_consent_id,v_claim.lease_token,'sent',null,'no-preflight-ref',null
    );
    raise exception 'Marketing message was acknowledged as sent without pre-send authorization';
  exception when sqlstate '55000' then
    null;
  end;
end;
$$;

rollback;
select 'CBBS direct-marketing notification enforcement tests passed' as result;
