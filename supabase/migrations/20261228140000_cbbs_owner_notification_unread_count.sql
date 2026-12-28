-- CBBS full unread-count RPC for the owner notification navigation link.
begin;
create or replace function public.cbbs_owner_unread_notification_count()
returns bigint
language plpgsql
stable
security definer
set search_path = pg_catalog
as $cbbs_owner_unread_notification_count$
begin
  if not app_private.is_owner() then
    raise exception using errcode = '42501', message = 'Owner access required';
  end if;
  return (
    select count(*)
    from public.notification_outbox n
    where n.channel = 'internal'
      and n.purpose = 'transactional'
      and n.owner_read_at is null
  );
end;
$cbbs_owner_unread_notification_count$;
revoke all on function public.cbbs_owner_unread_notification_count() from public, anon;
grant execute on function public.cbbs_owner_unread_notification_count() to authenticated;
comment on function public.cbbs_owner_unread_notification_count() is
  'Owner-only aggregate count of all unread internal transactional notifications. Returns no notification content or identifiers.';
commit;
