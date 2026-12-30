-- Add strict channel-scoped notification claims.
-- A provider can be enabled for email without leasing WhatsApp rows, and vice versa.
-- Internal owner inbox events are never claimable by the external dispatcher.
begin;

drop function public.cbbs_claim_notification_batch(integer,integer);

create function public.cbbs_claim_notification_batch(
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
as $$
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
$$;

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
as $$
declare
  v_notification public.notification_outbox%rowtype;
  v_customer public.customers%rowtype;
  v_latest_decision text;
  v_reason text;
begin
  if p_notification_id is null or p_lease_token is null then
    return query select false, 'lease_not_current'::text,
      null::text, null::text, null::text, null::text, null::text, null::jsonb;
    return;
  end if;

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
$$;

revoke all on function public.cbbs_claim_notification_batch(integer,integer,text[])
  from public, anon, authenticated;
grant execute on function public.cbbs_claim_notification_batch(integer,integer,text[])
  to service_role;

comment on function public.cbbs_claim_notification_batch(integer,integer,text[]) is
  'Service-role-only, concurrency-safe outbox claim. Claims only the requested email/WhatsApp channels and never internal owner inbox events. Uses SKIP LOCKED and expiring leases; marketing consent checks remain channel-specific.';

comment on function public.cbbs_authorize_notification_send(uuid,uuid) is
  'Final lease and purpose authorization before external handoff. Rejects internal or unsupported channels, preserves transactional delivery settings, and rechecks channel-specific direct-marketing consent at handoff.';

commit;
