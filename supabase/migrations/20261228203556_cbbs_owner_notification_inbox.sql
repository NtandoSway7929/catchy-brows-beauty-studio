-- CBBS owner-only operational notification inbox.
-- The browser receives safe summaries only; it never reads raw outbox payloads.
begin;

alter table public.notification_outbox
  add column owner_read_at timestamptz;

-- Outbox rows include destination details and payloads. Owner workflows now use
-- the summary RPCs below rather than direct PostgREST table access.
drop policy if exists owner_read_notification_outbox on public.notification_outbox;
revoke all on table public.notification_outbox from anon, authenticated;

create index notification_outbox_owner_inbox_idx
  on public.notification_outbox(created_at desc, id desc)
  where channel = 'internal' and purpose = 'transactional';

create or replace function public.cbbs_owner_notification_inbox(
  p_limit integer default 50,
  p_unread_only boolean default false
)
returns table (
  notification_id uuid,
  event_type text,
  title text,
  summary text,
  severity text,
  created_at timestamptz,
  read_at timestamptz,
  queue_status text
)
language plpgsql
stable
security definer
set search_path = pg_catalog
as $cbbs_owner_notification_inbox$
begin
  if not app_private.is_owner() then
    raise exception using errcode = '42501', message = 'Owner access required';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 100 then
    raise exception using errcode = '22023', message = 'Notification limit must be between 1 and 100';
  end if;
  if p_unread_only is null then
    raise exception using errcode = '22023', message = 'Unread filter must be specified';
  end if;

  return query
  select
    n.id,
    n.event_type,
    case n.event_type
      when 'appointment.requested' then 'New appointment request'
      when 'appointment.reschedule_requested' then 'Appointment reschedule request'
      when 'training.payment_obligation_missing' then 'Training payment obligation missing'
      when 'event.payment_obligation_missing' then 'Event payment obligation missing'
      when 'training.payment_deadline_cancelled' then 'Training booking cancelled at payment deadline'
      when 'event.payment_deadline_cancelled' then 'Event booking cancelled at payment deadline'
      when 'training.payment_deadline_verification_required' then 'Training payment needs verification'
      when 'event.payment_deadline_verification_required' then 'Event payment needs verification'
      when 'payment.checkout_late_success_requires_owner_review' then 'Late checkout payment requires review'
      else 'Studio operational notification'
    end::text,
    case n.event_type
      when 'appointment.requested' then 'A customer has submitted an appointment request. Review the requested time, services and availability before confirming.'
      when 'appointment.reschedule_requested' then 'A customer has requested a different appointment time. The original confirmed booking remains in place until you approve the change.'
      when 'training.payment_obligation_missing' then 'A confirmed training booking has no payment obligation. Review the booking and correct its payment setup before issuing payment instructions.'
      when 'event.payment_obligation_missing' then 'A confirmed event booking has no payment obligation. Review the booking and correct its payment setup before issuing payment instructions.'
      when 'training.payment_deadline_cancelled' then 'A training booking was cancelled when its final payment deadline passed. Review the payment outcome and released calendar allocation.'
      when 'event.payment_deadline_cancelled' then 'An event booking was cancelled when its final payment deadline passed. Review the payment outcome and released calendar allocation.'
      when 'training.payment_deadline_verification_required' then 'A training payment is on hold while the provider result is verified. Keep the booking and capacity allocation reserved until the attempt is resolved.'
      when 'event.payment_deadline_verification_required' then 'An event payment is on hold while the provider result is verified. Keep the booking and calendar allocation reserved until the attempt is resolved.'
      when 'payment.checkout_late_success_requires_owner_review' then 'A provider reported a successful checkout after the payment deadline. Review the receipt; it was not automatically allocated to the booking.'
      else 'An internal studio event was recorded. Review the relevant studio workflow for the next action.'
    end::text,
    case
      when n.event_type = 'payment.checkout_late_success_requires_owner_review' then 'critical'
      when n.event_type in (
        'training.payment_obligation_missing',
        'event.payment_obligation_missing',
        'training.payment_deadline_verification_required',
        'event.payment_deadline_verification_required'
      ) then 'warning'
      else 'info'
    end::text,
    n.created_at,
    n.owner_read_at,
    n.status
  from public.notification_outbox n
  where n.channel = 'internal'
    and n.purpose = 'transactional'
    and (not p_unread_only or n.owner_read_at is null)
  order by n.created_at desc, n.id desc
  limit p_limit;
end;
$cbbs_owner_notification_inbox$;

create or replace function public.cbbs_owner_mark_notification_read(
  p_notification_id uuid
)
returns table (
  notification_id uuid,
  read_at timestamptz
)
language plpgsql
security definer
set search_path = pg_catalog
as $cbbs_owner_mark_notification_read$
declare
  v_rows integer;
begin
  if not app_private.is_owner() then
    raise exception using errcode = '42501', message = 'Owner access required';
  end if;
  if p_notification_id is null then
    raise exception using errcode = '22023', message = 'A notification ID is required';
  end if;

  return query
  update public.notification_outbox n
  set owner_read_at = coalesce(n.owner_read_at, clock_timestamp())
  where n.id = p_notification_id
    and n.channel = 'internal'
    and n.purpose = 'transactional'
  returning n.id, n.owner_read_at;

  get diagnostics v_rows = row_count;
  if v_rows = 0 then
    raise exception using errcode = 'P0002', message = 'Studio notification was not found';
  end if;
end;
$cbbs_owner_mark_notification_read$;

create or replace function public.cbbs_owner_mark_all_notifications_read()
returns integer
language plpgsql
security definer
set search_path = pg_catalog
as $cbbs_owner_mark_all_notifications_read$
declare
  v_rows integer;
begin
  if not app_private.is_owner() then
    raise exception using errcode = '42501', message = 'Owner access required';
  end if;

  update public.notification_outbox n
  set owner_read_at = clock_timestamp()
  where n.channel = 'internal'
    and n.purpose = 'transactional'
    and n.owner_read_at is null;

  get diagnostics v_rows = row_count;
  return v_rows;
end;
$cbbs_owner_mark_all_notifications_read$;

revoke all on function public.cbbs_owner_notification_inbox(integer,boolean)
  from public, anon;
revoke all on function public.cbbs_owner_mark_notification_read(uuid)
  from public, anon;
revoke all on function public.cbbs_owner_mark_all_notifications_read()
  from public, anon;

grant execute on function public.cbbs_owner_notification_inbox(integer,boolean)
  to authenticated;
grant execute on function public.cbbs_owner_mark_notification_read(uuid)
  to authenticated;
grant execute on function public.cbbs_owner_mark_all_notifications_read()
  to authenticated;

comment on column public.notification_outbox.owner_read_at is
  'Owner inbox acknowledgement timestamp for channel=internal transactional notifications. It is separate from delivery status.';
comment on function public.cbbs_owner_notification_inbox(integer,boolean) is
  'Owner-only safe inbox projection. Returns fixed summaries and read state; never returns recipient contact fields or raw payload.';
comment on function public.cbbs_owner_mark_notification_read(uuid) is
  'Owner-only acknowledgement of one internal transactional notification.';
comment on function public.cbbs_owner_mark_all_notifications_read() is
  'Owner-only acknowledgement of all unread internal transactional notifications.';

commit;
