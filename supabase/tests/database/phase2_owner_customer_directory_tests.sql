-- Owner-only customer directory search and appointment history tests.
begin;
do $$
declare
  v_owner_id uuid := '45000000-0000-4000-8000-000000000001';
  v_non_owner_id uuid := '45000000-0000-4000-8000-000000000002';
  v_customer_one uuid;
  v_customer_two uuid;
  v_category_id uuid;
  v_service_id uuid;
  v_appointment_one uuid;
  v_appointment_two uuid;
  v_count integer;
  v_found_customer uuid;
  v_history_count integer;
  v_history_appointment uuid;
  v_service_name text;
begin
  insert into auth.users(id,email,email_confirmed_at) values
    (v_owner_id,'directory-owner@example.invalid',clock_timestamp()),
    (v_non_owner_id,'directory-customer@example.invalid',clock_timestamp());
  insert into public.user_roles(user_id,role) values(v_owner_id,'owner');

  insert into public.customers(full_name,email,phone)
  values('Directory Alpha','alpha.directory@example.invalid','082 111 2222')
  returning id into v_customer_one;
  insert into public.customers(full_name,email,phone,status)
  values('Directory Beta','beta.directory@example.invalid','083 333 4444','inactive')
  returning id into v_customer_two;

  insert into public.service_categories(slug,name,is_published)
  values('ci-customer-directory-category','CI Customer Directory',true)
  returning id into v_category_id;
  insert into public.services(category_id,slug,name)
  values(v_category_id,'ci-customer-directory-service','Directory Test Manicure')
  returning id into v_service_id;

  insert into public.appointments(
    customer_id,status,requested_start_at,requested_end_at,location_type,customer_message
  ) values (
    v_customer_one,'completed',clock_timestamp()-interval '30 days',
    clock_timestamp()-interval '30 days' + interval '1 hour','studio','First test visit'
  ) returning id into v_appointment_one;

  insert into public.appointments(
    customer_id,status,requested_start_at,requested_end_at,location_type,address,customer_message
  ) values (
    v_customer_one,'confirmed',clock_timestamp()+interval '10 days',
    clock_timestamp()+interval '10 days 1 hour','house_call','1 Test Road, Matsulu','Second test visit'
  ) returning id into v_appointment_two;

  insert into public.appointments(
    customer_id,status,requested_start_at,requested_end_at
  ) values (
    v_customer_two,'requested',clock_timestamp()+interval '12 days',
    clock_timestamp()+interval '12 days 1 hour'
  );

  insert into public.appointment_items(
    appointment_id,service_id,service_name_snapshot,price_label_snapshot,
    minimum_amount_snapshot,maximum_amount_snapshot,quantity
  ) values (
    v_appointment_one,v_service_id,'Directory Test Manicure','R175',
    175,175,1
  );

  -- A signed-in owner can search by name, email or phone and see aggregate
  -- appointment context without receiving an Auth user ID.
  perform set_config('request.jwt.claim.sub',v_owner_id::text,true);
  set local role authenticated;

  select count(*), (array_agg(c.customer_id))[1]
    into v_count, v_found_customer
  from public.cbbs_owner_search_customers('ALPHA DIRECTORY',50) c;
  if v_count <> 1 or v_found_customer <> v_customer_one then
    raise exception 'Owner directory name search returned the wrong customer set';
  end if;

  select count(*) into v_count
  from public.cbbs_owner_search_customers('beta.directory@example.invalid',50);
  if v_count <> 1 then
    raise exception 'Owner directory email search failed';
  end if;

  select count(*) into v_count
  from public.cbbs_owner_search_customers('083 333',50);
  if v_count <> 1 then
    raise exception 'Owner directory phone search failed';
  end if;

  select count(*) into v_count
  from public.cbbs_owner_search_customers(null,1);
  if v_count <> 1 then
    raise exception 'Owner directory result limit was not applied';
  end if;

  select c.appointment_count into v_count
  from public.cbbs_owner_search_customers('alpha.directory@example.invalid',50) c;
  if v_count <> 2 then
    raise exception 'Customer directory appointment count is incorrect';
  end if;

  select count(*), (array_agg(h.appointment_id))[1],
         (array_agg(h.service_items -> 0 ->> 'service_name'))[1]
    into v_history_count, v_history_appointment, v_service_name
  from public.cbbs_owner_customer_appointment_history(v_customer_one,100) h;
  if v_history_count <> 2 then
    raise exception 'Owner history returned an incorrect appointment count';
  end if;
  if v_service_name <> 'Directory Test Manicure' then
    raise exception 'Owner history omitted the service snapshot';
  end if;
  if not exists (
    select 1
    from public.cbbs_owner_customer_appointment_history(v_customer_one,100) h
    where h.appointment_id=v_appointment_one
      and h.appointment_status='completed'
      and h.service_items -> 0 ->> 'price_label' = 'R175'
  ) then
    raise exception 'Owner history did not return service price snapshots';
  end if;
  if exists (
    select 1
    from public.cbbs_owner_customer_appointment_history(v_customer_one,100) h
    where h.appointment_id is null or h.appointment_id = (
      select a.id from public.appointments a where a.customer_id=v_customer_two limit 1
    )
  ) then
    raise exception 'Owner history returned another customer appointment';
  end if;

  -- Input limits are validated by the database, not merely the UI.
  begin
    perform * from public.cbbs_owner_search_customers(repeat('x',121),50);
    raise exception 'Overlong customer search unexpectedly succeeded';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform * from public.cbbs_owner_search_customers(null,101);
    raise exception 'Excessive customer result limit unexpectedly succeeded';
  exception when invalid_parameter_value then null;
  end;

  reset role;

  -- An ordinary authenticated account cannot query the owner directory/history.
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',v_non_owner_id::text,true);
  begin
    perform * from public.cbbs_owner_search_customers(null,50);
    raise exception 'Non-owner could search the customer directory';
  exception when insufficient_privilege then null;
  end;
  begin
    perform * from public.cbbs_owner_customer_appointment_history(v_customer_one,100);
    raise exception 'Non-owner could view customer appointment history';
  exception when insufficient_privilege then null;
  end;
  reset role;

  -- Anonymous access is denied at the function privilege boundary.
  set local role anon;
  begin
    perform * from public.cbbs_owner_search_customers(null,50);
    raise exception 'Anonymous visitor could search the customer directory';
  exception when insufficient_privilege then null;
  end;
  begin
    perform * from public.cbbs_owner_customer_appointment_history(v_customer_one,100);
    raise exception 'Anonymous visitor could view customer appointment history';
  exception when insufficient_privilege then null;
  end;
  reset role;
end;
$$;
rollback;
select 'CBBS owner customer directory tests passed' as result;
