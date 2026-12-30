-- Owner-only training workspace projection for programme/session management and enrolment review.
-- Existing owner RPCs remain the only write path for training programmes, sessions and enrolments.
begin;

create or replace function public.cbbs_owner_training_workspace(p_from date, p_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog
as $cbbs_owner_training_workspace$
declare
  v_programmes jsonb;
  v_sessions jsonb;
  v_enrolments jsonb;
begin
  if not app_private.is_owner() then
    raise exception using errcode = '42501', message = 'Owner access required';
  end if;

  if p_from is null or p_to is null or p_to <= p_from or p_to > p_from + 366 then
    raise exception using errcode = '22023',
      message = 'Training workspace date range must be positive and no longer than 366 days';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'programme_id', tp.id, 'slug', tp.slug, 'name', tp.name,
    'description', tp.description, 'requirements', tp.requirements,
    'materials_description', tp.materials_description,
    'includes_starter_kit', tp.includes_starter_kit,
    'certificate_available', tp.certificate_available,
    'fee_amount', tp.fee_amount, 'is_published', tp.is_published, 'is_active', tp.is_active
  ) order by tp.name, tp.id), '[]'::jsonb)
  into v_programmes
  from public.training_programmes tp;

  select coalesce(jsonb_agg(jsonb_build_object(
    'session_id', s.id, 'programme_id', s.programme_id,
    'programme_name', s.programme_name, 'programme_fee_amount', s.programme_fee_amount,
    'session_name', s.session_name, 'scheduled_date', s.scheduled_date,
    'starts_at', s.starts_at, 'ends_at', s.ends_at, 'capacity', s.capacity,
    'confirmed_seats', s.confirmed_seats, 'reserved_seats', s.reserved_seats,
    'pending_enrolments', s.pending_enrolments, 'missing_allocations', s.missing_allocations,
    'fee_amount', s.fee_amount,
    'effective_fee_amount', coalesce(s.fee_amount, s.programme_fee_amount),
    'status', s.status
  ) order by s.scheduled_date, s.starts_at nulls last, s.id), '[]'::jsonb)
  into v_sessions
  from (
    select ts.id, ts.programme_id, tp.name as programme_name,
      tp.fee_amount as programme_fee_amount, ts.session_name, ts.scheduled_date,
      ts.starts_at, ts.ends_at, ts.capacity, ts.fee_amount, ts.status,
      coalesce(metrics.confirmed_seats, 0)::integer as confirmed_seats,
      coalesce(metrics.reserved_seats, 0)::integer as reserved_seats,
      coalesce(metrics.pending_enrolments, 0)::integer as pending_enrolments,
      coalesce(metrics.missing_allocations, 0)::integer as missing_allocations
    from public.training_sessions ts
    join public.training_programmes tp on tp.id = ts.programme_id
    left join lateral (
      select
        coalesce(sum(te.seats_requested) filter (where te.status = 'confirmed'), 0)::integer
          as confirmed_seats,
        coalesce(sum(ca.units) filter (
          where te.status = 'confirmed' and ca.status = 'reserved'
        ), 0)::integer as reserved_seats,
        count(*) filter (where te.status in ('requested','awaiting_review'))::integer
          as pending_enrolments,
        count(*) filter (
          where te.status = 'confirmed' and ca.id is null
        )::integer as missing_allocations
      from public.training_enrolments te
      left join public.calendar_allocations ca
        on ca.training_enrolment_id = te.id and ca.status = 'reserved'
      where te.session_id = ts.id
    ) metrics on true
    where ts.scheduled_date >= p_from and ts.scheduled_date < p_to
  ) s;

  select coalesce(jsonb_agg(jsonb_build_object(
    'enrolment_id', te.id, 'session_id', ts.id,
    'programme_name', tp.name, 'session_name', ts.session_name,
    'scheduled_date', ts.scheduled_date, 'starts_at', ts.starts_at, 'ends_at', ts.ends_at,
    'customer_name', c.full_name, 'status', te.status,
    'seats_requested', te.seats_requested, 'customer_message', te.customer_message,
    'owner_response', te.owner_response, 'created_at', te.created_at,
    'confirmed_at', te.confirmed_at,
    'has_active_allocation', exists (
      select 1 from public.calendar_allocations ca
      where ca.training_enrolment_id = te.id and ca.status = 'reserved'
    )
  ) order by ts.scheduled_date, te.created_at, te.id), '[]'::jsonb)
  into v_enrolments
  from public.training_enrolments te
  join public.training_sessions ts on ts.id = te.session_id
  join public.training_programmes tp on tp.id = ts.programme_id
  join public.customers c on c.id = te.customer_id
  where ts.scheduled_date >= p_from and ts.scheduled_date < p_to;

  return jsonb_build_object(
    'programmes', v_programmes,
    'sessions', v_sessions,
    'enrolments', v_enrolments,
    'range', jsonb_build_object('from', p_from, 'to_exclusive', p_to)
  );
end;
$cbbs_owner_training_workspace$;

revoke all on function public.cbbs_owner_training_workspace(date,date) from public, anon;
grant execute on function public.cbbs_owner_training_workspace(date,date) to authenticated;

comment on function public.cbbs_owner_training_workspace(date,date) is
  'Owner-only training workspace projection. Returns training programme details, session capacity counters and enrolment workflow details within a bounded date range. Omits customer email/phone and all payment transaction/obligation fields.';

commit;
