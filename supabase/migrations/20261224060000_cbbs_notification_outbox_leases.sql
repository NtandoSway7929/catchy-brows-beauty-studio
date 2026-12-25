-- CBBS notification outbox dispatch leases.
-- Gateway-neutral worker contract: this migration does not send messages or
-- choose an email/WhatsApp vendor. Delivery remains an external worker task.

alter table public.notification_outbox
  add column lease_token uuid,
  add column lease_expires_at timestamptz;

alter table public.notification_outbox
  add constraint notification_outbox_lease_state_check
  check (
    (status = 'processing' and lease_token is not null and lease_expires_at is not null and locked_at is not null)
    or
    (status <> 'processing' and lease_token is null and lease_expires_at is null and locked_at is null)
  );

create index notification_outbox_expired_lease_idx
  on public.notification_outbox(lease_expires_at)
  where status = 'processing';

create or replace function public.cbbs_claim_notification_batch(
  p_batch_size integer default 25,
  p_lease_seconds integer default 120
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

  return query
  with candidates as (
    select n.id
    from public.notification_outbox n
    where (
      (n.status in ('pending','failed') and n.available_at <= clock_timestamp())
      or
      (n.status = 'processing' and n.lease_expires_at <= clock_timestamp())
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
        last_error_code = case
          when n.status = 'processing' then 'delivery_lease_expired'
          else n.last_error_code
        end
    from candidates c
    where n.id = c.id
    returning n.id, n.lease_token, n.event_type, n.channel,
      n.recipient_name, n.recipient_email, n.recipient_phone,
      n.payload, n.attempts, n.lease_expires_at
  )
  select claimed.id, claimed.lease_token, claimed.event_type, claimed.channel,
    claimed.recipient_name, claimed.recipient_email, claimed.recipient_phone,
    claimed.payload, claimed.attempts, claimed.lease_expires_at
  from claimed;
end;
$$;

create or replace function public.cbbs_complete_notification_attempt(
  p_notification_id uuid,
  p_lease_token uuid,
  p_outcome text,
  p_retry_at timestamptz default null,
  p_provider_reference text default null,
  p_error_code text default null
)
returns void
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_notification public.notification_outbox%rowtype;
begin
  if p_notification_id is null or p_lease_token is null then
    raise exception using errcode = '22023', message = 'Notification ID and lease token are required';
  end if;
  if p_outcome not in ('sent','failed') then
    raise exception using errcode = '22023', message = 'Outcome must be sent or failed';
  end if;
  if p_outcome = 'failed' and (p_retry_at is null or p_retry_at <= clock_timestamp()) then
    raise exception using errcode = '22023', message = 'Failed delivery requires a future retry time';
  end if;
  if p_outcome = 'sent' and p_retry_at is not null then
    raise exception using errcode = '22023', message = 'Successful delivery cannot have a retry time';
  end if;

  select * into v_notification
  from public.notification_outbox
  where id = p_notification_id
  for update;

  if not found
     or v_notification.status <> 'processing'
     or v_notification.lease_token is distinct from p_lease_token
     or v_notification.lease_expires_at <= clock_timestamp() then
    raise exception using errcode = '55000', message = 'Notification lease is missing, expired, or no longer owned';
  end if;

  insert into public.notification_attempts(
    notification_id, outcome, provider_reference, error_code
  ) values (
    p_notification_id, p_outcome,
    nullif(left(coalesce(p_provider_reference,''), 200), ''),
    nullif(left(coalesce(p_error_code,''), 100), '')
  );

  update public.notification_outbox
  set status = p_outcome,
      available_at = case when p_outcome = 'failed' then p_retry_at else available_at end,
      sent_at = case when p_outcome = 'sent' then clock_timestamp() else null end,
      last_error_code = case when p_outcome = 'failed'
        then nullif(left(coalesce(p_error_code,''), 100), '')
        else null end,
      locked_at = null,
      lease_token = null,
      lease_expires_at = null
  where id = p_notification_id;
end;
$$;

revoke all on function public.cbbs_claim_notification_batch(integer,integer) from public, anon, authenticated;
revoke all on function public.cbbs_complete_notification_attempt(uuid,uuid,text,timestamp with time zone,text,text) from public, anon, authenticated;
grant execute on function public.cbbs_claim_notification_batch(integer,integer) to service_role;
grant execute on function public.cbbs_complete_notification_attempt(uuid,uuid,text,timestamp with time zone,text,text) to service_role;

comment on function public.cbbs_claim_notification_batch(integer,integer) is
  'Service-role-only, concurrency-safe outbox claim. Uses SKIP LOCKED and expiring leases. Delivery is at-least-once; workers must use provider idempotency where supported.';
comment on function public.cbbs_complete_notification_attempt(uuid,uuid,text,timestamp with time zone,text,text) is
  'Service-role-only lease acknowledgement. Records delivery outcome and requires the current, unexpired lease token. Failed outcomes require the worker to supply a future retry time.';
