-- Anonymous customer appointment-request intake through one restricted RPC.
-- No anonymous table INSERT/SELECT grants are added. All service/price snapshots
-- are resolved from the published database catalogue, never from browser input.
begin;

create or replace function public.cbbs_submit_appointment_request(
  p_full_name text,
  p_contact text,
  p_requested_start_at timestamptz,
  p_location_type text,
  p_address text,
  p_customer_message text,
  p_service_slugs jsonb,
  p_idempotency_key uuid
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_full_name text := nullif(btrim(p_full_name), '');
  v_contact text := nullif(btrim(p_contact), '');
  v_email text;
  v_phone text;
  v_normalized_contact text;
  v_phone_digits text;
  v_today date := (clock_timestamp() at time zone 'Africa/Johannesburg')::date;
  v_customer_id uuid;
  v_appointment_id uuid;
  v_existing_id uuid;
  v_match_count integer;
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
    v_normalized_contact := v_email;
  else
    if v_contact !~ '^[+0-9(). -]{7,24}$' then
      raise exception using errcode = '22023', message = 'Enter a valid email address or contact number';
    end if;
    v_phone_digits := regexp_replace(v_contact, '[^0-9]', '', 'g');
    if length(v_phone_digits) < 7 or length(v_phone_digits) > 15 then
      raise exception using errcode = '22023', message = 'Enter a valid email address or contact number';
    end if;
    v_phone := v_contact;
    v_normalized_contact := v_phone_digits;
  end if;

  -- Serialize lookups for an email/phone so concurrent first-time enquiries do
  -- not create duplicate customer rows for the same contact value.
  perform pg_advisory_xact_lock(hashtext('cbbs-appointment-contact:' || v_normalized_contact));

  if v_email is not null then
    select count(*) into v_match_count
    from public.customers c
    where lower(btrim(c.email)) = v_email;
    if v_match_count > 1 then
      raise exception using errcode = '23514', message = 'The supplied contact matches multiple customer records; please contact the studio';
    elsif v_match_count = 1 then
      select c.id into v_customer_id
      from public.customers c
      where lower(btrim(c.email)) = v_email
      limit 1;
    end if;
  else
    select count(*) into v_match_count
    from public.customers c
    where regexp_replace(coalesce(c.phone,''), '[^0-9]', '', 'g') = v_phone_digits;
    if v_match_count > 1 then
      raise exception using errcode = '23514', message = 'The supplied contact matches multiple customer records; please contact the studio';
    elsif v_match_count = 1 then
      select c.id into v_customer_id
      from public.customers c
      where regexp_replace(coalesce(c.phone,''), '[^0-9]', '', 'g') = v_phone_digits
      limit 1;
    end if;
  end if;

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
$$;

revoke all on function public.cbbs_submit_appointment_request(text,text,timestamp with time zone,text,text,text,jsonb,uuid) from public;
grant execute on function public.cbbs_submit_appointment_request(text,text,timestamp with time zone,text,text,text,jsonb,uuid) to anon, authenticated;

commit;
