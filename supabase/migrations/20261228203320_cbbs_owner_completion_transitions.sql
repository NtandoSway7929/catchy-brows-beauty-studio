-- CBBS Phase 2f: controlled completion for bookings whose scheduled end has passed.
begin;

create or replace function public.cbbs_owner_complete_booking(p_booking_type text, p_booking_id uuid)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_end timestamptz;
  v_status text;
  v_action text;
  v_table text;
  v_fk text;
begin
  if not app_private.is_owner() then
    raise exception using errcode = '42501', message = 'Owner access required';
  end if;

  case p_booking_type
    when 'appointment' then
      select status::text, requested_end_at into v_status, v_end
      from public.appointments where id=p_booking_id for update;
      v_action := 'appointment.completed'; v_table := 'appointments'; v_fk := 'appointment_id';
    when 'training' then
      select te.status::text, ts.ends_at into v_status, v_end
      from public.training_enrolments te
      join public.training_sessions ts on ts.id=te.session_id
      where te.id=p_booking_id for update of te, ts;
      v_action := 'training_enrolment.completed'; v_table := 'training_enrolments'; v_fk := 'training_enrolment_id';
    when 'event' then
      select status::text, ends_at into v_status, v_end
      from public.event_bookings where id=p_booking_id for update;
      v_action := 'event_booking.completed'; v_table := 'event_bookings'; v_fk := 'event_booking_id';
    else
      raise exception using errcode='22023', message='Booking type must be appointment, training or event';
  end case;

  if v_status is null then
    raise exception using errcode='P0002', message='Booking not found';
  end if;
  if v_status='completed' then return p_booking_id; end if;
  if v_status<>'confirmed' then
    raise exception using errcode='23514', message='Only confirmed bookings can be completed';
  end if;
  if v_end is null or v_end>clock_timestamp() then
    raise exception using errcode='23514', message='Booking cannot be completed before its scheduled end time';
  end if;

  if p_booking_type='appointment' then
    update public.appointments set status='completed', completed_at=clock_timestamp() where id=p_booking_id;
  elsif p_booking_type='training' then
    update public.training_enrolments set status='completed' where id=p_booking_id;
  else
    update public.event_bookings set status='completed' where id=p_booking_id;
  end if;

  update public.calendar_allocations
  set status='released', released_at=clock_timestamp(), release_reason='completed'
  where status='reserved'
    and case p_booking_type
      when 'appointment' then appointment_id=p_booking_id
      when 'training' then training_enrolment_id=p_booking_id
      when 'event' then event_booking_id=p_booking_id
    end;
  if not found then
    raise exception using errcode='23514', message='Booking has no reserved calendar allocation; owner review required';
  end if;

  insert into public.audit_events(actor_user_id,action,entity_type,entity_id)
  values(auth.uid(),v_action,p_booking_type,p_booking_id);
  return p_booking_id;
end;
$$;

revoke all on function public.cbbs_owner_complete_booking(text,uuid) from public, anon;
grant execute on function public.cbbs_owner_complete_booking(text,uuid) to authenticated;

commit;
