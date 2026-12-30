-- Read-only owner agenda for confirmed future appointments.
-- Missing active calendar allocations remain visible and are explicitly flagged.
begin;

create or replace function public.cbbs_owner_upcoming_confirmed_appointments(
  p_limit integer default 50,
  p_offset integer default 0
)
returns table (
  appointment_id uuid,
  scheduled_start_at timestamptz,
  scheduled_end_at timestamptz,
  customer_name text,
  service_summary text,
  location_type text,
  house_call_address text,
  calendar_allocation_status text
)
language plpgsql
stable
security definer
set search_path = pg_catalog
as $cbbs_owner_upcoming_confirmed_appointments$
begin
  if not app_private.is_owner() then
    raise exception using errcode = '42501', message = 'Owner access required';
  end if;

  if p_limit is null or p_limit < 1 or p_limit > 100
     or p_offset is null or p_offset < 0 or p_offset > 10000 then
    raise exception using errcode = '22023',
      message = 'Appointment agenda page size or offset is outside the allowed range';
  end if;

  return query
  select
    a.id,
    coalesce(ca.starts_at, a.requested_start_at),
    coalesce(ca.ends_at, a.requested_end_at),
    c.full_name,
    service_info.service_summary,
    a.location_type,
    case when a.location_type = 'house_call' then a.address else null end,
    case when ca.id is null then 'missing' else 'reserved' end
  from public.appointments a
  join public.customers c on c.id = a.customer_id
  left join public.calendar_allocations ca
    on ca.appointment_id = a.id
   and ca.status = 'reserved'
  left join lateral (
    select string_agg(
      case
        when ai.quantity > 1 then ai.quantity::text || ' × ' || ai.service_name_snapshot
        else ai.service_name_snapshot
      end,
      ', ' order by ai.created_at, ai.id
    ) as service_summary
    from public.appointment_items ai
    where ai.appointment_id = a.id
  ) service_info on true
  where a.status = 'confirmed'
    and coalesce(ca.starts_at, a.requested_start_at) >= now()
  order by coalesce(ca.starts_at, a.requested_start_at), a.id
  limit p_limit
  offset p_offset;
end;
$cbbs_owner_upcoming_confirmed_appointments$;

revoke all on function public.cbbs_owner_upcoming_confirmed_appointments(integer, integer)
  from public, anon;
grant execute on function public.cbbs_owner_upcoming_confirmed_appointments(integer, integer)
  to authenticated;

comment on function public.cbbs_owner_upcoming_confirmed_appointments(integer, integer) is
  'Owner-only paginated read of confirmed future appointments. Returns customer name, service snapshot summary and required house-call address only; omits customer contact details, messages, payment data and all write actions. Confirmed appointments missing an active calendar allocation remain visible and are flagged.';

commit;
