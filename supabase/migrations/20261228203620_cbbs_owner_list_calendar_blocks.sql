-- Owner-only bounded read operation for the calendar-block manager.
-- Calendar-block writes remain routed through the existing audited owner RPCs.
begin;

create or replace function public.cbbs_owner_list_calendar_blocks(
  p_from timestamptz,
  p_to timestamptz,
  p_limit integer default 50,
  p_offset integer default 0
)
returns table (
  block_id uuid,
  title text,
  reason text,
  starts_at timestamptz,
  ends_at timestamptz,
  is_active boolean
)
language plpgsql
stable
security definer
set search_path = pg_catalog
as $cbbs_owner_list_calendar_blocks$
begin
  if not app_private.is_owner() then
    raise exception using errcode = '42501', message = 'Owner access required';
  end if;

  if p_from is null or p_to is null or p_to <= p_from
     or p_to > p_from + interval '366 days' then
    raise exception using errcode = '22023',
      message = 'Calendar-block date range must be positive and no longer than 366 days';
  end if;

  if p_limit is null or p_limit < 1 or p_limit > 100
     or p_offset is null or p_offset < 0 or p_offset > 10000 then
    raise exception using errcode = '22023',
      message = 'Calendar-block page size or offset is outside the allowed range';
  end if;

  return query
  select b.id, b.title, b.reason, b.starts_at, b.ends_at, b.is_active
  from public.calendar_blocks b
  where b.starts_at < p_to
    and b.ends_at > p_from
  order by b.starts_at, b.id
  limit p_limit
  offset p_offset;
end;
$cbbs_owner_list_calendar_blocks$;

revoke all on function public.cbbs_owner_list_calendar_blocks(timestamp with time zone,timestamp with time zone,integer,integer)
  from public, anon;
grant execute on function public.cbbs_owner_list_calendar_blocks(timestamp with time zone,timestamp with time zone,integer,integer)
  to authenticated;

comment on function public.cbbs_owner_list_calendar_blocks(timestamp with time zone,timestamp with time zone,integer,integer) is
  'Owner-only paginated calendar-block manager read. Includes active and inactive blocks intersecting a caller-bounded time range, and exposes internal reason text only to the verified owner.';

commit;
