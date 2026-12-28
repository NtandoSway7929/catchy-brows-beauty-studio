-- Database-enforced, owner-audited release gate for external notification channels.
-- A channel cannot be claimed until an owner has reviewed every queued item
-- that existed when the review began and explicitly retained or expired it.
begin;

create table app_private.notification_channel_release_gates (
  channel text primary key check (channel in ('email','whatsapp')),
  state text not null default 'review_required'
    check (state in ('review_required','reviewing','ready')),
  review_started_at timestamptz,
  approved_at timestamptz,
  approved_by uuid references auth.users(id) on delete set null,
  approval_reason text,
  reviewed_item_count integer not null default 0 check (reviewed_item_count >= 0),
  updated_at timestamptz not null default clock_timestamp(),
  constraint notification_channel_release_gate_review_state check (
    (state = 'reviewing' and review_started_at is not null)
    or (state <> 'reviewing')
  ),
  constraint notification_channel_release_gate_ready_state check (
    state <> 'ready' or (approved_at is not null and approved_by is not null)
  )
);

insert into app_private.notification_channel_release_gates(channel)
values ('email'), ('whatsapp')
on conflict (channel) do nothing;

create table app_private.notification_channel_backlog_decisions (
  channel text not null check (channel in ('email','whatsapp')),
  notification_id uuid not null references public.notification_outbox(id) on delete cascade,
  review_started_at timestamptz not null,
  decision text not null check (decision in ('retain','expire')),
  reviewed_at timestamptz not null default clock_timestamp(),
  reviewed_by uuid not null references auth.users(id) on delete restrict,
  reason text not null check (length(btrim(reason)) between 10 and 250),
  primary key (channel, notification_id, review_started_at),
  foreign key (channel) references app_private.notification_channel_release_gates(channel)
);

create index notification_channel_backlog_decisions_review_idx
  on app_private.notification_channel_backlog_decisions(channel, review_started_at, reviewed_at);

revoke all on table app_private.notification_channel_release_gates
  from public, anon, authenticated, service_role;
revoke all on table app_private.notification_channel_backlog_decisions
  from public, anon, authenticated, service_role;

-- Starting a review pauses new claims for that channel immediately.
create or replace function public.cbbs_owner_start_notification_channel_review(
  p_channel text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $cbbs_owner_start_notification_channel_review$
declare
  v_actor uuid;
  v_previous_state text;
  v_started_at timestamptz := clock_timestamp();
  v_correlation_id uuid := gen_random_uuid();
begin
  if not app_private.is_owner() then
    raise exception using errcode = '42501', message = 'Owner access required';
  end if;
  v_actor := auth.uid();
  if v_actor is null then
    raise exception using errcode = '42501', message = 'Owner session is required';
  end if;
  if p_channel not in ('email','whatsapp') or p_channel is null then
    raise exception using errcode = '22023', message = 'Channel must be email or whatsapp';
  end if;

  select g.state into v_previous_state
  from app_private.notification_channel_release_gates g
  where g.channel = p_channel
  for update;

  if not found then
    raise exception using errcode = '55000', message = 'Notification channel release gate is unavailable';
  end if;
  if v_previous_state = 'reviewing' then
    raise exception using errcode = '55000', message = 'A backlog review is already in progress for this channel';
  end if;

  update app_private.notification_channel_release_gates
  set state = 'reviewing',
      review_started_at = v_started_at,
      approved_at = null,
      approved_by = null,
      approval_reason = null,
      reviewed_item_count = 0,
      updated_at = v_started_at
  where channel = p_channel;

  insert into public.audit_events(
    actor_user_id, action, entity_type, entity_id, correlation_id, details
  ) values (
    v_actor,
    'notification.channel.review.started',
    'notification_channel_release_gate',
    null,
    v_correlation_id,
    jsonb_build_object(
      'channel', p_channel,
      'previous_state', v_previous_state,
      'review_started_at', v_started_at,
      'purpose', 'pre-release notification backlog reconciliation'
    )
  );

  return jsonb_build_object(
    'channel', p_channel,
    'state', 'reviewing',
    'review_started_at', v_started_at,
    'correlation_id', v_correlation_id
  );
end;
$cbbs_owner_start_notification_channel_review$;

-- Read-only, privacy-minimised, keyset-paginated snapshot of the channel backlog.
-- Recipient addresses and raw payloads are never returned.
create or replace function public.cbbs_owner_notification_channel_review(
  p_channel text,
  p_limit integer default 100,
  p_after_created_at timestamptz default null,
  p_after_notification_id uuid default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog
as $cbbs_owner_notification_channel_review$
declare
  v_gate app_private.notification_channel_release_gates%rowtype;
  v_pending integer := 0;
  v_failed integer := 0;
  v_processing integer := 0;
  v_reviewed integer := 0;
  v_unreviewed integer := 0;
  v_snapshot_total integer := 0;
  v_rows jsonb := '[]'::jsonb;
  v_has_more boolean := false;
  v_next_created_at timestamptz;
  v_next_notification_id uuid;
begin
  if not app_private.is_owner() then
    raise exception using errcode = '42501', message = 'Owner access required';
  end if;
  if p_channel is null or p_channel not in ('email','whatsapp') then
    raise exception using errcode = '22023', message = 'Channel must be email or whatsapp';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 100 then
    raise exception using errcode = '22023', message = 'Review page size must be between 1 and 100';
  end if;
  if (p_after_created_at is null) <> (p_after_notification_id is null) then
    raise exception using errcode = '22023', message = 'Both review cursor values must be supplied together';
  end if;

  select * into v_gate
  from app_private.notification_channel_release_gates g
  where g.channel = p_channel;

  if not found then
    raise exception using errcode = '55000', message = 'Notification channel release gate is unavailable';
  end if;

  if v_gate.state = 'reviewing' and v_gate.review_started_at is not null then
    with recovered as (
      update public.notification_outbox n
      set status = 'failed',
          locked_at = null,
          lease_token = null,
          lease_expires_at = null,
          handoff_authorized_at = null,
          last_error_code = 'delivery_lease_expired_before_provider_handoff'
      where n.channel = p_channel
        and n.status = 'processing'
        and n.lease_expires_at <= clock_timestamp()
        and n.handoff_authorized_at is null
      returning n.id, n.channel, n.created_at, n.attempts
    )
    insert into public.audit_events(
      actor_user_id, action, entity_type, entity_id, correlation_id, details
    )
    select
      auth.uid(),
      'notification.channel.review.recovered_expired_lease',
      'notification_outbox',
      recovered.id,
      gen_random_uuid(),
      jsonb_build_object(
        'channel', recovered.channel,
        'created_at', recovered.created_at,
        'attempts', recovered.attempts,
        'reason', 'lease expired before provider handoff; returned to failed queue for owner review'
      )
    from recovered;

    select
      count(*) filter (where n.status = 'pending')::integer,
      count(*) filter (where n.status = 'failed')::integer,
      count(*) filter (where n.status = 'processing')::integer,
      count(*) filter (
        where n.status in ('pending','failed')
          and not exists (
            select 1
            from app_private.notification_channel_backlog_decisions d
            where d.channel = p_channel
              and d.notification_id = n.id
              and d.review_started_at = v_gate.review_started_at
          )
          and not exists (
            select 1 from public.audit_events e
            where e.entity_type = 'notification_outbox'
              and e.entity_id = n.id
              and e.action = 'notification.backlog.expired'
              and e.actor_user_id is not null
              and e.occurred_at >= v_gate.review_started_at
          )
      )::integer
    into v_pending, v_failed, v_processing, v_unreviewed
    from public.notification_outbox n
    where n.channel = p_channel
      and n.created_at <= v_gate.review_started_at
      and (
        n.status in ('pending','failed','processing')
        or exists (
          select 1 from app_private.notification_channel_backlog_decisions d
          where d.channel = p_channel
            and d.notification_id = n.id
            and d.review_started_at = v_gate.review_started_at
        )
        or exists (
          select 1 from public.audit_events e
          where e.entity_type = 'notification_outbox'
            and e.entity_id = n.id
            and e.action = 'notification.backlog.expired'
            and e.actor_user_id is not null
            and e.occurred_at >= v_gate.review_started_at
        )
      );

    select count(distinct reviewed.notification_id)::integer
    into v_reviewed
    from (
      select d.notification_id
      from app_private.notification_channel_backlog_decisions d
      where d.channel = p_channel
        and d.review_started_at = v_gate.review_started_at
      union
      select e.entity_id
      from public.audit_events e
      join public.notification_outbox n on n.id = e.entity_id
      where e.entity_type = 'notification_outbox'
        and e.action = 'notification.backlog.expired'
        and e.actor_user_id is not null
        and e.occurred_at >= v_gate.review_started_at
        and n.channel = p_channel
        and n.created_at <= v_gate.review_started_at
    ) reviewed;

    v_snapshot_total := v_reviewed + v_unreviewed;

    with page as (
      select
        n.id, n.event_type, n.channel, n.purpose, n.status, n.attempts,
        n.created_at, n.available_at, n.last_error_code,
        n.provider_delivery_status, n.provider_delivery_status_at,
        n.handoff_authorized_at,
        d.decision as stored_decision,
        d.reviewed_at,
        d.reason as review_reason,
        legacy_expiry.occurred_at as legacy_expired_at,
        legacy_expiry.reason as legacy_expiry_reason,
        row_number() over (order by n.created_at, n.id) as row_number
      from public.notification_outbox n
      left join app_private.notification_channel_backlog_decisions d
        on d.channel = p_channel
       and d.notification_id = n.id
       and d.review_started_at = v_gate.review_started_at
      left join lateral (
        select e.occurred_at, e.details ->> 'reason' as reason
        from public.audit_events e
        where e.entity_type = 'notification_outbox'
          and e.entity_id = n.id
          and e.action = 'notification.backlog.expired'
          and e.actor_user_id is not null
          and e.occurred_at >= v_gate.review_started_at
        order by e.occurred_at desc, e.id desc
        limit 1
      ) legacy_expiry on true
      where n.channel = p_channel
        and n.created_at <= v_gate.review_started_at
        and (
          n.status in ('pending','failed')
          or d.notification_id is not null
          or legacy_expiry.occurred_at is not null
        )
        and (
          p_after_created_at is null
          or (n.created_at, n.id) > (p_after_created_at, p_after_notification_id)
        )
      order by n.created_at, n.id
      limit p_limit + 1
    )
    select
      coalesce(
        jsonb_agg(
          jsonb_build_object(
            'notification_id', p.id,
            'event_type', p.event_type,
            'channel', p.channel,
            'purpose', p.purpose,
            'queue_status', p.status,
            'attempts', p.attempts,
            'created_at', p.created_at,
            'available_at', p.available_at,
            'last_error_code', p.last_error_code,
            'provider_delivery_status', p.provider_delivery_status,
            'provider_delivery_status_at', p.provider_delivery_status_at,
            'review_decision', coalesce(
              p.stored_decision,
              case when p.legacy_expired_at is not null then 'expire' else null end
            ),
            'reviewed_at', coalesce(p.reviewed_at, p.legacy_expired_at),
            'review_reason', coalesce(p.review_reason, p.legacy_expiry_reason),
            'can_expire',
              p.status in ('pending','failed')
              and p.created_at <= clock_timestamp() - interval '24 hours'
              and p.handoff_authorized_at is null
          )
          order by p.created_at, p.id
        ) filter (where p.row_number <= p_limit),
        '[]'::jsonb
      ),
      count(*) > p_limit,
      (select p.created_at from page p where p.row_number = p_limit),
      (select p.id from page p where p.row_number = p_limit)
    into v_rows, v_has_more, v_next_created_at, v_next_notification_id
    from page p;
  else
    select
      count(*) filter (where n.status = 'pending')::integer,
      count(*) filter (where n.status = 'failed')::integer,
      count(*) filter (where n.status = 'processing')::integer
    into v_pending, v_failed, v_processing
    from public.notification_outbox n
    where n.channel = p_channel
      and n.status in ('pending','failed','processing');
  end if;

  return jsonb_build_object(
    'channel', p_channel,
    'state', v_gate.state,
    'review_started_at', v_gate.review_started_at,
    'approved_at', v_gate.approved_at,
    'approved_by', v_gate.approved_by,
    'approval_reason', v_gate.approval_reason,
    'reviewed_item_count', v_gate.reviewed_item_count,
    'snapshot', jsonb_build_object(
      'pending_count', v_pending,
      'failed_count', v_failed,
      'processing_count', v_processing,
      'reviewed_count', v_reviewed,
      'unreviewed_count', v_unreviewed,
      'total_count', v_snapshot_total
    ),
    'rows', v_rows,
    'has_more', v_has_more,
    'next_cursor', case
      when v_has_more then jsonb_build_object(
        'created_at', v_next_created_at,
        'notification_id', v_next_notification_id
      )
      else null
    end,
    'row_limit', p_limit
  );
end;
$cbbs_owner_notification_channel_review$;

-- A selected record must be explicitly retained or expired. Expiry keeps the
-- existing 24-hour and no-provider-handoff rules; both decisions are audited.
create or replace function public.cbbs_owner_decide_notification_channel_backlog(
  p_channel text,
  p_notification_ids uuid[],
  p_decision text,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $cbbs_owner_decide_notification_channel_backlog$
declare
  v_actor uuid;
  v_review_started_at timestamptz;
  v_correlation_id uuid := gen_random_uuid();
  v_decided integer := 0;
begin
  if not app_private.is_owner() then
    raise exception using errcode = '42501', message = 'Owner access required';
  end if;
  v_actor := auth.uid();
  if v_actor is null then
    raise exception using errcode = '42501', message = 'Owner session is required';
  end if;
  if p_channel is null or p_channel not in ('email','whatsapp') then
    raise exception using errcode = '22023', message = 'Channel must be email or whatsapp';
  end if;
  if p_decision is null or p_decision not in ('retain','expire') then
    raise exception using errcode = '22023', message = 'Decision must be retain or expire';
  end if;
  if p_notification_ids is null
     or cardinality(p_notification_ids) < 1
     or cardinality(p_notification_ids) > 50
     or array_position(p_notification_ids, null) is not null
     or cardinality(p_notification_ids) <> (
       select count(distinct requested_id)::integer
       from unnest(p_notification_ids) as requested(requested_id)
     ) then
    raise exception using errcode = '22023', message = 'Select between 1 and 50 unique notification IDs';
  end if;
  if p_reason is null
     or length(btrim(p_reason)) < 10
     or length(btrim(p_reason)) > 250 then
    raise exception using errcode = '22023', message = 'Review reason must be between 10 and 250 characters';
  end if;

  select g.review_started_at into v_review_started_at
  from app_private.notification_channel_release_gates g
  where g.channel = p_channel and g.state = 'reviewing'
  for update;

  if not found or v_review_started_at is null then
    raise exception using errcode = '55000', message = 'Start a channel backlog review before recording decisions';
  end if;

  if p_decision = 'retain' then
    with eligible as (
      select n.id, n.purpose, n.status, n.created_at
      from public.notification_outbox n
      where n.id = any(p_notification_ids)
        and n.channel = p_channel
        and n.created_at <= v_review_started_at
        and n.status in ('pending','failed')
      order by n.id
      for update skip locked
    ),
    recorded as (
      insert into app_private.notification_channel_backlog_decisions(
        channel, notification_id, review_started_at, decision, reviewed_at, reviewed_by, reason
      )
      select p_channel, e.id, v_review_started_at, 'retain', clock_timestamp(), v_actor, btrim(p_reason)
      from eligible e
      on conflict (channel, notification_id, review_started_at)
      do update set decision = excluded.decision,
                    reviewed_at = excluded.reviewed_at,
                    reviewed_by = excluded.reviewed_by,
                    reason = excluded.reason
      returning notification_id
    )
    insert into public.audit_events(
      actor_user_id, action, entity_type, entity_id, correlation_id, details
    )
    select
      v_actor,
      'notification.backlog.reviewed.retain',
      'notification_outbox',
      e.id,
      v_correlation_id,
      jsonb_build_object(
        'channel', p_channel,
        'purpose', e.purpose,
        'queue_status', e.status,
        'created_at', e.created_at,
        'decision', 'retain',
        'reason', btrim(p_reason),
        'review_started_at', v_review_started_at
      )
    from eligible e
    join recorded r on r.notification_id = e.id;

    get diagnostics v_decided = row_count;
  else
    with eligible as (
      select n.id, n.purpose, n.status as previous_status, n.created_at,
        n.last_error_code as previous_error_code, n.handoff_authorized_at
      from public.notification_outbox n
      where n.id = any(p_notification_ids)
        and n.channel = p_channel
        and n.created_at <= v_review_started_at
        and n.status in ('pending','failed')
        and n.created_at <= clock_timestamp() - interval '24 hours'
        and n.handoff_authorized_at is null
      order by n.id
      for update skip locked
    ),
    expired as (
      update public.notification_outbox n
      set status = 'cancelled',
          last_error_code = 'owner_expired_stale_backlog',
          locked_at = null,
          lease_token = null,
          lease_expires_at = null,
          handoff_authorized_at = null
      from eligible e
      where n.id = e.id
      returning
        n.id, e.purpose, e.previous_status, e.created_at, e.previous_error_code
    ),
    recorded as (
      insert into app_private.notification_channel_backlog_decisions(
        channel, notification_id, review_started_at, decision, reviewed_at, reviewed_by, reason
      )
      select p_channel, e.id, v_review_started_at, 'expire', clock_timestamp(), v_actor, btrim(p_reason)
      from expired e
      on conflict (channel, notification_id, review_started_at)
      do update set decision = excluded.decision,
                    reviewed_at = excluded.reviewed_at,
                    reviewed_by = excluded.reviewed_by,
                    reason = excluded.reason
      returning notification_id
    )
    insert into public.audit_events(
      actor_user_id, action, entity_type, entity_id, correlation_id, details
    )
    select
      v_actor,
      'notification.backlog.reviewed.expire',
      'notification_outbox',
      e.id,
      v_correlation_id,
      jsonb_build_object(
        'channel', p_channel,
        'purpose', e.purpose,
        'previous_status', e.previous_status,
        'previous_error_code', e.previous_error_code,
        'created_at', e.created_at,
        'minimum_age_hours', 24,
        'decision', 'expire',
        'reason', btrim(p_reason),
        'review_started_at', v_review_started_at
      )
    from expired e
    join recorded r on r.notification_id = e.id;

    get diagnostics v_decided = row_count;
  end if;

  return jsonb_build_object(
    'channel', p_channel,
    'decision', p_decision,
    'decided_count', v_decided,
    'skipped_count', cardinality(p_notification_ids) - v_decided,
    'correlation_id', v_correlation_id
  );
end;
$cbbs_owner_decide_notification_channel_backlog$;

-- This is the only operation that opens the DB claim gate. It refuses to
-- approve while any pre-existing queued item lacks a decision or any earlier
-- processing lease is still active.
create or replace function public.cbbs_owner_approve_notification_channel(
  p_channel text,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $cbbs_owner_approve_notification_channel$
declare
  v_actor uuid;
  v_review_started_at timestamptz;
  v_unreviewed integer := 0;
  v_processing integer := 0;
  v_reviewed integer := 0;
  v_correlation_id uuid := gen_random_uuid();
  v_approved_at timestamptz := clock_timestamp();
begin
  if not app_private.is_owner() then
    raise exception using errcode = '42501', message = 'Owner access required';
  end if;
  v_actor := auth.uid();
  if v_actor is null then
    raise exception using errcode = '42501', message = 'Owner session is required';
  end if;
  if p_channel is null or p_channel not in ('email','whatsapp') then
    raise exception using errcode = '22023', message = 'Channel must be email or whatsapp';
  end if;
  if p_reason is null
     or length(btrim(p_reason)) < 10
     or length(btrim(p_reason)) > 250 then
    raise exception using errcode = '22023', message = 'Approval reason must be between 10 and 250 characters';
  end if;

  select g.review_started_at into v_review_started_at
  from app_private.notification_channel_release_gates g
  where g.channel = p_channel and g.state = 'reviewing'
  for update;

  if not found or v_review_started_at is null then
    raise exception using errcode = '55000', message = 'A channel backlog review is not in progress';
  end if;

  select count(*)::integer into v_processing
  from public.notification_outbox n
  where n.channel = p_channel
    and n.status = 'processing';

  select count(*)::integer into v_unreviewed
  from public.notification_outbox n
  where n.channel = p_channel
    and n.created_at <= v_review_started_at
    and n.status in ('pending','failed')
    and not exists (
      select 1 from app_private.notification_channel_backlog_decisions d
      where d.channel = p_channel
        and d.notification_id = n.id
        and d.review_started_at = v_review_started_at
    )
    and not exists (
      select 1 from public.audit_events e
      where e.entity_type = 'notification_outbox'
        and e.entity_id = n.id
        and e.action = 'notification.backlog.expired'
        and e.actor_user_id is not null
        and e.occurred_at >= v_review_started_at
    );

  if v_processing > 0 or v_unreviewed > 0 then
    raise exception using
      errcode = '55000',
      message = format(
        'Channel review is incomplete: %s queued item(s) need a decision and %s notification(s) are still processing',
        v_unreviewed, v_processing
      );
  end if;

  select count(distinct reviewed.notification_id)::integer
  into v_reviewed
  from (
    select d.notification_id
    from app_private.notification_channel_backlog_decisions d
    where d.channel = p_channel and d.review_started_at = v_review_started_at
    union
    select e.entity_id
    from public.audit_events e
    join public.notification_outbox n on n.id = e.entity_id
    where e.entity_type = 'notification_outbox'
      and e.action = 'notification.backlog.expired'
      and e.actor_user_id is not null
      and e.occurred_at >= v_review_started_at
      and n.channel = p_channel
      and n.created_at <= v_review_started_at
  ) reviewed;

  update app_private.notification_channel_release_gates
  set state = 'ready',
      approved_at = v_approved_at,
      approved_by = v_actor,
      approval_reason = btrim(p_reason),
      reviewed_item_count = v_reviewed,
      updated_at = v_approved_at
  where channel = p_channel;

  insert into public.audit_events(
    actor_user_id, action, entity_type, entity_id, correlation_id, details
  ) values (
    v_actor,
    'notification.channel.release.approved',
    'notification_channel_release_gate',
    null,
    v_correlation_id,
    jsonb_build_object(
      'channel', p_channel,
      'review_started_at', v_review_started_at,
      'approved_at', v_approved_at,
      'reviewed_item_count', v_reviewed,
      'reason', btrim(p_reason),
      'gate_state', 'ready'
    )
  );

  return jsonb_build_object(
    'channel', p_channel,
    'state', 'ready',
    'approved_at', v_approved_at,
    'reviewed_item_count', v_reviewed,
    'correlation_id', v_correlation_id
  );
end;
$cbbs_owner_approve_notification_channel$;

-- Final pre-send gate check. Acquire the gate lock before the outbox row
-- so review start and provider authorisation use the same lock order.
create or replace function public.cbbs_authorize_notification_send(
  p_notification_id uuid,
  p_lease_token uuid
)
returns table (
  authorized boolean,
  reason text,
  event_type text,
  channel text,
  recipient_name text,
  recipient_email text,
  recipient_phone text,
  payload jsonb
)
language plpgsql
security definer
set search_path = pg_catalog
as $cbbs_authorize_notification_send$
declare
  v_notification public.notification_outbox%rowtype;
  v_customer public.customers%rowtype;
  v_latest_decision text;
  v_reason text;
  v_channel_gate_state text;
begin
  if p_notification_id is null or p_lease_token is null then
    return query select false, 'lease_not_current'::text,
      null::text, null::text, null::text, null::text, null::text, null::jsonb;
    return;
  end if;

  select g.state into v_channel_gate_state
  from app_private.notification_channel_release_gates g
  where g.channel = (
    select n.channel from public.notification_outbox n where n.id = p_notification_id
  )
  for share;

  select * into v_notification
  from public.notification_outbox n
  where n.id = p_notification_id
  for update;

  if not found
     or v_notification.status <> 'processing'
     or v_notification.lease_token is distinct from p_lease_token
     or v_notification.lease_expires_at <= clock_timestamp() then
    return query select false, 'lease_not_current'::text,
      null::text, null::text, null::text, null::text, null::text, null::jsonb;
    return;
  end if;

  if v_notification.channel not in ('email','whatsapp') then
    update public.notification_outbox n
    set status = 'cancelled',
        locked_at = null,
        lease_token = null,
        lease_expires_at = null,
        handoff_authorized_at = null,
        last_error_code = 'external_channel_not_supported'
    where n.id = p_notification_id
      and n.status = 'processing'
      and n.lease_token = p_lease_token;
    return query select false, 'channel_not_supported'::text,
      null::text, null::text, null::text, null::text, null::text, null::jsonb;
    return;
  end if;

  if v_channel_gate_state is distinct from 'ready' then
    -- A claim just before review start cannot reach the provider afterwards.
    -- A pre-authorised handoff remains processing for provider reconciliation.
    if v_notification.handoff_authorized_at is null then
      update public.notification_outbox n
      set status = 'pending',
          available_at = clock_timestamp(),
          locked_at = null,
          lease_token = null,
          lease_expires_at = null,
          handoff_authorized_at = null,
          last_error_code = 'channel_release_gate_closed'
      where n.id = p_notification_id
        and n.status = 'processing'
        and n.lease_token = p_lease_token;
    end if;
    return query select false, 'channel_release_gate_closed'::text,
      null::text, null::text, null::text, null::text, null::text, null::jsonb;
    return;
  end if;

  if v_notification.purpose = 'transactional' then
    return query select true, 'transactional'::text,
      v_notification.event_type, v_notification.channel,
      v_notification.recipient_name, v_notification.recipient_email,
      v_notification.recipient_phone, v_notification.payload;
    return;
  end if;

  if v_notification.purpose <> 'direct_marketing' then
    v_reason := 'notification_purpose_unclassified';
  else
    select c.* into v_customer
    from public.customers c
    where c.id = v_notification.customer_id;

    if not found then
      v_reason := 'customer_unavailable';
    elsif v_customer.status <> 'active' then
      v_reason := 'customer_not_active';
    elsif v_notification.channel = 'email'
      and lower(btrim(coalesce(v_notification.recipient_email,'')))
          is distinct from lower(btrim(coalesce(v_customer.email,''))) then
      v_reason := 'recipient_changed';
    elsif v_notification.channel = 'whatsapp'
      and nullif(regexp_replace(coalesce(v_notification.recipient_phone,''), '[^0-9]', '', 'g'), '')
          is distinct from nullif(regexp_replace(coalesce(v_customer.phone,''), '[^0-9]', '', 'g'), '') then
      v_reason := 'recipient_changed';
    else
      select e.decision into v_latest_decision
      from public.customer_consent_events e
      where e.customer_id = v_notification.customer_id
        and e.channel = v_notification.channel
        and e.purpose = 'direct_marketing'
      order by e.recorded_at desc, e.id desc
      limit 1;
      if v_latest_decision is distinct from 'granted' then
        v_reason := 'consent_not_active';
      end if;
    end if;
  end if;

  if v_reason is not null then
    update public.notification_outbox n
    set status = 'cancelled',
        locked_at = null,
        lease_token = null,
        lease_expires_at = null,
        handoff_authorized_at = null,
        last_error_code = left(v_reason, 100)
    where n.id = p_notification_id
      and n.status = 'processing'
      and n.lease_token = p_lease_token;
    return query select false, v_reason,
      null::text, null::text, null::text, null::text, null::text, null::jsonb;
    return;
  end if;

  update public.notification_outbox n
  set handoff_authorized_at = coalesce(n.handoff_authorized_at, clock_timestamp())
  where n.id = p_notification_id
    and n.status = 'processing'
    and n.lease_token = p_lease_token;

  return query select true, 'consent_active'::text,
    v_notification.event_type, v_notification.channel,
    v_notification.recipient_name, v_notification.recipient_email,
    v_notification.recipient_phone, v_notification.payload;
end;
$cbbs_authorize_notification_send$;

-- Keep the existing worker contract, but make both stale-consent cleanup and
-- row claiming respect the channel's owner-approved gate.
create or replace function public.cbbs_claim_notification_batch(
  p_batch_size integer default 25,
  p_lease_seconds integer default 120,
  p_channels text[] default array['email','whatsapp']::text[]
)
returns table (
  notification_id uuid,
  lease_token uuid,
  event_type text,
  channel text,
  recipient_name text,
  recipient_email text,
  recipient_phone text,
  payload jsonb,
  attempt_number integer,
  lease_expires_at timestamptz
)
language plpgsql
security definer
set search_path = pg_catalog
as $cbbs_claim_notification_batch$
begin
  if p_batch_size is null or p_batch_size < 1 or p_batch_size > 100 then
    raise exception using errcode = '22023', message = 'Batch size must be between 1 and 100';
  end if;
  if p_lease_seconds is null or p_lease_seconds < 30 or p_lease_seconds > 900 then
    raise exception using errcode = '22023', message = 'Lease duration must be between 30 and 900 seconds';
  end if;
  if p_channels is null
     or cardinality(p_channels) < 1
     or cardinality(p_channels) > 2
     or array_position(p_channels, null) is not null
     or not (p_channels <@ array['email','whatsapp']::text[])
     or cardinality(p_channels) <> (
       select count(distinct requested_channel)::integer
       from unnest(p_channels) as requested(requested_channel)
     ) then
    raise exception using errcode = '22023',
      message = 'Notification channels must be a unique non-empty subset of email and whatsapp';
  end if;

  -- Hold each channel gate shared lock until this RPC transaction commits.
  -- Starting a review takes FOR UPDATE on the same row, so no claim can
  -- continue with a stale pre-review state after review has started.
  perform 1
  from app_private.notification_channel_release_gates g
  where g.channel = any(p_channels)
  for share;

  update public.notification_outbox n
  set status = 'cancelled',
      locked_at = null,
      lease_token = null,
      lease_expires_at = null,
      handoff_authorized_at = null,
      last_error_code = case
        when n.purpose = 'unclassified' then 'notification_purpose_unclassified'
        else 'marketing_permission_not_active'
      end
  where (
      n.status in ('pending','failed')
      or (n.status = 'processing' and n.lease_expires_at <= clock_timestamp())
    )
    and n.channel = any(p_channels)
    and exists (
      select 1
      from app_private.notification_channel_release_gates g
      where g.channel = n.channel and g.state = 'ready'
    )
    and (
      n.purpose = 'unclassified'
      or (
        n.purpose = 'direct_marketing'
        and not app_private.cbbs_direct_marketing_delivery_allowed(
          n.customer_id, n.channel, n.recipient_email, n.recipient_phone
        )
      )
    );

  return query
  with candidates as (
    select n.id
    from public.notification_outbox n
    where (
      (n.status in ('pending','failed') and n.available_at <= clock_timestamp())
      or
      (n.status = 'processing' and n.lease_expires_at <= clock_timestamp())
    )
      and n.channel = any(p_channels)
      and n.channel in ('email','whatsapp')
      and n.purpose in ('transactional','direct_marketing')
      and exists (
        select 1
        from app_private.notification_channel_release_gates g
        where g.channel = n.channel and g.state = 'ready'
      )
      and (
        n.purpose = 'transactional'
        or app_private.cbbs_direct_marketing_delivery_allowed(
          n.customer_id, n.channel, n.recipient_email, n.recipient_phone
        )
      )
    order by n.available_at, n.created_at, n.id
    for update skip locked
    limit p_batch_size
  ),
  claimed as (
    update public.notification_outbox n
    set status = 'processing',
        attempts = n.attempts + 1,
        locked_at = clock_timestamp(),
        lease_token = gen_random_uuid(),
        lease_expires_at = clock_timestamp() + make_interval(secs => p_lease_seconds),
        handoff_authorized_at = null,
        last_error_code = case
          when n.status = 'processing' then 'delivery_lease_expired'
          else n.last_error_code
        end
    from candidates c
    where n.id = c.id
    returning n.id, n.lease_token, n.event_type, n.channel,
      n.recipient_name, n.recipient_email, n.recipient_phone,
      n.payload, n.attempts, n.lease_expires_at, n.purpose
  )
  select claimed.id, claimed.lease_token, claimed.event_type, claimed.channel,
    case when claimed.purpose = 'direct_marketing' then null::text else claimed.recipient_name end,
    case when claimed.purpose = 'direct_marketing' then null::text else claimed.recipient_email end,
    case when claimed.purpose = 'direct_marketing' then null::text else claimed.recipient_phone end,
    case when claimed.purpose = 'direct_marketing' then null::jsonb else claimed.payload end,
    claimed.attempts, claimed.lease_expires_at
  from claimed;
end;
$cbbs_claim_notification_batch$;

revoke all on function public.cbbs_owner_start_notification_channel_review(text)
  from public, anon;
revoke all on function public.cbbs_owner_notification_channel_review(text,integer,timestamp with time zone,uuid)
  from public, anon;
revoke all on function public.cbbs_owner_decide_notification_channel_backlog(text,uuid[],text,text)
  from public, anon;
revoke all on function public.cbbs_owner_approve_notification_channel(text,text)
  from public, anon;
revoke all on function public.cbbs_claim_notification_batch(integer,integer,text[])
  from public, anon, authenticated;

grant execute on function public.cbbs_owner_start_notification_channel_review(text)
  to authenticated;
grant execute on function public.cbbs_owner_notification_channel_review(text,integer,timestamp with time zone,uuid)
  to authenticated;
grant execute on function public.cbbs_owner_decide_notification_channel_backlog(text,uuid[],text,text)
  to authenticated;
grant execute on function public.cbbs_owner_approve_notification_channel(text,text)
  to authenticated;
grant execute on function public.cbbs_claim_notification_batch(integer,integer,text[])
  to service_role;

comment on table app_private.notification_channel_release_gates is
  'Private fail-closed release gates. External claims remain blocked until an owner reviews the channel backlog and explicitly approves the channel.';
comment on table app_private.notification_channel_backlog_decisions is
  'Private per-notification retain/expire decisions tied to a specific channel review start time; browser roles have no direct table access.';
comment on function public.cbbs_owner_start_notification_channel_review(text) is
  'Owner-only operation that pauses new channel claims and starts a timestamp-bounded, auditable backlog review.';
comment on function public.cbbs_owner_notification_channel_review(text,integer,timestamp with time zone,uuid) is
  'Owner-only keyset-paginated safe projection of one channel backlog review; never returns recipients or raw payload.';
comment on function public.cbbs_owner_decide_notification_channel_backlog(text,uuid[],text,text) is
  'Owner-only audited retain/expire decisions for up to 50 queue records in an active channel review. Expiry remains limited to 24-hour-old, non-handed-off rows.';
comment on function public.cbbs_owner_approve_notification_channel(text,text) is
  'Owner-only approval of a channel for dispatcher claims after every pre-review pending/failed row is reviewed and no pre-existing processing lease remains.';
comment on function public.cbbs_claim_notification_batch(integer,integer,text[]) is
  'Service-role-only, concurrency-safe outbox claim. Claims only requested email/WhatsApp channels whose private owner release gate is ready; internal owner inbox events are never claimable.';

commit;
