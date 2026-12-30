-- CBBS Phase 2n: controlled owner management for training programmes and sessions.
-- Schedule changes are blocked once enrolments are confirmed; a dedicated reschedule
-- workflow must reconcile customer commitments and calendar allocations first.
begin;

create or replace function public.cbbs_owner_create_training_programme(
  p_slug text,
  p_name text,
  p_description text,
  p_requirements text,
  p_materials_description text,
  p_includes_starter_kit boolean,
  p_certificate_available boolean,
  p_fee_amount numeric,
  p_is_published boolean,
  p_is_active boolean
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_id uuid;
begin
  if not app_private.is_owner() then
    raise exception using errcode='42501', message='Owner access required';
  end if;
  if p_slug is null or p_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or length(p_slug)>100 then
    raise exception using errcode='22023', message='Programme slug must use lowercase letters, numbers and single hyphens';
  end if;
  if nullif(btrim(p_name),'') is null or length(p_name)>160 then
    raise exception using errcode='22023', message='Programme name is required and must be 160 characters or fewer';
  end if;
  if length(coalesce(p_description,''))>5000
     or length(coalesce(p_requirements,''))>5000
     or length(coalesce(p_materials_description,''))>5000 then
    raise exception using errcode='22023', message='Programme descriptions must be 5,000 characters or fewer';
  end if;
  if p_includes_starter_kit is null or p_certificate_available is null
     or p_is_published is null or p_is_active is null
     or (p_fee_amount is not null and p_fee_amount<0) then
    raise exception using errcode='22023', message='Programme flags and fee are invalid';
  end if;

  insert into public.training_programmes(
    slug,name,description,requirements,materials_description,
    includes_starter_kit,certificate_available,fee_amount,is_published,is_active
  ) values (
    p_slug,btrim(p_name),nullif(btrim(p_description),''),nullif(btrim(p_requirements),''),
    nullif(btrim(p_materials_description),''),p_includes_starter_kit,
    p_certificate_available,p_fee_amount,p_is_published,p_is_active
  ) returning id into v_id;

  insert into public.audit_events(actor_user_id,action,entity_type,entity_id,details)
  values(auth.uid(),'training_programme.created','training_programme',v_id,
    jsonb_build_object('slug',p_slug,'is_published',p_is_published,'is_active',p_is_active));
  return v_id;
end;
$$;

create or replace function public.cbbs_owner_update_training_programme(
  p_programme_id uuid,
  p_slug text,
  p_name text,
  p_description text,
  p_requirements text,
  p_materials_description text,
  p_includes_starter_kit boolean,
  p_certificate_available boolean,
  p_fee_amount numeric,
  p_is_published boolean,
  p_is_active boolean
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_old public.training_programmes%rowtype;
begin
  if not app_private.is_owner() then
    raise exception using errcode='42501', message='Owner access required';
  end if;
  if p_slug is null or p_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or length(p_slug)>100
     or nullif(btrim(p_name),'') is null or length(p_name)>160
     or length(coalesce(p_description,''))>5000
     or length(coalesce(p_requirements,''))>5000
     or length(coalesce(p_materials_description,''))>5000
     or p_includes_starter_kit is null or p_certificate_available is null
     or p_is_published is null or p_is_active is null
     or (p_fee_amount is not null and p_fee_amount<0) then
    raise exception using errcode='22023', message='Training programme details are invalid';
  end if;

  select * into v_old from public.training_programmes where id=p_programme_id for update;
  if not found then
    raise exception using errcode='P0002', message='Training programme not found';
  end if;

  update public.training_programmes set
    slug=p_slug,name=btrim(p_name),description=nullif(btrim(p_description),''),
    requirements=nullif(btrim(p_requirements),''),
    materials_description=nullif(btrim(p_materials_description),''),
    includes_starter_kit=p_includes_starter_kit,
    certificate_available=p_certificate_available,fee_amount=p_fee_amount,
    is_published=p_is_published,is_active=p_is_active
  where id=p_programme_id;

  insert into public.audit_events(actor_user_id,action,entity_type,entity_id,details)
  values(auth.uid(),'training_programme.updated','training_programme',p_programme_id,
    jsonb_build_object(
      'previous_is_published',v_old.is_published,'is_published',p_is_published,
      'previous_is_active',v_old.is_active,'is_active',p_is_active,
      'previous_fee_amount',v_old.fee_amount,'fee_amount',p_fee_amount
    ));
  return p_programme_id;
end;
$$;

create or replace function public.cbbs_owner_create_training_session(
  p_programme_id uuid,
  p_session_name text,
  p_scheduled_date date,
  p_starts_at timestamptz,
  p_ends_at timestamptz,
  p_capacity integer,
  p_fee_amount numeric,
  p_status text
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_id uuid;
begin
  if not app_private.is_owner() then
    raise exception using errcode='42501', message='Owner access required';
  end if;
  if p_scheduled_date is null or p_capacity is null or p_capacity<1
     or (p_fee_amount is not null and p_fee_amount<0)
     or p_status not in ('draft','scheduled')
     or (p_starts_at is null) <> (p_ends_at is null)
     or (p_starts_at is not null and p_ends_at<=p_starts_at)
     or (p_starts_at is not null and (p_starts_at at time zone 'Africa/Johannesburg')::date<>p_scheduled_date)
     or length(coalesce(p_session_name,''))>160 then
    raise exception using errcode='22023', message='Training session details are invalid';
  end if;
  if not exists(select 1 from public.training_programmes where id=p_programme_id and is_active) then
    raise exception using errcode='23514', message='An active training programme is required';
  end if;

  insert into public.training_sessions(
    programme_id,session_name,scheduled_date,starts_at,ends_at,capacity,fee_amount,status
  ) values (
    p_programme_id,nullif(btrim(p_session_name),''),p_scheduled_date,p_starts_at,p_ends_at,
    p_capacity,p_fee_amount,p_status
  ) returning id into v_id;

  insert into public.audit_events(actor_user_id,action,entity_type,entity_id,details)
  values(auth.uid(),'training_session.created','training_session',v_id,
    jsonb_build_object('programme_id',p_programme_id,'scheduled_date',p_scheduled_date,
      'capacity',p_capacity,'status',p_status));
  return v_id;
end;
$$;

create or replace function public.cbbs_owner_update_training_session(
  p_session_id uuid,
  p_session_name text,
  p_scheduled_date date,
  p_starts_at timestamptz,
  p_ends_at timestamptz,
  p_capacity integer,
  p_fee_amount numeric,
  p_status text
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_old public.training_sessions%rowtype;
  v_confirmed_seats integer;
  v_has_confirmed boolean;
begin
  if not app_private.is_owner() then
    raise exception using errcode='42501', message='Owner access required';
  end if;
  if p_scheduled_date is null or p_capacity is null or p_capacity<1
     or (p_fee_amount is not null and p_fee_amount<0)
     or p_status not in ('draft','scheduled','cancelled','completed')
     or (p_starts_at is null) <> (p_ends_at is null)
     or (p_starts_at is not null and p_ends_at<=p_starts_at)
     or (p_starts_at is not null and (p_starts_at at time zone 'Africa/Johannesburg')::date<>p_scheduled_date)
     or length(coalesce(p_session_name,''))>160 then
    raise exception using errcode='22023', message='Training session details are invalid';
  end if;

  select * into v_old from public.training_sessions where id=p_session_id for update;
  if not found then
    raise exception using errcode='P0002', message='Training session not found';
  end if;

  select coalesce(sum(seats_requested) filter (where status='confirmed'),0)::integer,
         coalesce(bool_or(status='confirmed'),false)
  into v_confirmed_seats,v_has_confirmed
  from public.training_enrolments where session_id=p_session_id;

  if p_capacity<v_confirmed_seats then
    raise exception using errcode='23514', message='Capacity cannot be lower than confirmed seats';
  end if;

  if v_has_confirmed and (
    p_scheduled_date is distinct from v_old.scheduled_date
    or p_starts_at is distinct from v_old.starts_at
    or p_ends_at is distinct from v_old.ends_at
  ) then
    raise exception using errcode='23514', message='Schedule changes are blocked while confirmed enrolments exist; use the reviewed rescheduling workflow';
  end if;

  if p_status='cancelled' and v_has_confirmed then
    raise exception using errcode='23514', message='A session with confirmed enrolments cannot be cancelled';
  end if;
  if p_status='completed' and (v_old.ends_at is null or v_old.ends_at>clock_timestamp()) then
    raise exception using errcode='23514', message='A session cannot be completed before its scheduled end';
  end if;
  if p_status='scheduled' and not exists(
    select 1 from public.training_programmes where id=v_old.programme_id and is_active
  ) then
    raise exception using errcode='23514', message='An active training programme is required to schedule this session';
  end if;

  update public.training_sessions set
    session_name=nullif(btrim(p_session_name),''),
    scheduled_date=p_scheduled_date,starts_at=p_starts_at,ends_at=p_ends_at,
    capacity=p_capacity,fee_amount=p_fee_amount,status=p_status
  where id=p_session_id;

  insert into public.audit_events(actor_user_id,action,entity_type,entity_id,details)
  values(auth.uid(),'training_session.updated','training_session',p_session_id,
    jsonb_build_object(
      'previous_scheduled_date',v_old.scheduled_date,'scheduled_date',p_scheduled_date,
      'previous_capacity',v_old.capacity,'capacity',p_capacity,
      'previous_status',v_old.status,'status',p_status,
      'confirmed_seats',v_confirmed_seats
    ));
  return p_session_id;
end;
$$;

revoke all on function public.cbbs_owner_create_training_programme(text,text,text,text,text,boolean,boolean,numeric,boolean,boolean) from public,anon;
revoke all on function public.cbbs_owner_update_training_programme(uuid,text,text,text,text,text,boolean,boolean,numeric,boolean,boolean) from public,anon;
revoke all on function public.cbbs_owner_create_training_session(uuid,text,date,timestamp with time zone,timestamp with time zone,integer,numeric,text) from public,anon;
revoke all on function public.cbbs_owner_update_training_session(uuid,text,date,timestamp with time zone,timestamp with time zone,integer,numeric,text) from public,anon;
grant execute on function public.cbbs_owner_create_training_programme(text,text,text,text,text,boolean,boolean,numeric,boolean,boolean) to authenticated;
grant execute on function public.cbbs_owner_update_training_programme(uuid,text,text,text,text,text,boolean,boolean,numeric,boolean,boolean) to authenticated;
grant execute on function public.cbbs_owner_create_training_session(uuid,text,date,timestamp with time zone,timestamp with time zone,integer,numeric,text) to authenticated;
grant execute on function public.cbbs_owner_update_training_session(uuid,text,date,timestamp with time zone,timestamp with time zone,integer,numeric,text) to authenticated;

commit;
