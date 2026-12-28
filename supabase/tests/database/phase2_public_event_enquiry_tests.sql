-- Public event-enquiry intake and owner triage: idempotency, privacy and privilege boundaries.
begin;

do $cbbs_public_event_enquiry_tests$
declare
  v_owner_id uuid := '66000000-0000-4000-8000-000000000001';
  v_non_owner_id uuid := '66000000-0000-4000-8000-000000000002';
  v_enquiry_id uuid;
  v_duplicate_id uuid;
  v_second_id uuid;
  v_customer_id uuid;
  v_workspace jsonb;
  v_row jsonb;
  v_rate_allowed boolean;
  v_attempt integer;
  v_date date := timezone('Africa/Johannesburg', clock_timestamp())::date + 30;
  v_key uuid := '66000000-0000-4000-8000-000000000010';
  v_customer_count_before integer;
begin
  insert into auth.users(id,email,email_confirmed_at) values
    (v_owner_id,'event-workspace-owner@example.invalid',clock_timestamp()),
    (v_non_owner_id,'event-workspace-non-owner@example.invalid',clock_timestamp());
  insert into public.user_roles(user_id,role) values(v_owner_id,'owner');

  select count(*) into v_customer_count_before from public.customers;

  -- Anonymous and authenticated browser roles cannot call the trusted intake RPC
  -- or its limiter, and cannot read enquiry records directly.
  set local role anon;
  begin
    perform public.cbbs_submit_public_event_enquiry(
      'Event Customer','event@example.invalid','Wedding',v_date,'Garden Venue',
      'Matsulu',6,'13:00',jsonb_build_array('Makeup'),'Event details',v_key
    );
    raise exception 'Anonymous role unexpectedly called event enquiry intake directly';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.cbbs_allow_public_event_enquiry(repeat('a',64));
    raise exception 'Anonymous role unexpectedly called event enquiry rate limiter';
  exception when insufficient_privilege then null;
  end;
  begin
    perform * from public.event_enquiries;
    raise exception 'Anonymous role unexpectedly read event enquiries';
  exception when insufficient_privilege then null;
  end;
  reset role;

  set local role authenticated;
  begin
    perform public.cbbs_submit_public_event_enquiry(
      'Event Customer','event@example.invalid','Wedding',v_date,'Garden Venue',
      'Matsulu',6,'13:00',jsonb_build_array('Makeup'),'Event details',v_key
    );
    raise exception 'Authenticated browser unexpectedly called event enquiry intake directly';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.cbbs_allow_public_event_enquiry(repeat('a',64));
    raise exception 'Authenticated browser unexpectedly called event enquiry rate limiter';
  exception when insufficient_privilege then null;
  end;
  begin
    perform count(*) from public.event_enquiries;
    raise exception 'Authenticated browser unexpectedly read event enquiries directly';
  exception when insufficient_privilege then null;
  end;
  reset role;

  -- A verified Edge Function uses the service-role-only RPCs.
  set local role service_role;
  v_enquiry_id := public.cbbs_submit_public_event_enquiry(
    'Event Customer','event@example.invalid','Wedding',v_date,'Garden Venue',
    'Matsulu, Mpumalanga',6,'13:00',
    jsonb_build_array('Professional makeup','Individual eyelashes'),
    'Two makeup applications and one lash service.',v_key
  );

  -- Repeating the same idempotency key returns the original enquiry.
  v_duplicate_id := public.cbbs_submit_public_event_enquiry(
    'Different Name','different@example.invalid','Birthday',v_date + 1,
    'Different Venue','Different Address',10,null,
    jsonb_build_array('Nails'),'Duplicate retry',v_key
  );
  if v_duplicate_id <> v_enquiry_id then
    raise exception 'Repeated event submission did not return the original enquiry';
  end if;

  v_second_id := public.cbbs_submit_public_event_enquiry(
    'Event Customer','event@example.invalid','Birthday',v_date + 2,
    'Community Hall','Matsulu',12,null,
    jsonb_build_array('Nails'),'Separate enquiry from same unverified contact',
    '66000000-0000-4000-8000-000000000011'
  );

  for v_attempt in 1..10 loop
    v_rate_allowed := public.cbbs_allow_public_event_enquiry(repeat('b',64));
    if v_rate_allowed is distinct from true then
      raise exception 'Event enquiry limiter rejected verified attempt % within the limit',v_attempt;
    end if;
  end loop;
  v_rate_allowed := public.cbbs_allow_public_event_enquiry(repeat('b',64));
  if v_rate_allowed is distinct from false then
    raise exception 'Event enquiry limiter did not reject the eleventh request';
  end if;

  begin
    perform public.cbbs_submit_public_event_enquiry(
      'Past Event Customer','past.event@example.invalid','Wedding',v_date - 40,
      'Venue','Matsulu',3,null,jsonb_build_array('Makeup'),null,
      '66000000-0000-4000-8000-000000000012'
    );
    raise exception 'Past event date unexpectedly succeeded';
  exception when check_violation then null;
  end;

  begin
    perform public.cbbs_submit_public_event_enquiry(
      'Invalid Services Customer','invalid@example.invalid','Wedding',v_date,
      'Venue','Matsulu',3,null,jsonb_build_array('Makeup',' makeup '),null,
      '66000000-0000-4000-8000-000000000013'
    );
    raise exception 'Duplicate services unexpectedly succeeded';
  exception when invalid_parameter_value then null;
  end;
  reset role;

  if (select count(*) from public.customers) <> v_customer_count_before + 2 then
    raise exception 'Event intake retries or unverified contact matching created an unexpected number of customer rows';
  end if;
  if (select count(*) from public.event_enquiries where idempotency_key=v_key::text) <> 1 then
    raise exception 'Idempotent event intake created duplicate enquiry records';
  end if;

  select customer_id into v_customer_id
  from public.event_enquiries where id=v_enquiry_id;
  if v_customer_id is null
     or (select status from public.event_enquiries where id=v_enquiry_id) <> 'submitted'
     or (select requested_services from public.event_enquiries where id=v_enquiry_id)
        <> jsonb_build_array('Professional makeup','Individual eyelashes') then
    raise exception 'Structured event enquiry details were not recorded correctly';
  end if;
  if (select customer_id from public.event_enquiries where id=v_second_id) = v_customer_id then
    raise exception 'Separate guest event enquiries were merged using unverified contact information';
  end if;
  if (select count(*) from public.audit_events
      where entity_type='event_enquiry' and entity_id=v_enquiry_id
        and action='event_enquiry.submitted') <> 1 then
    raise exception 'Event enquiry submission audit event is missing';
  end if;

  -- Owner projection provides contact details needed to respond, while keeping
  -- payment transaction data outside this workflow.
  perform set_config('request.jwt.claim.sub',v_owner_id::text,true);
  set local role authenticated;
  v_workspace := public.cbbs_owner_event_enquiry_workspace(100);
  select value into v_row
  from jsonb_array_elements(v_workspace->'enquiries')
  where value->>'enquiry_id' = v_enquiry_id::text;
  if v_row is null
     or v_row->>'customer_name' <> 'Event Customer'
     or v_row->>'customer_email' <> 'event@example.invalid'
     or v_row->>'event_type' <> 'Wedding'
     or (v_row->>'group_size')::integer <> 6
     or jsonb_array_length(v_row->'requested_services') <> 2 then
    raise exception 'Owner event enquiry projection is incomplete';
  end if;
  if v_workspace::text like '%payment_transaction%'
     or v_workspace::text like '%provider_transaction_reference%'
     or v_workspace::text like '%payment_obligation%' then
    raise exception 'Event enquiry workspace exposes payment transaction data';
  end if;

  perform public.cbbs_owner_set_event_enquiry_status(
    v_enquiry_id,'under_review','Review availability and requirements'
  );

  perform public.cbbs_owner_set_event_enquiry_status(
    v_enquiry_id,'declined','The studio cannot support this event date.'
  );

  -- The authenticated API role must use the bounded owner projection and RPCs.
  -- Inspect base-table state only after returning to the privileged test role.
  reset role;
  if (select status from public.event_enquiries where id=v_enquiry_id) <> 'declined'
     or (select reviewed_by from public.event_enquiries where id=v_enquiry_id) <> v_owner_id
     or (select owner_response from public.event_enquiries where id=v_enquiry_id)
        <> 'The studio cannot support this event date.'
     or (select declined_at from public.event_enquiries where id=v_enquiry_id) is null then
    raise exception 'Owner review and decline decision were not recorded correctly';
  end if;

  if (select count(*) from public.audit_events
      where entity_type='event_enquiry' and entity_id=v_enquiry_id
        and action in ('event_enquiry.under_review','event_enquiry.declined')) <> 2 then
    raise exception 'Owner event triage decisions were not audited';
  end if;

  perform set_config('request.jwt.claim.sub',v_owner_id::text,true);
  set local role authenticated;
  begin
    perform public.cbbs_owner_set_event_enquiry_status(v_second_id,'quoted',null);
    raise exception 'Triage RPC unexpectedly moved an enquiry into the quote lifecycle';
  exception when invalid_parameter_value then null;
  end;

  begin
    perform public.cbbs_owner_set_event_enquiry_status(v_second_id,'declined',null);
    raise exception 'Decline without a reason unexpectedly succeeded';
  exception when invalid_parameter_value then null;
  end;

  -- Authenticated owners use the RPC rather than direct table writes.
  begin
    update public.event_enquiries set status='quoted' where id=v_second_id;
    raise exception 'Owner unexpectedly changed an event enquiry through direct table DML';
  exception when insufficient_privilege then null;
  end;

  reset role;
  perform set_config('request.jwt.claim.sub',v_non_owner_id::text,true);
  set local role authenticated;
  begin
    perform public.cbbs_owner_event_enquiry_workspace(100);
    raise exception 'Non-owner unexpectedly read event enquiries';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.cbbs_owner_set_event_enquiry_status(v_second_id,'declined','Not suitable');
    raise exception 'Non-owner unexpectedly changed an event enquiry';
  exception when insufficient_privilege then null;
  end;
  reset role;

  if has_function_privilege('anon','public.cbbs_owner_event_enquiry_workspace(integer)','EXECUTE')
     or has_function_privilege('anon','public.cbbs_owner_set_event_enquiry_status(uuid,text,text)','EXECUTE')
     or has_function_privilege('anon','public.cbbs_submit_public_event_enquiry(text,text,text,date,text,text,integer,time without time zone,jsonb,text,uuid)','EXECUTE') then
    raise exception 'Anonymous role unexpectedly has event enquiry RPC privileges';
  end if;
end;
$cbbs_public_event_enquiry_tests$;

rollback;
select 'CBBS public event enquiry and owner triage tests passed' as result;
