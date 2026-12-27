-- Public appointment intake tests: server-only RPC access, catalogue pricing, idempotency, and rate limits.
begin;
do $$
<<appointment_intake_test>>
declare
  v_customer_id uuid;
  v_category_id uuid;
  v_service_id uuid;
  v_appointment_id uuid;
  v_duplicate_id uuid;
  v_same_contact_id uuid;
  v_same_contact_customer_id uuid;
  v_original_customer_id uuid;
  v_customer_record uuid;
  v_item_count integer;
  v_rate_allowed boolean;
  v_attempt integer;
  v_start timestamptz := clock_timestamp() + interval '10 days';
  v_key uuid := '46000000-0000-4000-8000-000000000001';
begin
  insert into public.service_categories(slug,name,is_published)
  values('ci-public-intake-category','CI Public Intake Category',true)
  returning id into v_category_id;

  insert into public.services(category_id,slug,name)
  values(v_category_id,'ci-public-intake-service','CI Public Intake Service')
  returning id into v_service_id;

  insert into public.service_price_versions(
    service_id,price_label,minimum_amount,maximum_amount,valid_from
  ) values(v_service_id,'R175',175,175,(clock_timestamp() at time zone 'Africa/Johannesburg')::date);

  -- Browsers and authenticated users cannot bypass the Edge Function and
  -- call either service-role-only database function directly.
  set local role anon;
  begin
    perform public.cbbs_submit_appointment_request(
      'Public Intake Customer','082 123 4567',v_start,'studio',null,
      'Please contact me about this appointment.',
      jsonb_build_array('ci-public-intake-service'),v_key
    );
    raise exception 'Anonymous visitor unexpectedly called appointment creation directly';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.cbbs_allow_public_appointment_intake(repeat('a',64));
    raise exception 'Anonymous visitor unexpectedly called the intake limiter directly';
  exception when insufficient_privilege then null;
  end;
  begin
    perform * from public.appointments;
    raise exception 'Anonymous visitor unexpectedly selected appointment records';
  exception when insufficient_privilege then null;
  end;
  reset role;

  set local role authenticated;
  begin
    perform public.cbbs_submit_appointment_request(
      'Public Intake Customer','082 123 4567',v_start,'studio',null,
      'Please contact me about this appointment.',
      jsonb_build_array('ci-public-intake-service'),v_key
    );
    raise exception 'Authenticated browser unexpectedly called appointment creation directly';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.cbbs_allow_public_appointment_intake(repeat('a',64));
    raise exception 'Authenticated browser unexpectedly called the intake limiter directly';
  exception when insufficient_privilege then null;
  end;
  reset role;

  -- Only the Edge Function's service-role client may use the database RPC.
  set local role service_role;
  v_appointment_id := public.cbbs_submit_appointment_request(
    'Public Intake Customer','082 123 4567',v_start,'studio',null,
    'Please contact me about this appointment.',
    jsonb_build_array('ci-public-intake-service'),v_key
  );

  -- A retry with the same idempotency key returns the original appointment.
  v_duplicate_id := public.cbbs_submit_appointment_request(
    'Different Name','082 123 4567',v_start + interval '1 day','studio',null,
    'Retry request.',jsonb_build_array('ci-public-intake-service'),v_key
  );
  if v_duplicate_id <> v_appointment_id then
    raise exception 'Repeated submission did not return the original appointment';
  end if;

  -- A new guest request using the same unverified contact must not be merged
  -- into the first customer's record.
  v_same_contact_id := public.cbbs_submit_appointment_request(
    'Public Intake Customer','082 123 4567',v_start + interval '1 day','studio',null,
    'A separate appointment enquiry.',
    jsonb_build_array('ci-public-intake-service'),
    '46000000-0000-4000-8000-000000000004'
  );

  -- Ten successful, challenge-verified submissions are allowed per fingerprint.
  for v_attempt in 1..10 loop
    v_rate_allowed := public.cbbs_allow_public_appointment_intake(repeat('b',64));
    if v_rate_allowed is distinct from true then
      raise exception 'Rate limiter rejected verified attempt % within the limit', v_attempt;
    end if;
  end loop;
  v_rate_allowed := public.cbbs_allow_public_appointment_intake(repeat('b',64));
  if v_rate_allowed is distinct from false then
    raise exception 'Rate limiter did not reject the eleventh request';
  end if;
  reset role;

  select customer_id into v_customer_id
  from public.appointments where id=v_appointment_id;
  select customer_id into v_original_customer_id
  from public.appointments where id=v_appointment_id;
  select customer_id into v_same_contact_customer_id
  from public.appointments where id=v_same_contact_id;
  if v_original_customer_id = v_same_contact_customer_id then
    raise exception 'Guest submission merged customer records using unverified contact details';
  end if;
  select id into v_customer_record
  from public.customers where id=v_customer_id;

  select count(*) into v_item_count
  from public.appointment_items ai
  where ai.appointment_id=v_appointment_id
    and ai.service_id=v_service_id
    and ai.price_label_snapshot='R175'
    and ai.minimum_amount_snapshot=175
    and ai.maximum_amount_snapshot=175;

  if v_customer_record is null or v_item_count <> 1 then
    raise exception 'Customer or database-derived service price snapshot was not stored';
  end if;
  if (select count(*) from public.appointments where idempotency_key=v_key::text) <> 1 then
    raise exception 'Idempotent submission created a duplicate appointment';
  end if;
  if (select status from public.appointments where id=v_appointment_id) <> 'requested'
     or (select requested_end_at from public.appointments where id=v_appointment_id) is not null then
    raise exception 'Public intake did not create an unconfirmed request without a guessed duration';
  end if;

  -- The service-only RPC still enforces the 24-hour minimum independently of the website.
  set local role service_role;
  begin
    perform public.cbbs_submit_appointment_request(
      'Short Notice Customer','short.notice@example.invalid',
      clock_timestamp()+interval '23 hours','studio',null,null,
      jsonb_build_array('ci-public-intake-service'),
      '46000000-0000-4000-8000-000000000002'
    );
    raise exception 'Short-notice request unexpectedly succeeded';
  exception when check_violation then null;
  end;

  -- Unpublished or unknown catalogue services cannot be requested.
  begin
    perform public.cbbs_submit_appointment_request(
      'Hidden Service Customer','hidden.service@example.invalid',v_start,
      'studio',null,null,jsonb_build_array('not-a-published-service'),
      '46000000-0000-4000-8000-000000000003'
    );
    raise exception 'Unknown service unexpectedly succeeded';
  exception when check_violation then null;
  end;
  reset role;
end;
$$;
rollback;
select 'CBBS public appointment intake tests passed' as result;
