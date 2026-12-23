-- CBBS Phase 2i: serialize calendar confirmations across every Johannesburg date touched.
-- Forward-only. The helper locks dates in ascending order using one shared key space.
begin;

create or replace function app_private.lock_calendar_interval(
  p_starts_at timestamptz,
  p_ends_at timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_first_date date;
  v_last_date date;
  v_date date;
begin
  if p_starts_at is null or p_ends_at is null or p_ends_at <= p_starts_at then
    raise exception using errcode = '22023', message = 'A valid non-empty calendar interval is required';
  end if;

  v_first_date := (p_starts_at at time zone 'Africa/Johannesburg')::date;
  -- Subtract one microsecond because intervals are half-open [start,end).
  -- An interval ending exactly at local midnight does not occupy the next date.
  v_last_date := ((p_ends_at - interval '1 microsecond') at time zone 'Africa/Johannesburg')::date;

  for v_date in
    select d::date
    from generate_series(v_first_date::timestamp, v_last_date::timestamp, interval '1 day') as d
    order by d
  loop
    perform pg_advisory_xact_lock(hashtext('cbbs-calendar:' || v_date::text));
  end loop;
end;
$$;
revoke all on function app_private.lock_calendar_interval(timestamptz,timestamptz) from public, anon;
grant execute on function app_private.lock_calendar_interval(timestamptz,timestamptz) to authenticated;

create or replace function public.cbbs_owner_confirm_appointment(p_appointment_id uuid)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_appointment public.appointments%rowtype;
  v_item_count integer;
  v_inactive_count integer;
begin
  if not app_private.is_owner() then
    raise exception using errcode = '42501', message = 'Owner access required';
  end if;

  select * into v_appointment
  from public.appointments
  where id = p_appointment_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'Appointment not found';
  end if;

  if v_appointment.status = 'confirmed' then
    if exists (select 1 from public.calendar_allocations
      where appointment_id = p_appointment_id and status = 'reserved') then
      return p_appointment_id;
    end if;
    raise exception using errcode = '23514', message = 'Confirmed appointment has no active calendar allocation; owner review required';
  end if;

  if v_appointment.status not in ('requested','awaiting_review') then
    raise exception using errcode = '23514', message = 'Only requested appointments can be confirmed';
  end if;

  if v_appointment.requested_end_at is null then
    raise exception using errcode = '23514', message = 'Appointment end time is required before confirmation';
  end if;

  if v_appointment.requested_start_at <= clock_timestamp() then
    raise exception using errcode = '23514', message = 'Appointment start time must be in the future';
  end if;

  select count(*) into v_item_count
  from public.appointment_items
  where appointment_id = p_appointment_id;

  if v_item_count = 0 then
    raise exception using errcode = '23514', message = 'At least one service item is required';
  end if;

  select count(*) into v_inactive_count
  from public.appointment_items ai
  join public.services s on s.id = ai.service_id
  where ai.appointment_id = p_appointment_id
    and not s.is_active;

  if v_inactive_count > 0 then
    raise exception using errcode = '23514', message = 'Appointment contains an inactive service';
  end if;

  perform app_private.lock_calendar_interval(
    v_appointment.requested_start_at,
    v_appointment.requested_end_at
  );

  if exists (
    select 1 from public.calendar_blocks b
    where b.is_active
      and tstzrange(b.starts_at, b.ends_at, '[)') &&
          tstzrange(v_appointment.requested_start_at, v_appointment.requested_end_at, '[)')
  ) then
    raise exception using errcode = '23P01', message = 'Requested time overlaps an owner calendar block';
  end if;

  if exists (
    select 1 from public.calendar_allocations ca
    where ca.status = 'reserved'
      and tstzrange(ca.starts_at, ca.ends_at, '[)') &&
          tstzrange(v_appointment.requested_start_at, v_appointment.requested_end_at, '[)')
  ) then
    raise exception using errcode = '23P01', message = 'Requested time is no longer available';
  end if;

  insert into public.calendar_allocations
    (appointment_id, starts_at, ends_at, units)
  values
    (p_appointment_id, v_appointment.requested_start_at, v_appointment.requested_end_at, 1);

  update public.appointments
  set status = 'confirmed',
      reviewed_by = auth.uid(),
      reviewed_at = clock_timestamp(),
      confirmed_at = clock_timestamp()
  where id = p_appointment_id;

  return p_appointment_id;
end;
$$;

create or replace function public.cbbs_owner_confirm_training_enrolment(p_enrolment_id uuid)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_enrolment public.training_enrolments%rowtype;
  v_session public.training_sessions%rowtype;
  v_programme public.training_programmes%rowtype;
  v_reserved_seats integer;
  v_fee numeric(12,2);
  v_deadline timestamptz;
begin
  if not app_private.is_owner() then
    raise exception using errcode = '42501', message = 'Owner access required';
  end if;

  select * into v_enrolment
  from public.training_enrolments
  where id = p_enrolment_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'Training enrolment not found';
  end if;

  if v_enrolment.status = 'confirmed' then
    if exists (select 1 from public.calendar_allocations
      where training_enrolment_id = p_enrolment_id and status = 'reserved') then
      return p_enrolment_id;
    end if;
    raise exception using errcode = '23514', message = 'Confirmed enrolment has no active seat allocation; owner review required';
  end if;

  if v_enrolment.status not in ('requested','awaiting_review') then
    raise exception using errcode = '23514', message = 'Only requested enrolments can be confirmed';
  end if;

  select * into v_session
  from public.training_sessions
  where id = v_enrolment.session_id
  for update;

  if not found or v_session.status <> 'scheduled' then
    raise exception using errcode = '23514', message = 'Training session is not scheduled';
  end if;

  if v_session.starts_at is null or v_session.ends_at is null then
    raise exception using errcode = '23514', message = 'Training session start and end times must be configured';
  end if;

  if v_session.scheduled_date <= (clock_timestamp() at time zone 'Africa/Johannesburg')::date
     or v_session.starts_at <= clock_timestamp()
     or (v_session.starts_at at time zone 'Africa/Johannesburg')::date <> v_session.scheduled_date then
    raise exception using errcode = '23514', message = 'Training session date and start time must be a matching future Johannesburg date/time';
  end if;

  perform app_private.lock_calendar_interval(v_session.starts_at, v_session.ends_at);

  select coalesce(sum(ca.units), 0)::integer into v_reserved_seats
  from public.calendar_allocations ca
  join public.training_enrolments te on te.id = ca.training_enrolment_id
  where te.session_id = v_session.id
    and te.status = 'confirmed'
    and ca.status = 'reserved';

  if v_reserved_seats + v_enrolment.seats_requested > v_session.capacity then
    raise exception using errcode = '23514', message = 'Training session does not have enough remaining seats';
  end if;

  if exists (
    select 1 from public.calendar_blocks b
    where b.is_active
      and tstzrange(b.starts_at, b.ends_at, '[)') &&
          tstzrange(v_session.starts_at, v_session.ends_at, '[)')
  ) then
    raise exception using errcode = '23P01', message = 'Training session overlaps an owner calendar block';
  end if;

  if exists (
    select 1 from public.calendar_allocations ca
    left join public.training_enrolments other_te
      on other_te.id = ca.training_enrolment_id
    where ca.status = 'reserved'
      and (ca.training_enrolment_id is null or other_te.session_id <> v_session.id)
      and tstzrange(ca.starts_at, ca.ends_at, '[)') &&
          tstzrange(v_session.starts_at, v_session.ends_at, '[)')
  ) then
    raise exception using errcode = '23P01', message = 'Training session overlaps another calendar reservation';
  end if;

  select * into v_programme
  from public.training_programmes
  where id = v_session.programme_id;

  v_fee := coalesce(v_session.fee_amount, v_programme.fee_amount);
  if v_fee is null then
    raise exception using errcode = '23514', message = 'Training fee must be set on the session or programme before confirmation';
  end if;

  v_deadline := app_private.cbbs_final_payment_deadline(v_session.scheduled_date);
  if v_deadline <= clock_timestamp() then
    raise exception using errcode = '23514', message = 'The seven-day final payment deadline has already passed';
  end if;

  insert into public.calendar_allocations
    (training_enrolment_id, starts_at, ends_at, units)
  values
    (p_enrolment_id, v_session.starts_at, v_session.ends_at, v_enrolment.seats_requested);

  update public.training_enrolments
  set status = 'confirmed',
      reviewed_by = auth.uid(),
      reviewed_at = clock_timestamp(),
      confirmed_at = clock_timestamp(),
      payment_deadline_at = v_deadline
  where id = p_enrolment_id;

  insert into public.payment_obligations
    (training_enrolment_id, obligation_type, description, required_amount, due_at, created_by)
  values
    (p_enrolment_id, 'training', 'Training enrolment fee',
     v_fee * v_enrolment.seats_requested, v_deadline, auth.uid());

  return p_enrolment_id;
end;
$$;

revoke all on function public.cbbs_owner_confirm_appointment(uuid) from public, anon;
revoke all on function public.cbbs_owner_confirm_training_enrolment(uuid) from public, anon;
grant execute on function public.cbbs_owner_confirm_appointment(uuid) to authenticated;
grant execute on function public.cbbs_owner_confirm_training_enrolment(uuid) to authenticated;

commit;
