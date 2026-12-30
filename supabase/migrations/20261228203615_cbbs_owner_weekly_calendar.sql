-- Owner-only weekly calendar projection.
-- Shows confirmed appointments, other confirmed reservations and active studio blocks.
-- Empty intervals are not treated as proof of customer-facing availability.
begin;

create or replace function public.cbbs_owner_week_calendar(p_week_start date)
returns table (
  calendar_item_id uuid,
  item_type text,
  starts_at timestamptz,
  ends_at timestamptz,
  title text,
  detail text,
  calendar_allocation_status text
)
language plpgsql
stable
security definer
set search_path = pg_catalog
as $cbbs_owner_week_calendar$
declare
  v_week_start timestamptz;
  v_week_end timestamptz;
begin
  if not app_private.is_owner() then
    raise exception using errcode = '42501', message = 'Owner access required';
  end if;

  if p_week_start is null or extract(isodow from p_week_start) <> 1 then
    raise exception using errcode = '22023',
      message = 'The calendar week must start on a Monday';
  end if;

  -- Interpret date boundaries in the studio's Johannesburg timezone rather
  -- than the API caller's or database session's timezone.
  v_week_start := p_week_start::timestamp without time zone at time zone 'Africa/Johannesburg';
  v_week_end := (p_week_start + 7)::timestamp without time zone at time zone 'Africa/Johannesburg';

  return query
  with calendar_items as (
    -- Confirmed appointments with an active reservation.
    select
      a.id as calendar_item_id,
      'appointment'::text as item_type,
      ca.starts_at,
      ca.ends_at,
      c.full_name::text as title,
      concat_ws(
        ' · ',
        service_info.service_summary,
        case when a.location_type = 'house_call' then 'House call' else 'At the studio' end
      )::text as detail,
      'reserved'::text as calendar_allocation_status
    from public.calendar_allocations ca
    join public.appointments a
      on a.id = ca.appointment_id
     and a.status = 'confirmed'
    join public.customers c on c.id = a.customer_id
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
    where ca.status = 'reserved'
      and ca.starts_at < v_week_end
      and ca.ends_at > v_week_start

    union all

    -- A confirmed training session can have one allocation per enrolment.
    -- Collapse those seat allocations into one calendar entry per session.
    select
      ts.id as calendar_item_id,
      'training'::text as item_type,
      min(ca.starts_at) as starts_at,
      max(ca.ends_at) as ends_at,
      coalesce(nullif(ts.session_name, ''), 'Training session')::text as title,
      'Confirmed training reservation'::text as detail,
      'reserved'::text as calendar_allocation_status
    from public.training_sessions ts
    join public.training_enrolments te
      on te.session_id = ts.id
     and te.status = 'confirmed'
    join public.calendar_allocations ca
      on ca.training_enrolment_id = te.id
     and ca.status = 'reserved'
    where ts.status = 'scheduled'
      and ca.starts_at < v_week_end
      and ca.ends_at > v_week_start
    group by ts.id, ts.session_name

    union all

    -- Event reservations consume the studio calendar even though their
    -- customer-specific quote and payment information is not needed here.
    select
      eb.id as calendar_item_id,
      'event'::text as item_type,
      ca.starts_at,
      ca.ends_at,
      'Event booking'::text as title,
      'Confirmed event reservation'::text as detail,
      'reserved'::text as calendar_allocation_status
    from public.calendar_allocations ca
    join public.event_bookings eb
      on eb.id = ca.event_booking_id
     and eb.status = 'confirmed'
    where ca.status = 'reserved'
      and ca.starts_at < v_week_end
      and ca.ends_at > v_week_start

    union all

    -- Preserve visibility of confirmed appointments that have lost their
    -- active allocation so the owner can identify and reconcile them.
    select
      a.id as calendar_item_id,
      'appointment'::text as item_type,
      a.requested_start_at as starts_at,
      a.requested_end_at as ends_at,
      c.full_name::text as title,
      concat_ws(
        ' · ',
        service_info.service_summary,
        case when a.location_type = 'house_call' then 'House call' else 'At the studio' end
      )::text as detail,
      'missing'::text as calendar_allocation_status
    from public.appointments a
    join public.customers c on c.id = a.customer_id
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
      and a.requested_start_at < v_week_end
      and coalesce(a.requested_end_at, a.requested_start_at + interval '1 microsecond') > v_week_start
      and not exists (
        select 1
        from public.calendar_allocations ca
        where ca.appointment_id = a.id
          and ca.status = 'reserved'
      )

    union all

    -- Active owner-created blocks are explicit unavailable periods.
    select
      b.id as calendar_item_id,
      'blocked'::text as item_type,
      b.starts_at,
      b.ends_at,
      b.title::text as title,
      'Studio unavailable'::text as detail,
      'not_applicable'::text as calendar_allocation_status
    from public.calendar_blocks b
    where b.is_active
      and b.starts_at < v_week_end
      and b.ends_at > v_week_start
  )
  select
    i.calendar_item_id,
    i.item_type,
    i.starts_at,
    i.ends_at,
    i.title,
    i.detail,
    i.calendar_allocation_status
  from calendar_items i
  order by i.starts_at, i.item_type, i.calendar_item_id;
end;
$cbbs_owner_week_calendar$;

revoke all on function public.cbbs_owner_week_calendar(date) from public, anon;
grant execute on function public.cbbs_owner_week_calendar(date) to authenticated;

comment on function public.cbbs_owner_week_calendar(date) is
  'Owner-only read of a Johannesburg Monday-to-Monday calendar window. Includes confirmed appointments, confirmed training/event reservations and active studio blocks. Preserves confirmed appointments missing active allocations as warnings and omits customer contact, address, message, reason and payment data.';

commit;
