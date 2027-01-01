-- Customer sign-up and booking integration tests.
-- Auth email confirmation is the sole proof used to link an account to a customer record.
begin;

do $$
declare
  v_guest_customer uuid;
  v_existing_user uuid := 'b8000000-0000-4000-8000-000000000001';
  v_new_user uuid := 'b8000000-0000-4000-8000-000000000002';
  v_duplicate_user uuid := 'b8000000-0000-4000-8000-000000000003';
  v_unverified_user uuid := 'b8000000-0000-4000-8000-000000000004';
  v_new_customer uuid;
  v_duplicate_customer_a uuid;
  v_duplicate_customer_b uuid;
  v_unverified_guest uuid;
  v_booking_id uuid;
  v_booking_customer uuid;
  v_category_id uuid;
  v_service_id uuid;
  v_start timestamptz := clock_timestamp() + interval '10 days';
  v_welcome_count integer;
begin
  insert into public.service_categories(slug,name,is_published)
  values('ci-account-autolink-category','CI Account Auto-link',true)
  returning id into v_category_id;

  insert into public.services(category_id,slug,name,is_active)
  values(v_category_id,'ci-account-autolink-service','CI Account Auto-link Service',true)
  returning id into v_service_id;

  insert into public.service_price_versions(
    service_id,price_label,minimum_amount,maximum_amount,valid_from
  ) values(
    v_service_id,'R200',200,200,
    (clock_timestamp() at time zone 'Africa/Johannesburg')::date
  );

  -- Existing guest booking: sign-up alone must not link an unverified account.
  insert into public.customers(full_name,email,phone)
  values('Existing Guest','existing.guest@example.invalid','082 100 2000')
  returning id into v_guest_customer;

  insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data)
  values(
    v_existing_user,
    'existing.guest@example.invalid',
    null,
    '{"cbbs_customer_signup":true,"full_name":"Existing Guest","phone":"082 100 2000"}'::jsonb
  );

  if exists(select 1 from public.customers where id=v_guest_customer and auth_user_id is not null) then
    raise exception 'Unverified sign-up linked to an existing customer record';
  end if;
  if exists(select 1 from public.user_roles where user_id=v_existing_user) then
    raise exception 'Unverified sign-up received a customer role before email confirmation';
  end if;

  update auth.users
  set email_confirmed_at=clock_timestamp()
  where id=v_existing_user;

  if not exists(
    select 1 from public.customers
    where id=v_guest_customer and auth_user_id=v_existing_user
  ) then
    raise exception 'Verified sign-up did not link the single matching guest customer';
  end if;
  if not exists(
    select 1 from public.user_roles
    where user_id=v_existing_user and role='customer'
  ) then
    raise exception 'Verified sign-up did not receive the customer role';
  end if;

  select count(*) into v_welcome_count
  from public.notification_outbox
  where customer_id=v_guest_customer
    and event_type='customer.account_welcome'
    and channel='email'
    and purpose='transactional';
  if v_welcome_count <> 1 then
    raise exception 'Verified sign-up did not queue exactly one transactional welcome email';
  end if;

  -- A subsequent booking with the verified email reuses the linked customer.
  set local role service_role;
  v_booking_id := public.cbbs_submit_appointment_request(
    'Existing Guest','existing.guest@example.invalid',v_start,'studio',null,
    'Booking after account verification.',
    jsonb_build_array('ci-account-autolink-service'),
    'b8000000-0000-4000-8000-000000000101'
  );
  reset role;
  select customer_id into v_booking_customer
  from public.appointments where id=v_booking_id;
  if v_booking_customer <> v_guest_customer then
    raise exception 'Booking after sign-up did not reuse the verified customer record';
  end if;

  -- A new verified account with no previous guest record gets a customer row.
  insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data)
  values(
    v_new_user,
    'new.account@example.invalid',
    null,
    '{"cbbs_customer_signup":true,"full_name":"New Account Customer","phone":"+27821234567"}'::jsonb
  );
  update auth.users
  set email_confirmed_at=clock_timestamp()
  where id=v_new_user;

  select id into v_new_customer
  from public.customers
  where auth_user_id=v_new_user;
  if v_new_customer is null then
    raise exception 'Verified new sign-up did not create a linked customer record';
  end if;
  if not exists(
    select 1 from public.customers
    where id=v_new_customer
      and full_name='New Account Customer'
      and email='new.account@example.invalid'
      and phone='+27821234567'
  ) then
    raise exception 'New customer profile metadata was not stored correctly';
  end if;

  set local role service_role;
  v_booking_id := public.cbbs_submit_appointment_request(
    'New Account Customer','new.account@example.invalid',v_start + interval '1 day','studio',null,
    null,jsonb_build_array('ci-account-autolink-service'),
    'b8000000-0000-4000-8000-000000000102'
  );
  reset role;
  select customer_id into v_booking_customer
  from public.appointments where id=v_booking_id;
  if v_booking_customer <> v_new_customer then
    raise exception 'Booking from a verified customer account created a duplicate customer record';
  end if;

  -- Ambiguous duplicate guest records are never auto-linked by email alone.
  insert into public.customers(full_name,email)
  values('Duplicate A','duplicate.guest@example.invalid')
  returning id into v_duplicate_customer_a;
  insert into public.customers(full_name,email)
  values('Duplicate B','duplicate.guest@example.invalid')
  returning id into v_duplicate_customer_b;

  insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data)
  values(
    v_duplicate_user,
    'duplicate.guest@example.invalid',
    clock_timestamp(),
    '{"cbbs_customer_signup":true,"full_name":"Duplicate Customer"}'::jsonb
  );

  if exists(
    select 1 from public.customers
    where id in (v_duplicate_customer_a,v_duplicate_customer_b)
      and auth_user_id=v_duplicate_user
  ) then
    raise exception 'Ambiguous duplicate customer records were automatically linked';
  end if;
  if exists(select 1 from public.user_roles where user_id=v_duplicate_user and role='customer') then
    raise exception 'Ambiguous duplicate customer account was granted customer data access';
  end if;

  -- A customer role without a verified email must not attach a public booking.
  insert into auth.users(id,email,email_confirmed_at,raw_user_meta_data)
  values(
    v_unverified_user,
    'unverified.guest@example.invalid',
    null,
    '{"cbbs_customer_signup":true,"full_name":"Unverified Guest"}'::jsonb
  );
  insert into public.user_roles(user_id,role)
  values(v_unverified_user,'customer');

  set local role service_role;
  v_booking_id := public.cbbs_submit_appointment_request(
    'Unverified Guest','unverified.guest@example.invalid',v_start + interval '2 days','studio',null,
    null,jsonb_build_array('ci-account-autolink-service'),
    'b8000000-0000-4000-8000-000000000103'
  );
  reset role;
  select customer_id into v_unverified_guest
  from public.appointments where id=v_booking_id;
  if v_unverified_guest is null
     or exists(select 1 from public.customers where id=v_unverified_guest and auth_user_id=v_unverified_user) then
    raise exception 'Booking was linked to an unverified account';
  end if;

  -- The welcome event uses a stable idempotency key across sign-up and later booking.
  select count(*) into v_welcome_count
  from public.notification_outbox
  where customer_id=v_new_customer
    and event_type='customer.account_welcome'
    and channel='email';
  if v_welcome_count <> 1 then
    raise exception 'Repeated customer onboarding created duplicate welcome messages';
  end if;
end;
$$;

rollback;
select 'CBBS customer sign-up and booking auto-link tests passed' as result;
