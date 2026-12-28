-- Owner-only review and expiry for stale external notification backlog.
-- Only queued/retryable email/WhatsApp rows are visible. Internal inbox events,
-- provider-authorised handoffs and processing leases are never eligible.
begin;

create or replace function public.cbbs_owner_notification_backlog(
  p_limit integer default 100
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = pg_catalog
as $cbbs_owner_notification_backlog$
declare
  v_summary jsonb;
  v_rows jsonb;
begin
  if not app_private.is_owner() then
    raise exception using errcode = '42501', message = 'Owner access required';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 100 then
    raise exception using errcode = '22023', message = 'Backlog row limit must be between 1 and 100';
  end if;

  select jsonb_build_object(
    'pending_email', count(*) filter (where n.channel = 'email' and n.status = 'pending'),
    'failed_email', count(*) filter (where n.channel = 'email' and n.status = 'failed'),
    'processing_email', count(*) filter (where n.channel = 'email' and n.status = 'processing'),
    'pending_whatsapp', count(*) filter (where n.channel = 'whatsapp' and n.status = 'pending'),
    'failed_whatsapp', count(*) filter (where n.channel = 'whatsapp' and n.status = 'failed'),
    'processing_whatsapp', count(*) filter (where n.channel = 'whatsapp' and n.status = 'processing')
  )
  into v_summary
  from public.notification_outbox n
  where n.channel in ('email','whatsapp')
    and n.purpose in ('transactional','direct_marketing')
    and n.status in ('pending','failed','processing');

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'notification_id', q.id,
        'event_type', q.event_type,
        'channel', q.channel,
        'purpose', q.purpose,
        'queue_status', q.status,
        'attempts', q.attempts,
        'created_at', q.created_at,
        'available_at', q.available_at,
        'retry_waiting', q.available_at > clock_timestamp(),
        'age_hours', floor(extract(epoch from (clock_timestamp() - q.created_at)) / 3600)::integer,
        'last_error_code', q.last_error_code,
        'provider_delivery_status', q.provider_delivery_status,
        'provider_delivery_status_at', q.provider_delivery_status_at,
        'can_expire',
          q.created_at <= clock_timestamp() - interval '24 hours'
          and q.handoff_authorized_at is null
      )
      order by q.created_at asc, q.id asc
    ),
    '[]'::jsonb
  )
  into v_rows
  from (
    select
      n.id,
      n.event_type,
      n.channel,
      n.purpose,
      n.status,
      n.attempts,
      n.created_at,
      n.available_at,
      n.last_error_code,
      n.provider_delivery_status,
      n.provider_delivery_status_at,
      n.handoff_authorized_at
    from public.notification_outbox n
    where n.channel in ('email','whatsapp')
      and n.purpose in ('transactional','direct_marketing')
      and n.status in ('pending','failed')
    order by n.created_at asc, n.id asc
    limit p_limit
  ) q;

  return jsonb_build_object(
    'summary', v_summary,
    'rows', v_rows,
    'row_limit', p_limit,
    'expiry_minimum_age_hours', 24
  );
end;
$cbbs_owner_notification_backlog$;

create or replace function public.cbbs_owner_expire_notification_backlog(
  p_notification_ids uuid[],
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $cbbs_owner_expire_notification_backlog$
declare
  v_actor uuid;
  v_correlation_id uuid := gen_random_uuid();
  v_expired integer;
begin
  if not app_private.is_owner() then
    raise exception using errcode = '42501', message = 'Owner access required';
  end if;

  v_actor := auth.uid();
  if v_actor is null then
    raise exception using errcode = '42501', message = 'Owner session is required';
  end if;
  if p_notification_ids is null
     or cardinality(p_notification_ids) < 1
     or cardinality(p_notification_ids) > 50
     or array_position(p_notification_ids, null) is not null
     or cardinality(p_notification_ids) <> (
       select count(distinct requested_id)::integer
       from unnest(p_notification_ids) as requested(requested_id)
     ) then
    raise exception using errcode = '22023',
      message = 'Select between 1 and 50 unique notification IDs';
  end if;
  if p_reason is null
     or length(btrim(p_reason)) < 10
     or length(btrim(p_reason)) > 250 then
    raise exception using errcode = '22023',
      message = 'Expiry reason must be between 10 and 250 characters';
  end if;

  -- Locking the outbox rows serializes this operation against provider claims.
  -- If a dispatcher wins the lock first, the row becomes processing and is
  -- excluded. If this operation wins first, the dispatcher can no longer claim it.
  with eligible as (
    select
      n.id,
      n.channel,
      n.purpose,
      n.status as previous_status,
      n.created_at,
      n.last_error_code
    from public.notification_outbox n
    where n.id = any(p_notification_ids)
      and n.channel in ('email','whatsapp')
      and n.purpose in ('transactional','direct_marketing')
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
      and n.status = e.previous_status
    returning
      n.id,
      e.channel,
      e.purpose,
      e.previous_status,
      e.created_at,
      e.last_error_code as previous_error_code
  )
  insert into public.audit_events(
    actor_user_id,
    action,
    entity_type,
    entity_id,
    correlation_id,
    details
  )
  select
    v_actor,
    'notification.backlog.expired',
    'notification_outbox',
    e.id,
    v_correlation_id,
    jsonb_build_object(
      'channel', e.channel,
      'purpose', e.purpose,
      'previous_status', e.previous_status,
      'previous_error_code', e.previous_error_code,
      'created_at', e.created_at,
      'minimum_age_hours', 24,
      'reason', btrim(p_reason)
    )
  from expired e;

  get diagnostics v_expired = row_count;

  return jsonb_build_object(
    'expired_count', v_expired,
    'skipped_count', cardinality(p_notification_ids) - v_expired,
    'correlation_id', v_correlation_id
  );
end;
$cbbs_owner_expire_notification_backlog$;

revoke all on function public.cbbs_owner_notification_backlog(integer)
  from public, anon;
revoke all on function public.cbbs_owner_expire_notification_backlog(uuid[],text)
  from public, anon;

grant execute on function public.cbbs_owner_notification_backlog(integer)
  to authenticated;
grant execute on function public.cbbs_owner_expire_notification_backlog(uuid[],text)
  to authenticated;

comment on function public.cbbs_owner_notification_backlog(integer) is
  'Owner-only safe projection of the oldest pending/failed external notification rows. Never returns recipient details or raw payloads; processing rows are count-only and never listed as expirable.';
comment on function public.cbbs_owner_expire_notification_backlog(uuid[],text) is
  'Audited owner-only expiry of selected pending/failed email or WhatsApp rows at least 24 hours old with no provider-authorised handoff. Internal rows, processing leases, recent rows, sent rows and already-cancelled rows are excluded.';

commit;
