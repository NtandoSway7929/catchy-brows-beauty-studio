-- Channel-level notification release gate and owner backlog review tests.
-- Run as postgres after all CBBS migrations have been applied.

begin;

do $cbbs_notification_channel_release_gate_tests$
declare
  v_owner_id uuid := '52000000-0000-4000-8000-000000000003';
  v_non_owner_id uuid := '52000000-0000-4000-8000-000000000004';
  v_email_old_id uuid;
  v_email_older_id uuid;
  v_email_recent_id uuid;
  v_email_processing_id uuid;
  v_email_new_id uuid;
  v_whatsapp_id uuid;
  v_start jsonb;
  v_page_one jsonb;
  v_page_two jsonb;
  v_decision jsonb;
  v_approval jsonb;
  v_cursor_created_at timestamptz;
  v_cursor_id uuid;
  v_claims jsonb;
  v_pre_review_claim record;
  v_preflight record;
  v_claim_count integer;
  v_audit_count integer;
  v_row jsonb;
begin
  insert into auth.users(id,email,email_confirmed_at) values
    (v_owner_id,'channel-gate-owner@example.invalid',clock_timestamp()),
    (v_non_owner_id,'channel-gate-customer@example.invalid',clock_timestamp());
  insert into public.user_roles(user_id,role) values(v_owner_id,'owner');

  insert into public.notification_outbox(
    idempotency_key,event_type,recipient_email,channel,purpose,payload,
    status,created_at,available_at
  ) values (
    'channel-gate-email-old','appointment.confirmed','old-private@example.invalid',
    'email','transactional','{"private":"payload"}'::jsonb,'pending',
    clock_timestamp() - interval '5 days',clock_timestamp() - interval '5 days'
  ) returning id into v_email_old_id;

  insert into public.notification_outbox(
    idempotency_key,event_type,recipient_email,channel,purpose,payload,
    status,created_at,available_at
  ) values (
    'channel-gate-email-older','training.enrolment.confirmed','older-private@example.invalid',
    'email','transactional','{"private":"payload"}'::jsonb,'failed',
    clock_timestamp() - interval '4 days',clock_timestamp() - interval '4 days'
  ) returning id into v_email_older_id;

  insert into public.notification_outbox(
    idempotency_key,event_type,recipient_email,channel,purpose,payload,
    status,created_at,available_at
  ) values (
    'channel-gate-email-recent','appointment.confirmed','recent-private@example.invalid',
    'email','transactional','{"private":"payload"}'::jsonb,'pending',
    clock_timestamp() - interval '2 hours',clock_timestamp()
  ) returning id into v_email_recent_id;

  insert into public.notification_outbox(
    idempotency_key,event_type,recipient_email,channel,purpose,payload,
    status,attempts,created_at,available_at,locked_at,lease_token,lease_expires_at
  ) values (
    'channel-gate-email-processing','appointment.confirmed','processing-private@example.invalid',
    'email','transactional','{"private":"payload"}'::jsonb,'processing',1,
    clock_timestamp() - interval '1 hour',clock_timestamp() - interval '1 hour',
    clock_timestamp() - interval '1 minute',gen_random_uuid(),clock_timestamp() + interval '2 minutes'
  ) returning id into v_email_processing_id;

  insert into public.notification_outbox(
    idempotency_key,event_type,recipient_phone,channel,purpose,payload,
    status,created_at,available_at
  ) values (
    'channel-gate-whatsapp','appointment.confirmed','+27820000001',
    'whatsapp','transactional','{"private":"payload"}'::jsonb,'pending',
    clock_timestamp() - interval '3 days',clock_timestamp() - interval '3 days'
  ) returning id into v_whatsapp_id;

  -- Start with email intentionally released to test serialisation against an
  -- already-claimed but not-yet-authorised notification.
  update app_private.notification_channel_release_gates
  set state='ready', approved_at=clock_timestamp(), approved_by=v_owner_id,
      approval_reason='Approved disposable fixture for release-gate tests'
  where channel='email';

  reset role;
  set local role service_role;
  select * into v_pre_review_claim
  from public.cbbs_claim_notification_batch(1,120,array['email']::text[])
  where notification_id=v_email_old_id;
  if v_pre_review_claim.notification_id is null
     or v_pre_review_claim.lease_token is null then
    raise exception 'Approved test fixture did not allow an email lease before review';
  end if;
  reset role;

  perform set_config('request.jwt.claim.sub',v_non_owner_id::text,true);
  set local role authenticated;
  begin
    perform public.cbbs_owner_start_notification_channel_review('email');
    raise exception 'Non-owner was allowed to start a notification channel review';
  exception when insufficient_privilege then null;
  end;
  reset role;

  perform set_config('request.jwt.claim.sub',v_owner_id::text,true);
  set local role authenticated;

  v_start := public.cbbs_owner_start_notification_channel_review('email');
  if v_start->>'state' <> 'reviewing'
     or v_start->>'channel' <> 'email'
     or v_start->>'review_started_at' is null then
    raise exception 'Email channel review did not start correctly: %',v_start;
  end if;

  -- A previously leased but not handed-off message must fail final preflight
  -- after the gate is closed and return to the queue for owner decision.
  reset role;
  set local role service_role;
  select * into v_preflight
  from public.cbbs_authorize_notification_send(v_email_old_id,v_pre_review_claim.lease_token);
  if v_preflight.authorized is not false
     or v_preflight.reason <> 'channel_release_gate_closed'
     or (select status from public.notification_outbox where id=v_email_old_id) <> 'pending' then
    raise exception 'A pre-review lease passed final authorization or was not returned to the review queue';
  end if;
  reset role;
  set local role authenticated;

  -- A review immediately blocks new claims for that channel. WhatsApp is
  -- independently blocked because its gate has not been approved either.
  reset role;
  set local role service_role;
  select count(*) into v_claim_count
  from public.cbbs_claim_notification_batch(25,120,array['email','whatsapp']);
  if v_claim_count <> 0 then
    raise exception 'A channel under review or awaiting review was claimable';
  end if;
  reset role;
  set local role authenticated;

  v_page_one := public.cbbs_owner_notification_channel_review('email',2,null,null);
  if (v_page_one->'snapshot'->>'pending_count')::integer <> 2
     or (v_page_one->'snapshot'->>'failed_count')::integer <> 1
     or (v_page_one->'snapshot'->>'processing_count')::integer <> 1
     or (v_page_one->'snapshot'->>'unreviewed_count')::integer <> 3
     or jsonb_array_length(v_page_one->'rows') <> 2
     or v_page_one->>'has_more' <> 'true' then
    raise exception 'Channel review snapshot or first page is incorrect: %',v_page_one;
  end if;
  if v_page_one::text like '%old-private@example.invalid%'
     or v_page_one::text like '%private%'
     or v_page_one::text like '%recipient_email%'
     or v_page_one::text like '%payload%' then
    raise exception 'Channel review projection exposed customer contact or payload data';
  end if;

  select value into v_row
  from jsonb_array_elements(v_page_one->'rows') as rows(value)
  where value->>'notification_id' = v_email_old_id::text;
  if v_row is null
     or v_row->>'can_expire' <> 'true'
     or v_row->>'review_decision' is not null then
    raise exception 'Oldest notification eligibility or initial decision state is incorrect';
  end if;

  v_cursor_created_at := (v_page_one->'next_cursor'->>'created_at')::timestamptz;
  v_cursor_id := (v_page_one->'next_cursor'->>'notification_id')::uuid;
  v_page_two := public.cbbs_owner_notification_channel_review(
    'email',2,v_cursor_created_at,v_cursor_id
  );
  if jsonb_array_length(v_page_two->'rows') <> 1
     or v_page_two->>'has_more' <> 'false' then
    raise exception 'Keyset pagination did not return the final review page: %',v_page_two;
  end if;

  -- Expire one stale row, and retain the older failed row plus the recent row.
  v_decision := public.cbbs_owner_decide_notification_channel_backlog(
    'email',array[v_email_old_id]::uuid[],'expire',
    'Stale notice no longer required'
  );
  if (v_decision->>'decided_count')::integer <> 1
     or (v_decision->>'skipped_count')::integer <> 0 then
    raise exception 'Eligible stale notification was not expired in the review: %',v_decision;
  end if;

  v_decision := public.cbbs_owner_decide_notification_channel_backlog(
    'email',array[v_email_older_id,v_email_recent_id]::uuid[],'retain',
    'Keep these customer service notices'
  );
  if (v_decision->>'decided_count')::integer <> 2
     or (v_decision->>'skipped_count')::integer <> 0 then
    raise exception 'Retain decisions were not recorded: %',v_decision;
  end if;

  -- The same 24-hour restriction applies inside the channel review.
  v_decision := public.cbbs_owner_decide_notification_channel_backlog(
    'email',array[v_email_recent_id]::uuid[],'expire',
    'This recent message should not be expired'
  );
  if (v_decision->>'decided_count')::integer <> 0
     or (v_decision->>'skipped_count')::integer <> 1 then
    raise exception 'A recent notification bypassed the expiry minimum';
  end if;

  -- New records after review start are not part of the frozen backlog snapshot.
  reset role;
  insert into public.notification_outbox(
    idempotency_key,event_type,recipient_email,channel,purpose,payload,
    status,created_at,available_at
  ) values (
    'channel-gate-email-new','appointment.confirmed','new-private@example.invalid',
    'email','transactional','{"private":"payload"}'::jsonb,'pending',
    clock_timestamp(),clock_timestamp()
  ) returning id into v_email_new_id;
  set local role authenticated;

  -- Approval remains blocked while an earlier delivery lease is still active.
  begin
    perform public.cbbs_owner_approve_notification_channel(
      'email','Owner reviewed the existing email backlog'
    );
    raise exception 'Channel was approved while an earlier notification was processing';
  exception when sqlstate '55000' then null;
  end;

  reset role;
  update public.notification_outbox
  set status='sent', sent_at=clock_timestamp(),
      locked_at=null, lease_token=null, lease_expires_at=null
  where id=v_email_processing_id;

  set local role authenticated;
  v_approval := public.cbbs_owner_approve_notification_channel(
    'email','Owner reviewed and reconciled all existing email notices'
  );
  if v_approval->>'state' <> 'ready'
     or (v_approval->>'reviewed_item_count')::integer <> 3 then
    raise exception 'Email channel approval did not record the complete review: %',v_approval;
  end if;

  reset role;
  -- The email gate is now open, but the WhatsApp gate remains closed.
  set local role service_role;
  select count(*) into v_claim_count
  from public.cbbs_claim_notification_batch(25,120,array['email','whatsapp']);
  if v_claim_count <> 3 then
    raise exception 'Approved email channel did not claim its retained/new queue rows, or claimed an unexpected count: %',v_claim_count;
  end if;
  if (select status from public.notification_outbox where id=v_email_old_id) <> 'cancelled'
     or (select status from public.notification_outbox where id=v_email_older_id) <> 'processing'
     or (select status from public.notification_outbox where id=v_email_recent_id) <> 'processing'
     or (select status from public.notification_outbox where id=v_email_new_id) <> 'processing'
     or (select status from public.notification_outbox where id=v_whatsapp_id) <> 'pending' then
    raise exception 'Channel claim gate did not preserve the retain/expire and channel isolation decisions';
  end if;
  reset role;

  select count(*) into v_audit_count
  from public.audit_events e
  where e.actor_user_id = v_owner_id
    and e.action in (
      'notification.channel.review.started',
      'notification.backlog.reviewed.retain',
      'notification.backlog.reviewed.expire',
      'notification.channel.release.approved'
    );
  if v_audit_count <> 5 then
    raise exception 'Channel review and release actions are not fully audited; found % records',v_audit_count;
  end if;

  if has_function_privilege('anon','public.cbbs_owner_start_notification_channel_review(text)','EXECUTE')
     or has_function_privilege('anon','public.cbbs_owner_notification_channel_review(text,integer,timestamp with time zone,uuid)','EXECUTE')
     or has_function_privilege('anon','public.cbbs_owner_decide_notification_channel_backlog(text,uuid[],text,text)','EXECUTE')
     or has_function_privilege('anon','public.cbbs_owner_approve_notification_channel(text,text)','EXECUTE') then
    raise exception 'Anonymous callers gained execute access to channel review RPCs';
  end if;
  if has_table_privilege('authenticated','app_private.notification_channel_release_gates','SELECT')
     or has_table_privilege('authenticated','app_private.notification_channel_backlog_decisions','SELECT') then
    raise exception 'Authenticated users gained direct access to private channel release tables';
  end if;
  if has_table_privilege('authenticated','public.notification_outbox','SELECT') then
    raise exception 'Authenticated users gained direct outbox access';
  end if;
end;
$cbbs_notification_channel_release_gate_tests$;

rollback;
select 'CBBS notification channel release gate tests passed' as result;
