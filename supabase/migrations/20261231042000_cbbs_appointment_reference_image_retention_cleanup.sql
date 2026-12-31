-- Queue private appointment reference images for verified deletion after completion.
-- The completion transition and queueing happen in one database transaction.
begin;

alter table public.appointment_reference_images
  add column delete_attempts integer not null default 0 check (delete_attempts >= 0),
  add column deletion_claimed_at timestamptz,
  add column last_delete_attempt_at timestamptz,
  add column last_delete_error_code text
    check (last_delete_error_code is null or last_delete_error_code ~ '^[a-z0-9_]{1,64}$');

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
begin
  if not app_private.is_owner() then
    raise exception using errcode = '42501', message = 'Owner access required';
  end if;

  case p_booking_type
    when 'appointment' then
      select status::text, requested_end_at into v_status, v_end
      from public.appointments where id=p_booking_id for update;
      v_action := 'appointment.completed';
    when 'training' then
      select te.status::text, ts.ends_at into v_status, v_end
      from public.training_enrolments te
      join public.training_sessions ts on ts.id=te.session_id
      where te.id=p_booking_id for update of te, ts;
      v_action := 'training_enrolment.completed';
    when 'event' then
      select status::text, ends_at into v_status, v_end
      from public.event_bookings where id=p_booking_id for update;
      v_action := 'event_booking.completed';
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
    update public.appointment_reference_images
    set status='deletion_pending', deletion_claimed_at=null,
        last_delete_error_code=null, updated_at=clock_timestamp()
    where appointment_id=p_booking_id and status in ('pending','ready','deletion_pending');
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

create or replace function public.cbbs_claim_appointment_reference_image_deletions(p_limit integer default 20)
returns table(appointment_id uuid, bucket_id text, object_path text)
language plpgsql
security definer
set search_path = pg_catalog
as $$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode='42501', message='Service role required';
  end if;

  return query
  with candidates as (
    select ari.appointment_id
    from public.appointment_reference_images ari
    where ari.status='deletion_pending'
      and (ari.deletion_claimed_at is null or ari.deletion_claimed_at < clock_timestamp() - interval '15 minutes')
    order by ari.created_at
    for update skip locked
    limit greatest(1, least(coalesce(p_limit,20),50))
  ), claimed as (
    update public.appointment_reference_images ari
    set deletion_claimed_at=clock_timestamp(),
        last_delete_attempt_at=clock_timestamp(),
        delete_attempts=ari.delete_attempts+1,
        updated_at=clock_timestamp()
    from candidates c
    where ari.appointment_id=c.appointment_id
    returning ari.appointment_id, ari.bucket_id, ari.object_path
  )
  select claimed.appointment_id, claimed.bucket_id, claimed.object_path from claimed;
end;
$$;

create or replace function public.cbbs_fail_appointment_reference_image_deletion(
  p_appointment_id uuid, p_error_code text
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog
as $$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode='42501', message='Service role required';
  end if;
  if p_error_code is null or p_error_code !~ '^[a-z0-9_]{1,64}$' then
    raise exception using errcode='22023', message='Invalid error code';
  end if;
  update public.appointment_reference_images
  set deletion_claimed_at=null, last_delete_error_code=p_error_code, updated_at=clock_timestamp()
  where appointment_id=p_appointment_id and status='deletion_pending';
  return found;
end;
$$;

create or replace function public.cbbs_finalize_appointment_reference_image_deletion(p_appointment_id uuid)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog
as $$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception using errcode='42501', message='Service role required';
  end if;

  perform 1 from public.appointment_reference_images
  where appointment_id=p_appointment_id and status='deletion_pending'
  for update;
  if not found then return false; end if;

  insert into public.audit_events(actor_user_id,action,entity_type,entity_id,details)
  values(null,'appointment.reference_image_deleted','appointment',p_appointment_id,
         '{"artifact":"reference_image","result":"storage_absence_verified"}'::jsonb);

  delete from public.appointment_reference_images
  where appointment_id=p_appointment_id and status='deletion_pending';
  return found;
end;
$$;

revoke all on function public.cbbs_claim_appointment_reference_image_deletions(integer) from public, anon, authenticated;
revoke all on function public.cbbs_fail_appointment_reference_image_deletion(uuid,text) from public, anon, authenticated;
revoke all on function public.cbbs_finalize_appointment_reference_image_deletion(uuid) from public, anon, authenticated;
grant execute on function public.cbbs_claim_appointment_reference_image_deletions(integer) to service_role;
grant execute on function public.cbbs_fail_appointment_reference_image_deletion(uuid,text) to service_role;
grant execute on function public.cbbs_finalize_appointment_reference_image_deletion(uuid) to service_role;

commit;
