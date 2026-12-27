-- Public appointment intake RPC tests: scoped submission, catalogue pricing, and idempotency.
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
  v_bad_time_id uuid;
  v_customer_record uuid;
  v_item_count integer;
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

  -- An anonymous visitor can submit one request through the restricted RPC.
  set local role anon;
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

  -- Anonymous table access remains prohibited; all reads below run as postgres.
  begin
    perform * from public.appointments;
    raise exception 'Anonymous visitor unexpectedly selected appointment records';
  exception when insufficient_privilege then null;
  end;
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

  -- The RPC enforces the 24-hour minimum independently of browser validation.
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
end;
$$;
rollback;
select 'CBBS public appointment intake tests passed' as result;
