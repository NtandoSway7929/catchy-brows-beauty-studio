-- Automatically provision and link customer accounts only after Supabase verifies the email.
-- Booking requests continue to enter the owner approval queue as status='requested'.

create or replace function app_private.cbbs_queue_customer_account_welcome_on_link()
returns trigger
language plpgsql
security definer
set search_path to 'pg_catalog'
as $function$
declare
  v_email_confirmed_at timestamptz;
  v_full_name text;
begin
  if new.auth_user_id is null then
    return new;
  end if;
  if tg_op = 'UPDATE' then
    if old.auth_user_id is not distinct from new.auth_user_id then
      return new;
    end if;
  end if;

  select u.email_confirmed_at into v_email_confirmed_at
  from auth.users u
  where u.id = new.auth_user_id;

  if v_email_confirmed_at is null then
    return new;
  end if;

  select c.full_name into v_full_name
  from public.customers c
  where c.id = new.id;

  insert into public.user_roles(user_id,role)
  values(new.auth_user_id,'customer')
  on conflict (user_id) do nothing;

  perform app_private.cbbs_enqueue_customer_transactional_message(
    new.id,
    'customer.account_welcome',
    'customer:' || new.id::text || ':account-welcome',
    jsonb_build_object('customer_id',new.id,'full_name',coalesce(v_full_name,'CBBS Customer'))
  );

  return new;
end;
$function$;

revoke all on function app_private.cbbs_queue_customer_account_welcome_on_link() from public, anon, authenticated;

drop trigger if exists cbbs_customer_account_welcome_on_link on public.customers;
create trigger cbbs_customer_account_welcome_on_link
after insert or update of auth_user_id
on public.customers
for each row execute function app_private.cbbs_queue_customer_account_welcome_on_link();

create or replace function app_private.cbbs_sync_verified_customer_account_on_signup()
returns trigger
language plpgsql
security definer
set search_path to 'pg_catalog'
as $function$
declare
  v_candidate_count integer := 0;
  v_customer_id uuid;
  v_full_name text;
  v_phone text;
  v_method text;
begin
  if coalesce(new.raw_user_meta_data ->> 'cbbs_customer_signup', 'false') <> 'true'
     or new.email_confirmed_at is null
     or nullif(btrim(coalesce(new.email,'')), '') is null then
    return new;
  end if;

  -- Run once when a new customer identity is verified, not on ordinary
  -- metadata updates after sign-in. An email change is processed only after
  -- Supabase confirms the replacement address.
  if tg_op = 'UPDATE' then
    if old.email_confirmed_at is not null
       and old.email is not distinct from new.email then
      return new;
    end if;
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended('cbbs-customer-onboarding:' || lower(btrim(new.email)), 0)
  );

  select c.id into v_customer_id
  from public.customers c
  where c.auth_user_id = new.id
  for update;

  if not found then
    select count(*)::integer into v_candidate_count
    from public.customers c
    where c.auth_user_id is null
      and lower(btrim(c.email)) = lower(btrim(new.email));

    if v_candidate_count = 1 then
      select c.id,c.full_name
        into v_customer_id,v_full_name
      from public.customers c
      where c.auth_user_id is null
        and lower(btrim(c.email)) = lower(btrim(new.email))
      for update;

      update public.customers
      set auth_user_id = new.id,
          updated_at = clock_timestamp()
      where id = v_customer_id
        and auth_user_id is null;

      if not found then
        return new;
      end if;
      v_method := 'verified_email_existing_customer';
    elsif v_candidate_count = 0 and not exists (
      select 1 from public.customers c
      where lower(btrim(c.email)) = lower(btrim(new.email))
    ) then
      v_full_name := nullif(btrim(coalesce(new.raw_user_meta_data ->> 'full_name','')), '');
      if v_full_name is null then
        v_full_name := nullif(left(split_part(new.email,'@',1),160), '');
      end if;
      if coalesce(length(v_full_name),0) < 2 then
        v_full_name := 'CBBS Customer';
      end if;
      v_full_name := left(v_full_name,160);

      v_phone := nullif(btrim(coalesce(new.raw_user_meta_data ->> 'phone','')), '');
      if v_phone is not null and (
        v_phone !~ '^[+0-9(). -]{7,24}$'
        or length(regexp_replace(v_phone,'[^0-9]','','g')) not between 7 and 15
      ) then
        v_phone := null;
      end if;

      insert into public.customers(full_name,email,phone,auth_user_id)
      values(v_full_name,lower(btrim(new.email)),v_phone,new.id)
      returning id into v_customer_id;
      v_method := 'verified_email_new_customer';
    else
      -- Multiple guest records or a record linked elsewhere requires the
      -- existing owner reconciliation flow. Do not guess which person is which.
      return new;
    end if;

    insert into public.user_roles(user_id,role)
    values(new.id,'customer')
    on conflict (user_id) do nothing;

    insert into public.audit_events(actor_user_id,action,entity_type,entity_id,details)
    values (
      new.id,'customer.account_linked','customer',v_customer_id,
      jsonb_build_object('method',v_method,'source','verified_customer_signup','email_verified',true)
    );
  else
    -- Preserve pre-existing owner/customer role decisions. A signup retry must
    -- never demote or replace an account's existing role.
    insert into public.user_roles(user_id,role)
    values(new.id,'customer')
    on conflict (user_id) do nothing;
    select c.full_name into v_full_name
    from public.customers c where c.id = v_customer_id;
  end if;

  perform app_private.cbbs_enqueue_customer_transactional_message(
    v_customer_id,
    'customer.account_welcome',
    'customer:' || v_customer_id::text || ':account-welcome',
    jsonb_build_object('customer_id',v_customer_id,'full_name',coalesce(v_full_name,'CBBS Customer'))
  );

  return new;
end;
$function$;

revoke all on function app_private.cbbs_sync_verified_customer_account_on_signup() from public, anon, authenticated;

drop trigger if exists cbbs_verified_customer_account_on_signup on auth.users;
create trigger cbbs_verified_customer_account_on_signup
after insert or update of email_confirmed_at, email, raw_user_meta_data
on auth.users
for each row execute function app_private.cbbs_sync_verified_customer_account_on_signup();


CREATE OR REPLACE FUNCTION public.cbbs_submit_appointment_request(p_full_name text, p_contact text, p_requested_start_at timestamp with time zone, p_location_type text, p_address text, p_customer_message text, p_service_slugs jsonb, p_idempotency_key uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare
  v_full_name text := nullif(btrim(p_full_name), '');
  v_contact text := nullif(btrim(p_contact), '');
  v_email text;
  v_phone text;
  v_phone_digits text;
  v_today date := (clock_timestamp() at time zone 'Africa/Johannesburg')::date;
  v_customer_id uuid;
  v_auth_user_id uuid;
  v_verified_user_count integer := 0;
  v_matching_customer_count integer := 0;
  v_appointment_id uuid;
  v_existing_id uuid;
  v_service_count integer;
  v_distinct_service_count integer;
  v_service_slug text;
  v_service record;
begin
  if p_idempotency_key is null then
    raise exception using errcode = '22023', message = 'A request identifier is required';
  end if;

  -- Serialize retries that share an idempotency key before looking for a prior row.
  perform pg_advisory_xact_lock(hashtext('cbbs-appointment-idempotency:' || p_idempotency_key::text));
  select id into v_existing_id
  from public.appointments
  where idempotency_key = p_idempotency_key::text;
  if found then
    return v_existing_id;
  end if;

  if v_full_name is null or length(v_full_name) < 2 or length(v_full_name) > 160 then
    raise exception using errcode = '22023', message = 'Enter a name between 2 and 160 characters';
  end if;
  if v_contact is null or length(v_contact) > 254 then
    raise exception using errcode = '22023', message = 'Enter a valid email address or contact number';
  end if;
  if p_requested_start_at is null
     or p_requested_start_at < clock_timestamp() + interval '1 day' then
    raise exception using errcode = '23514', message = 'Appointment requests must be at least 24 hours in advance';
  end if;
  if p_location_type is null or p_location_type not in ('studio','house_call') then
    raise exception using errcode = '22023', message = 'Select a valid appointment location';
  end if;
  if p_location_type = 'house_call'
     and nullif(btrim(coalesce(p_address,'')), '') is null then
    raise exception using errcode = '22023', message = 'A house-call address is required';
  end if;
  if length(coalesce(p_customer_message,'')) > 2000 then
    raise exception using errcode = '22001', message = 'Appointment message must be 2,000 characters or fewer';
  end if;
  if jsonb_typeof(p_service_slugs) is distinct from 'array' then
    raise exception using errcode = '22023', message = 'Select at least one listed service';
  end if;

  select count(*), count(distinct value)
  into v_service_count, v_distinct_service_count
  from jsonb_array_elements_text(p_service_slugs) as service(value);
  if v_service_count < 1 or v_service_count > 20
     or v_distinct_service_count <> v_service_count then
    raise exception using errcode = '22023', message = 'Select between 1 and 20 different listed services';
  end if;

  if position('@' in v_contact) > 0 then
    if v_contact !~* '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
      raise exception using errcode = '22023', message = 'Enter a valid email address or contact number';
    end if;
    v_email := lower(v_contact);
  else
    if v_contact !~ '^[+0-9(). -]{7,24}$' then
      raise exception using errcode = '22023', message = 'Enter a valid email address or contact number';
    end if;
    v_phone_digits := regexp_replace(v_contact, '[^0-9]', '', 'g');
    if length(v_phone_digits) < 7 or length(v_phone_digits) > 15 then
      raise exception using errcode = '22023', message = 'Enter a valid email address or contact number';
    end if;
    v_phone := v_contact;
  end if;

  -- Link only to the one Auth account whose email has been verified and
  -- which has the server-assigned customer role. A browser-supplied email alone
  -- is never sufficient to claim an existing customer account.
  if v_email is not null then
    perform pg_advisory_xact_lock(
      hashtextextended('cbbs-customer-onboarding:' || v_email, 0)
    );

    select count(*)::integer
      into v_verified_user_count
    from auth.users u
    join public.user_roles r on r.user_id = u.id and r.role = 'customer'
    where u.email_confirmed_at is not null
      and lower(btrim(u.email)) = v_email;

    if v_verified_user_count = 1 then
      select u.id into v_auth_user_id
      from auth.users u
      join public.user_roles r on r.user_id = u.id and r.role = 'customer'
      where u.email_confirmed_at is not null
        and lower(btrim(u.email)) = v_email
      for key share of u;

      select c.id into v_customer_id
      from public.customers c
      where c.auth_user_id = v_auth_user_id
      for update;

      if not found then
        select count(*)::integer
          into v_matching_customer_count
        from public.customers c
        where c.auth_user_id is null
          and lower(btrim(c.email)) = v_email;

        if v_matching_customer_count = 1 then
          select c.id into v_customer_id
          from public.customers c
          where c.auth_user_id is null
            and lower(btrim(c.email)) = v_email
          for update;

          update public.customers
          set auth_user_id = v_auth_user_id,
              updated_at = clock_timestamp()
          where id = v_customer_id
            and auth_user_id is null;

          if not found then
            v_customer_id := null;
          else
            insert into public.audit_events(actor_user_id,action,entity_type,entity_id,details)
            values (
              v_auth_user_id,'customer.account_linked','customer',v_customer_id,
              jsonb_build_object('method','verified_email_booking_match')
            );
          end if;
        elsif v_matching_customer_count = 0
          and not exists (
            select 1 from public.customers c
            where lower(btrim(c.email)) = v_email
          ) then
          insert into public.customers(full_name,email,phone,auth_user_id)
          values(v_full_name,v_email,v_phone,v_auth_user_id)
          returning id into v_customer_id;

          insert into public.audit_events(actor_user_id,action,entity_type,entity_id,details)
          values (
            v_auth_user_id,'customer.account_linked','customer',v_customer_id,
            jsonb_build_object('method','verified_email_booking_registration')
          );
        end if;
      end if;

      if v_customer_id is not null then
        perform app_private.cbbs_enqueue_customer_transactional_message(
          v_customer_id,
          'customer.account_welcome',
          'customer:' || v_customer_id::text || ':account-welcome',
          jsonb_build_object('customer_id',v_customer_id,'full_name',v_full_name)
        );
      end if;
    end if;
  end if;

  -- Unverified, ambiguous or guest contact details always receive a separate
  -- customer record. Such a record can later be linked after email confirmation.
  if v_customer_id is null then
    insert into public.customers(full_name,email,phone)
    values(v_full_name,v_email,v_phone)
    returning id into v_customer_id;
  end if;

  insert into public.appointments(
    customer_id,status,requested_start_at,requested_end_at,
    location_type,address,customer_message,idempotency_key
  ) values (
    v_customer_id,'requested',p_requested_start_at,null,
    p_location_type,
    case when p_location_type = 'house_call' then nullif(btrim(p_address),'') else null end,
    nullif(btrim(p_customer_message),''),
    p_idempotency_key::text
  ) returning id into v_appointment_id;

  for v_service_slug in
    select value from jsonb_array_elements_text(p_service_slugs) as service(value)
  loop
    select s.id as service_id, s.name as service_name,
           pv.id as price_version_id, pv.price_label,
           pv.minimum_amount, pv.maximum_amount
    into v_service
    from public.services s
    join public.service_categories c on c.id = s.category_id
    join lateral (
      select p.id, p.price_label, p.minimum_amount, p.maximum_amount
      from public.service_price_versions p
      where p.service_id = s.id
        and p.valid_from <= v_today
        and (p.valid_until is null or p.valid_until >= v_today)
      order by p.valid_from desc
      limit 1
    ) pv on true
    where s.slug = v_service_slug
      and s.is_active
      and c.is_published;

    if not found then
      raise exception using errcode = '23514', message = 'One or more selected services are not currently available to book';
    end if;

    insert into public.appointment_items(
      appointment_id,service_id,price_version_id,service_name_snapshot,
      price_label_snapshot,minimum_amount_snapshot,maximum_amount_snapshot,quantity
    ) values (
      v_appointment_id,v_service.service_id,v_service.price_version_id,
      v_service.service_name,v_service.price_label,
      v_service.minimum_amount,v_service.maximum_amount,1
    );
  end loop;

  insert into public.audit_events(actor_user_id,action,entity_type,entity_id,details)
  values (
    null,'appointment.requested','appointment',v_appointment_id,
    jsonb_build_object('service_count',v_service_count,'location_type',p_location_type)
  );

  return v_appointment_id;
end;
$function$

