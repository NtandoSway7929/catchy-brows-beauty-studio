-- Minimal, service-role-only Brevo delivery reconciliation.
-- This stores no recipient address, subject, message body or raw webhook payload.
begin;

alter table public.notification_outbox
  add column provider_delivery_status text
    check (provider_delivery_status in (
      'sent','delivered','deferred','soft_bounced','hard_bounced',
      'invalid_email','blocked','spam','error'
    )),
  add column provider_delivery_status_at timestamptz;

create table public.notification_delivery_events (
  id bigint generated always as identity primary key,
  notification_id uuid not null references public.notification_outbox(id) on delete restrict,
  provider text not null check (provider = 'brevo'),
  provider_event_key text not null check (provider_event_key ~ '^[0-9a-f]{64}$'),
  provider_message_id text not null check (
    length(provider_message_id) between 1 and 200
    and provider_message_id ~ '^[A-Za-z0-9._@+-]+$'
  ),
  event_type text not null check (event_type in (
    'sent','delivered','deferred','soft_bounced','hard_bounced',
    'invalid_email','blocked','spam','error'
  )),
  occurred_at timestamptz not null,
  received_at timestamptz not null default clock_timestamp(),
  constraint notification_delivery_events_provider_key
    unique (provider, provider_event_key)
);

create index notification_delivery_events_notification_idx
  on public.notification_delivery_events(notification_id, occurred_at desc);

alter table public.notification_delivery_events enable row level security;
revoke all on table public.notification_delivery_events from public, anon, authenticated;
grant select on table public.notification_delivery_events to authenticated;
create policy owner_read_notification_delivery_events
  on public.notification_delivery_events for select to authenticated
  using ((select app_private.is_owner()));

create or replace function public.cbbs_record_brevo_delivery_event(
  p_notification_id uuid,
  p_event_key text,
  p_provider_message_id text,
  p_event_type text,
  p_occurred_at timestamptz
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_inserted integer;
begin
  if p_notification_id is null
     or p_event_key is null
     or p_event_key !~ '^[0-9a-f]{64}$'
     or p_provider_message_id is null
     or length(p_provider_message_id) < 1
     or length(p_provider_message_id) > 200
     or p_provider_message_id !~ '^[A-Za-z0-9._@+-]+$'
     or p_event_type is null
     or p_event_type not in (
       'sent','delivered','deferred','soft_bounced','hard_bounced',
       'invalid_email','blocked','spam','error'
     )
     or p_occurred_at is null
     or p_occurred_at > clock_timestamp() + interval '5 minutes' then
    raise exception using errcode = '22023', message = 'Invalid Brevo delivery event';
  end if;

  if not exists (
    select 1 from public.notification_outbox n
    where n.id = p_notification_id and n.channel = 'email'
  ) then
    return false;
  end if;

  insert into public.notification_delivery_events(
    notification_id, provider, provider_event_key, provider_message_id,
    event_type, occurred_at
  ) values (
    p_notification_id, 'brevo', p_event_key, p_provider_message_id,
    p_event_type, p_occurred_at
  )
  on conflict (provider, provider_event_key) do nothing;

  get diagnostics v_inserted = row_count;
  if v_inserted = 0 then
    return false;
  end if;

  -- A provider event proves Brevo accepted the message. "sent" is the outbox
  -- handoff outcome; provider_delivery_status separately records delivery state.
  -- This also reconciles an interrupted worker acknowledgement and clears its lease.
  update public.notification_outbox n
  set status = 'sent',
      sent_at = coalesce(n.sent_at, p_occurred_at),
      last_error_code = null,
      locked_at = null,
      lease_token = null,
      lease_expires_at = null,
      handoff_authorized_at = null,
      provider_delivery_status = case
        when n.provider_delivery_status_at is null
          or p_occurred_at >= n.provider_delivery_status_at
          then p_event_type
        else n.provider_delivery_status
      end,
      provider_delivery_status_at = case
        when n.provider_delivery_status_at is null
          or p_occurred_at >= n.provider_delivery_status_at
          then p_occurred_at
        else n.provider_delivery_status_at
      end
  where n.id = p_notification_id and n.channel = 'email';

  return true;
end;
$$;

revoke all on function public.cbbs_record_brevo_delivery_event(uuid,text,text,text,timestamp with time zone)
  from public, anon, authenticated;
grant execute on function public.cbbs_record_brevo_delivery_event(uuid,text,text,text,timestamp with time zone)
  to service_role;

comment on table public.notification_delivery_events is
  'Deduplicated provider events. Stores no recipient email, subject, message body or raw webhook payload.';
comment on function public.cbbs_record_brevo_delivery_event(uuid,text,text,text,timestamp with time zone) is
  'Service-role-only Brevo webhook reconciliation. Correlates via the outbox UUID and event key; closes interrupted handoff and updates provider delivery status.';

commit;
