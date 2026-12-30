-- Customer-requested appointment rescheduling with owner approval.
-- The confirmed appointment remains reserved until an owner approves the proposed slot.
begin;

create table public.appointment_reschedule_requests (
  id uuid primary key default gen_random_uuid(),
  appointment_id uuid not null references public.appointments(id) on delete restrict,
  customer_id uuid not null references public.customers(id) on delete restrict,
  proposed_start_at timestamptz not null,
  proposed_end_at timestamptz not null,
  customer_message text,
  status text not null default 'pending'
    check (status in ('pending','approved','declined')),
  owner_response text,
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint appointment_reschedule_time_order check (proposed_end_at > proposed_start_at),
  constraint appointment_reschedule_review_state check (
    (status = 'pending' and reviewed_at is null and reviewed_by is null)
    or (status <> 'pending' and reviewed_at is not null)
  )
);

create unique index appointment_reschedule_one_pending_idx
  on public.appointment_reschedule_requests(appointment_id)
  where status = 'pending';
create index appointment_reschedule_customer_idx
  on public.appointment_reschedule_requests(customer_id, created_at desc);
alter table public.appointment_reschedule_requests enable row level security;
create policy owner_read_appointment_reschedule_requests
  on public.appointment_reschedule_requests for select to authenticated
  using ((select app_private.is_owner()));

revoke all on public.appointment_reschedule_requests from anon, authenticated;
grant select on public.appointment_reschedule_requests to authenticated;

create or replace function public.cbbs_customer_request_appointment_reschedule(
  p_appointment_id uuid,
  p_proposed_start_at timestamptz,
  p_proposed_end_at timestamptz,
  p_customer_message text default null
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_customer_id uuid;
  v_appointment public.appointments%rowtype;
  v_request_id uuid;
begin
  if auth.uid() is null then
    raise exception using errcode = '42501', message = 'Customer sign-in required';
  end if;
  if p_proposed_start_at is null or p_proposed_end_at is null
     or p_proposed_end_at <= p_proposed_start_at
     or p_proposed_start_at < clock_timestamp() + interval '1 day' then
    raise exception using errcode = '22023', message = 'A valid proposed appointment interval at least one day ahead is required';
  end if;
  if length(coalesce(p_customer_message,'')) > 1000 then
    raise exception using errcode = '22023', message = 'Customer message must not exceed 1000 characters';
  end if;

  select c.id into v_customer_id
  from public.customers c
  where c.auth_user_id = auth.uid()
  for update;
  if v_customer_id is null then
    raise exception using errcode = '42501', message = 'Customer profile is not linked to this account';
  end if;

  select * into v_appointment
  from public.appointments
  where id = p_appointment_id and customer_id = v_customer_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Appointment not found';
  end if;
  if v_appointment.status <> 'confirmed' then
    raise exception using errcode = '23514', message = 'Only confirmed appointments can be rescheduled';
  end if;
  if v_appointment.requested_end_at is null
     or not exists (
       select 1 from public.calendar_allocations ca
       where ca.appointment_id = p_appointment_id and ca.status = 'reserved'
         and ca.starts_at = v_appointment.requested_start_at
         and ca.ends_at = v_appointment.requested_end_at
     ) then
    raise exception using errcode = '23514', message = 'Appointment reservation requires owner review before rescheduling';
  end if;
  if p_proposed_start_at = v_appointment.requested_start_at
     and p_proposed_end_at = v_appointment.requested_end_at then
    raise exception using errcode = '22023', message = 'Proposed time must differ from the confirmed appointment';
  end if;

  insert into public.appointment_reschedule_requests(
    appointment_id, customer_id, proposed_start_at, proposed_end_at, customer_message
  ) values (
    p_appointment_id, v_customer_id, p_proposed_start_at, p_proposed_end_at,
    nullif(btrim(p_customer_message),'')
  ) returning id into v_request_id;

  insert into public.audit_events(actor_user_id, action, entity_type, entity_id, details)
  values (auth.uid(), 'appointment.reschedule_requested', 'appointment_reschedule_request',
          v_request_id, jsonb_build_object('appointment_id',p_appointment_id,
          'proposed_start_at',p_proposed_start_at,'proposed_end_at',p_proposed_end_at));

  return v_request_id;
end;
$$;

create or replace function public.cbbs_owner_review_appointment_reschedule(
  p_request_id uuid,
  p_decision text,
  p_owner_response text default null
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_request public.appointment_reschedule_requests%rowtype;
  v_appointment public.appointments%rowtype;
  v_allocation public.calendar_allocations%rowtype;
  v_lock_start timestamptz;
  v_lock_end timestamptz;
begin
  if not app_private.is_owner() then
    raise exception using errcode = '42501', message = 'Owner access required';
  end if;
  if p_decision is null or p_decision not in ('approved','declined') then
    raise exception using errcode = '22023', message = 'Decision must be approved or declined';
  end if;
  if length(coalesce(p_owner_response,'')) > 1000 then
    raise exception using errcode = '22023', message = 'Owner response must not exceed 1000 characters';
  end if;

  select * into v_request
  from public.appointment_reschedule_requests
  where id = p_request_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Reschedule request not found';
  end if;
  if v_request.status <> 'pending' then
    raise exception using errcode = '23514', message = 'Reschedule request has already been reviewed';
  end if;

  select * into v_appointment
  from public.appointments
  where id = v_request.appointment_id
  for update;
  if not found or v_appointment.status <> 'confirmed' then
    raise exception using errcode = '23514', message = 'Original appointment is no longer confirmed';
  end if;

  if p_decision = 'approved' then
    if v_request.proposed_start_at <= clock_timestamp() then
      raise exception using errcode = '22023', message = 'Proposed appointment time has passed; decline the request and ask the customer to submit a new time';
    end if;
    select * into v_allocation
    from public.calendar_allocations
    where appointment_id = v_appointment.id and status = 'reserved'
    for update;
    if not found
       or v_allocation.starts_at <> v_appointment.requested_start_at
       or v_allocation.ends_at <> v_appointment.requested_end_at then
      raise exception using errcode = '23514', message = 'Original calendar reservation is inconsistent; owner review required';
    end if;

    v_lock_start := least(v_allocation.starts_at, v_request.proposed_start_at);
    v_lock_end := greatest(v_allocation.ends_at, v_request.proposed_end_at);
    perform app_private.lock_calendar_interval(v_lock_start, v_lock_end);

    if exists (
      select 1 from public.calendar_blocks b
      where b.is_active
        and tstzrange(b.starts_at,b.ends_at,'[)') &&
            tstzrange(v_request.proposed_start_at,v_request.proposed_end_at,'[)')
    ) then
      raise exception using errcode = '23P01', message = 'Proposed time overlaps an owner calendar block';
    end if;
    if exists (
      select 1 from public.calendar_allocations ca
      where ca.status = 'reserved' and ca.id <> v_allocation.id
        and tstzrange(ca.starts_at,ca.ends_at,'[)') &&
            tstzrange(v_request.proposed_start_at,v_request.proposed_end_at,'[)')
    ) then
      raise exception using errcode = '23P01', message = 'Proposed time is no longer available';
    end if;

    update public.calendar_allocations
    set starts_at = v_request.proposed_start_at,
        ends_at = v_request.proposed_end_at
    where id = v_allocation.id;

    update public.appointments
    set requested_start_at = v_request.proposed_start_at,
        requested_end_at = v_request.proposed_end_at,
        reviewed_by = auth.uid(),
        reviewed_at = clock_timestamp()
    where id = v_appointment.id;
  end if;

  update public.appointment_reschedule_requests
  set status = p_decision,
      owner_response = nullif(btrim(p_owner_response),''),
      reviewed_by = auth.uid(),
      reviewed_at = clock_timestamp()
  where id = p_request_id;

  insert into public.audit_events(actor_user_id, action, entity_type, entity_id, details)
  values (auth.uid(),
          case when p_decision = 'approved' then 'appointment.reschedule_approved'
               else 'appointment.reschedule_declined' end,
          'appointment_reschedule_request', p_request_id,
          jsonb_build_object('appointment_id',v_appointment.id,
            'previous_start_at',v_appointment.requested_start_at,
            'previous_end_at',v_appointment.requested_end_at,
            'proposed_start_at',v_request.proposed_start_at,
            'proposed_end_at',v_request.proposed_end_at));

  return p_request_id;
end;
$$;

revoke all on function public.cbbs_customer_request_appointment_reschedule(uuid,timestamp with time zone,timestamp with time zone,text) from public, anon;
revoke all on function public.cbbs_owner_review_appointment_reschedule(uuid,text,text) from public, anon;
grant execute on function public.cbbs_customer_request_appointment_reschedule(uuid,timestamp with time zone,timestamp with time zone,text) to authenticated;
grant execute on function public.cbbs_owner_review_appointment_reschedule(uuid,text,text) to authenticated;

commit;
