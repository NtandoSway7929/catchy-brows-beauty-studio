-- Owner-controlled appointment schedule selection before confirmation.
-- Duration is deliberately selected by the studio; no unapproved service-duration rule is inferred.
begin;

create or replace function public.cbbs_owner_set_appointment_schedule(
  p_appointment_id uuid,
  p_requested_start_at timestamptz,
  p_requested_end_at timestamptz
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_appointment public.appointments%rowtype;
begin
  if not app_private.is_owner() then
    raise exception using errcode = '42501', message = 'Owner access required';
  end if;
  if p_requested_start_at is null or p_requested_end_at is null
     or p_requested_end_at <= p_requested_start_at then
    raise exception using errcode = '22023', message = 'A valid appointment start and end time are required';
  end if;
  if p_requested_start_at < clock_timestamp() + interval '1 day' then
    raise exception using errcode = '23514', message = 'Appointment must start at least 24 hours in the future';
  end if;

  select * into v_appointment
  from public.appointments
  where id = p_appointment_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Appointment not found';
  end if;
  if v_appointment.status not in ('requested','awaiting_review') then
    raise exception using errcode = '23514', message = 'Only unconfirmed appointment requests can be rescheduled by the owner';
  end if;
  if exists (
    select 1 from public.calendar_allocations ca
    where ca.appointment_id = p_appointment_id and ca.status = 'reserved'
  ) then
    raise exception using errcode = '23514', message = 'Appointment already has an active calendar reservation; use the reschedule review workflow';
  end if;

  update public.appointments
  set requested_start_at = p_requested_start_at,
      requested_end_at = p_requested_end_at
  where id = p_appointment_id;

  insert into public.audit_events(actor_user_id, action, entity_type, entity_id, details)
  values (
    auth.uid(),
    'appointment.schedule_set',
    'appointment',
    p_appointment_id,
    jsonb_build_object(
      'previous_start_at', v_appointment.requested_start_at,
      'previous_end_at', v_appointment.requested_end_at,
      'requested_start_at', p_requested_start_at,
      'requested_end_at', p_requested_end_at
    )
  );

  return p_appointment_id;
end;
$$;

-- Enforce the one-day booking lead time even if an owner calls confirmation
-- directly without first using the schedule-setting operation.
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

  if v_appointment.requested_start_at < clock_timestamp() + interval '1 day' then
    raise exception using errcode = '23514', message = 'Appointment start time must be at least 24 hours in the future';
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

  -- Preserve the cross-midnight locking protocol used by calendar blocks,
  -- confirmed appointments, and approved reschedules.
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

revoke all on function public.cbbs_owner_set_appointment_schedule(uuid,timestamp with time zone,timestamp with time zone) from public, anon;
grant execute on function public.cbbs_owner_set_appointment_schedule(uuid,timestamp with time zone,timestamp with time zone) to authenticated;

commit;
