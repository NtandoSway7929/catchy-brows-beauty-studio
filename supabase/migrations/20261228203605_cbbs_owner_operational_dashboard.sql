-- Read-only operational summary for the CBBS owner workspace.
-- Returns aggregate counts only; customer details and payment payloads stay in their existing workflows.
begin;

create or replace function public.cbbs_owner_operational_dashboard_summary()
returns table (
  pending_appointment_requests bigint,
  pending_reschedule_requests bigint,
  customer_records_added_last_7_days bigint,
  unread_payment_alerts bigint,
  unread_owner_alerts bigint
)
language plpgsql
stable
security definer
set search_path = pg_catalog
as $cbbs_owner_operational_dashboard_summary$
begin
  if not app_private.is_owner() then
    raise exception using errcode = '42501', message = 'Owner access required';
  end if;

  return query
  select
    (
      select count(*)::bigint
      from public.appointments a
      where a.status in ('requested', 'awaiting_review')
    ),
    (
      select count(*)::bigint
      from public.appointment_reschedule_requests r
      where r.status = 'pending'
    ),
    (
      select count(*)::bigint
      from public.customers c
      where c.created_at >= now() - interval '7 days'
        and c.created_at <= now()
    ),
    (
      select count(*)::bigint
      from public.notification_outbox n
      where n.channel = 'internal'
        and n.purpose = 'transactional'
        and n.owner_read_at is null
        and n.event_type like '%payment%'
    ),
    public.cbbs_owner_unread_notification_count();
end;
$cbbs_owner_operational_dashboard_summary$;

revoke all on function public.cbbs_owner_operational_dashboard_summary()
  from public, anon;
grant execute on function public.cbbs_owner_operational_dashboard_summary()
  to authenticated;

comment on function public.cbbs_owner_operational_dashboard_summary() is
  'Owner-only aggregate dashboard counts for pending appointments, pending reschedules, recent customer records, unread payment alerts, and unread internal alerts. Returns no customer or payment details and performs no writes.';

commit;
