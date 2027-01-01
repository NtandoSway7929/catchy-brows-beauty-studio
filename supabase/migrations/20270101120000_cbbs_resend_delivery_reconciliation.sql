-- Resend transactional email delivery reconciliation.
-- Keep historical Brevo rows readable, but all new provider events are Resend.
-- This migration does not create provider credentials, open channel gates or send email.
begin;

alter table public.notification_delivery_events
  drop constraint if exists notification_delivery_events_provider_check;

alter table public.notification_delivery_events
  add constraint notification_delivery_events_provider_check
  check (provider in ('brevo', 'resend'));

create or replace function public.cbbs_record_resend_delivery_event(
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
     or length(p_provider_message_id) <> 36
     or p_provider_message_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     or p_event_type is null
     or p_event_type not in (
       'sent','delivered','deferred','soft_bounced','hard_bounced',
       'invalid_email','blocked','spam','error'
     )
     or p_occurred_at is null
     or p_occurred_at > clock_timestamp() + interval '5 minutes' then
    raise exception using errcode = '22023', message = 'Invalid Resend delivery event';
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
    p_notification_id, 'resend', p_event_key, p_provider_message_id,
    p_event_type, p_occurred_at
  )
  on conflict (provider, provider_event_key) do nothing;

  get diagnostics v_inserted = row_count;
  if v_inserted = 0 then
    return false;
  end if;

  -- A provider event confirms the handoff outcome and repairs an interrupted
  -- database acknowledgement. The detailed delivery state remains separate.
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

revoke all on function public.cbbs_record_resend_delivery_event(uuid,text,text,text,timestamp with time zone)
  from public, anon, authenticated;
grant execute on function public.cbbs_record_resend_delivery_event(uuid,text,text,text,timestamp with time zone)
  to service_role;

drop function if exists public.cbbs_record_brevo_delivery_event(uuid,text,text,text,timestamp with time zone);

comment on table public.notification_delivery_events is
  'Deduplicated Resend delivery events. Historical Brevo rows may remain. Stores no recipient address, subject, message body or raw webhook payload.';
comment on function public.cbbs_record_resend_delivery_event(uuid,text,text,text,timestamp with time zone) is
  'Service-role-only Resend webhook reconciliation. Correlates using the outbox UUID tag and Svix event ID hash; closes interrupted handoff and updates delivery status.';

commit;
