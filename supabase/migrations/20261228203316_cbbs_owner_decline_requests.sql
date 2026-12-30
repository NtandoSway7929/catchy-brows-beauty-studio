-- CBBS Phase 2e: owner-only decline operations for unconfirmed requests.
-- Confirmed booking cancellation is deliberately excluded pending approved cancellation/refund rules.

begin;

create or replace function public.cbbs_owner_decline_appointment(
  p_appointment_id uuid,
  p_owner_response text default null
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

  select * into v_appointment
  from public.appointments
  where id = p_appointment_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'Appointment not found';
  end if;

  if v_appointment.status = 'declined' then
    return p_appointment_id;
  end if;

  if v_appointment.status not in ('requested','awaiting_review') then
    raise exception using errcode = '23514', message = 'Only unconfirmed appointment requests can be declined';
  end if;

  if length(coalesce(p_owner_response, '')) > 2000 then
    raise exception using errcode = '22001', message = 'Owner response must be 2,000 characters or fewer';
  end if;

  update public.appointments
  set status = 'declined',
      owner_response = nullif(btrim(p_owner_response), ''),
      reviewed_by = auth.uid(),
      reviewed_at = clock_timestamp()
  where id = p_appointment_id;

  insert into public.audit_events(actor_user_id, action, entity_type, entity_id, details)
  values (auth.uid(), 'appointment.declined', 'appointment', p_appointment_id,
          jsonb_build_object('previous_status', v_appointment.status));

  return p_appointment_id;
end;
$$;

create or replace function public.cbbs_owner_decline_training_enrolment(
  p_enrolment_id uuid,
  p_owner_response text default null
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_enrolment public.training_enrolments%rowtype;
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

  if v_enrolment.status = 'declined' then
    return p_enrolment_id;
  end if;

  if v_enrolment.status not in ('requested','awaiting_review') then
    raise exception using errcode = '23514', message = 'Only unconfirmed training requests can be declined';
  end if;

  if length(coalesce(p_owner_response, '')) > 2000 then
    raise exception using errcode = '22001', message = 'Owner response must be 2,000 characters or fewer';
  end if;

  update public.training_enrolments
  set status = 'declined',
      owner_response = nullif(btrim(p_owner_response), ''),
      reviewed_by = auth.uid(),
      reviewed_at = clock_timestamp()
  where id = p_enrolment_id;

  insert into public.audit_events(actor_user_id, action, entity_type, entity_id, details)
  values (auth.uid(), 'training_enrolment.declined', 'training_enrolment', p_enrolment_id,
          jsonb_build_object('previous_status', v_enrolment.status));

  return p_enrolment_id;
end;
$$;

revoke all on function public.cbbs_owner_decline_appointment(uuid, text) from public, anon;
revoke all on function public.cbbs_owner_decline_training_enrolment(uuid, text) from public, anon;
grant execute on function public.cbbs_owner_decline_appointment(uuid, text) to authenticated;
grant execute on function public.cbbs_owner_decline_training_enrolment(uuid, text) to authenticated;

commit;
