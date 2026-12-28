-- Event quote lifecycle: itemisation, bearer-link security, customer response,
-- owner-only booking confirmation, calendar reservation and seven-day obligation.
begin;

do $cbbs_event_quote_lifecycle_tests$
declare
  v_owner uuid := '69000000-0000-4000-8000-000000000001';
  v_non_owner uuid := '69000000-0000-4000-8000-000000000002';
  v_customer uuid := '69000000-0000-4000-8000-000000000010';
  v_enquiry uuid;
  v_quote uuid;
  v_booking uuid;
  v_duplicate_booking uuid;
  v_conflict_enquiry uuid;
  v_conflict_quote uuid;
  v_decline_enquiry uuid;
  v_decline_quote uuid;
  v_expiry_enquiry uuid;
  v_expiry_quote uuid;
  v_reissue_enquiry uuid;
  v_reissue_quote uuid;
  v_result jsonb;
  v_public_quote jsonb;
  v_workspace jsonb;
  v_row jsonb;
  v_allowed boolean;
  v_attempt integer;
  v_event_date date := (timezone('Africa/Johannesburg',clock_timestamp()))::date + 40;
  v_start timestamptz;
  v_end timestamptz;
  v_deadline timestamptz;
  v_token_a text := repeat('a',64);
  v_token_b text := repeat('b',64);
  v_token_c text := repeat('c',64);
  v_token_d text := repeat('d',64);
  v_token_e text := repeat('e',64);
  v_token_f text := repeat('f',64);
begin
  insert into auth.users(id,email,email_confirmed_at) values
    (v_owner,'event-quote-owner@example.invalid',clock_timestamp()),
    (v_non_owner,'event-quote-non-owner@example.invalid',clock_timestamp());
  insert into public.user_roles(user_id,role) values(v_owner,'owner');
  insert into public.customers(id,full_name,email,phone)
  values(v_customer,'Event Quote Test Customer','event-quote-customer@example.invalid','0820000000');

  v_start := ((v_event_date::timestamp + time '10:00') at time zone 'Africa/Johannesburg');
  v_end := v_start + interval '2 hours';
  v_deadline := app_private.cbbs_final_payment_deadline(v_event_date);

  insert into public.event_enquiries(
    customer_id,event_type,event_date,venue_name,venue_address,group_size,
    preferred_completion_time,requested_services,status
  ) values (
    v_customer,'Wedding',v_event_date,'Garden Venue','Matsulu, Mpumalanga',
    3,'13:00',jsonb_build_array('Professional makeup','Individual eyelashes'),'under_review'
  ) returning id into v_enquiry;

  -- The server-side limiter is not directly executable by browser roles.
  set local role anon;
  begin
    perform public.cbbs_allow_public_event_quote_request(repeat('1',64));
    raise exception 'Anonymous role unexpectedly executed quote request rate limiter';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.cbbs_public_get_event_quote(v_token_a);
    raise exception 'Anonymous role unexpectedly executed public quote projection';
  exception when insufficient_privilege then null;
  end;
  reset role;

  set local role authenticated;
  begin
    perform public.cbbs_public_respond_to_event_quote(v_token_a,'accepted',null);
    raise exception 'Authenticated browser role unexpectedly executed quote response RPC';
  exception when insufficient_privilege then null;
  end;
  begin
    perform count(*) from public.event_quotes;
    raise exception 'Authenticated owner unexpectedly read event quote table directly';
  exception when insufficient_privilege then null;
  end;
  begin
    perform count(*) from public.event_quote_items;
    raise exception 'Authenticated owner unexpectedly read quote item table directly';
  exception when insufficient_privilege then null;
  end;
  reset role;

  -- A verified Edge Function uses the service-role-only rate limiter.
  set local role service_role;
  for v_attempt in 1..30 loop
    v_allowed := public.cbbs_allow_public_event_quote_request(repeat('1',64));
    if v_allowed is distinct from true then
      raise exception 'Quote limiter rejected allowed attempt %',v_attempt;
    end if;
  end loop;
  v_allowed := public.cbbs_allow_public_event_quote_request(repeat('1',64));
  if v_allowed is distinct from false then
    raise exception 'Quote limiter did not reject attempt 31';
  end if;
  reset role;

  -- Owner issues an itemised quotation and a hash-only acceptance token.
  perform set_config('request.jwt.claim.sub',v_owner::text,true);
  set local role authenticated;
  v_result := public.cbbs_owner_create_event_quote(
    v_enquiry,
    jsonb_build_array(
      jsonb_build_object('description','Professional makeup','quantity',2,'unit_amount',500.00),
      jsonb_build_object('description','Individual eyelashes','quantity',1,'unit_amount',500.00)
    ),
    30,
    v_deadline - interval '1 day',
    'The agreed event scope and price are set out above.',
    v_token_a
  );
  v_quote := (v_result->>'quote_id')::uuid;
  reset role;

  if v_result->>'status' <> 'sent'
     or (v_result->>'total_amount')::numeric <> 1500
     or (v_result->>'deposit_amount')::numeric <> 450 then
    raise exception 'Owner quote totals or deposit calculation are incorrect: %',v_result;
  end if;
  if (select status from public.event_enquiries where id=v_enquiry) <> 'quoted' then
    raise exception 'Event enquiry did not transition to quoted';
  end if;
  if (select count(*) from public.event_quote_items where quote_id=v_quote) <> 2
     or (select sum(line_total) from public.event_quote_items where quote_id=v_quote) <> 1500 then
    raise exception 'Itemised quote lines were not stored correctly';
  end if;

  -- Inspect protected base tables as the privileged test runner. The API
  -- role has intentionally no direct SELECT on event enquiries or quote items.
  if (select status from public.event_enquiries where id=v_enquiry) <> 'quoted' then
    raise exception 'Event enquiry did not transition to quoted';
  end if;
  if (select count(*) from public.event_quote_items where quote_id=v_quote) <> 2
     or (select sum(line_total) from public.event_quote_items where quote_id=v_quote) <> 1500 then
    raise exception 'Itemised quote lines were not stored correctly';
  end if;

  -- Owner projection returns quote details and itemisation without the token itself.
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',v_owner::text,true);
  v_workspace := public.cbbs_owner_event_enquiry_workspace(100);
  select value into v_row
  from jsonb_array_elements(v_workspace->'enquiries')
  where value->>'enquiry_id' = v_enquiry::text;
  if v_row is null
     or jsonb_array_length(v_row->'quotes') <> 1
     or (v_row->'quotes'->0->>'total_amount')::numeric <> 1500
     or jsonb_array_length(v_row->'quotes'->0->'items') <> 2 then
    raise exception 'Owner event workspace did not return the quote and itemised projection';
  end if;
  if v_workspace::text like '%' || v_token_a || '%' then
    raise exception 'Raw acceptance token appeared in the owner workspace';
  end if;
  if v_row->>'customer_email_transactional_enabled' is distinct from 'true'
     or v_row->>'customer_whatsapp_transactional_enabled' is distinct from 'false' then
    raise exception 'Owner workspace did not expose the initial transactional channel permissions correctly: %',v_row;
  end if;
  reset role;

  -- Channel permission indicators track transactional settings only and do
  -- not infer WhatsApp permission from the presence of a phone number.
  update public.customers
  set email_transactional_enabled=false,
      whatsapp_transactional_consent_at=clock_timestamp()
  where id=v_customer;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',v_owner::text,true);
  v_workspace := public.cbbs_owner_event_enquiry_workspace(100);
  select value into v_row
  from jsonb_array_elements(v_workspace->'enquiries')
  where value->>'enquiry_id' = v_enquiry::text;
  if v_row->>'customer_email_transactional_enabled' is distinct from 'false'
     or v_row->>'customer_whatsapp_transactional_enabled' is distinct from 'true' then
    raise exception 'Owner workspace did not reflect updated transactional channel permissions: %',v_row;
  end if;
  reset role;

  -- The public quote endpoint's DB projection returns only necessary customer
  -- display information, not email or phone. It does not book or reserve anything.
  set local role service_role;
  v_public_quote := public.cbbs_public_get_event_quote(v_token_a);
  if v_public_quote->>'status' <> 'sent'
     or v_public_quote->>'quote_reference' <> v_result->>'quote_reference'
     or (v_public_quote->>'total_amount')::numeric <> 1500
     or (v_public_quote->>'deposit_amount')::numeric <> 450
     or jsonb_array_length(v_public_quote->'items') <> 2 then
    raise exception 'Public quote projection was incomplete: %',v_public_quote;
  end if;
  if v_public_quote::text like '%event-quote-customer@example.invalid%'
     or v_public_quote::text like '%0820000000%' then
    raise exception 'Public quote projection leaked customer contact details';
  end if;

  v_result := public.cbbs_public_respond_to_event_quote(v_token_a,'accepted','I accept the quoted scope.');
  if v_result->>'status' <> 'accepted' or v_result->>'already_recorded' <> 'false' then
    raise exception 'Customer acceptance was not recorded: %',v_result;
  end if;
  v_result := public.cbbs_public_respond_to_event_quote(v_token_a,'accepted','I accept the quoted scope.');
  if v_result->>'status' <> 'accepted' or v_result->>'already_recorded' <> 'true' then
    raise exception 'Duplicate matching acceptance was not idempotent: %',v_result;
  end if;
  reset role;

  if (select status from public.event_quotes where id=v_quote) <> 'accepted'
     or (select accepted_at from public.event_quotes where id=v_quote) is null
     or (select status from public.event_enquiries where id=v_enquiry) <> 'accepted' then
    raise exception 'Customer acceptance did not update quote and enquiry status';
  end if;
  if exists(select 1 from public.event_bookings where quote_id=v_quote)
     or exists(select 1 from public.calendar_allocations where event_booking_id in
       (select id from public.event_bookings where quote_id=v_quote))
     or exists(select 1 from public.payment_obligations where event_booking_id in
       (select id from public.event_bookings where quote_id=v_quote)) then
    raise exception 'Customer acceptance unexpectedly created a booking, calendar reservation or payment obligation';
  end if;
  if not exists(select 1 from public.notification_outbox
                where idempotency_key='event-quote:'||v_quote::text||':accepted:owner'
                  and channel='internal' and event_type='event.quote_accepted')
     or exists(select 1 from public.notification_outbox
               where event_type='event.quote_accepted' and channel in ('email','whatsapp')) then
    raise exception 'Acceptance did not create only an internal owner notification';
  end if;

  -- Non-owners cannot create quotes, reissue links or confirm bookings.
  perform set_config('request.jwt.claim.sub',v_non_owner::text,true);
  set local role authenticated;
  begin
    perform public.cbbs_owner_confirm_event_booking(v_quote,v_start,v_end);
    raise exception 'Non-owner unexpectedly confirmed an event booking';
  exception when insufficient_privilege then null;
  end;
  reset role;

  -- The owner alone performs the final booking confirmation.
  perform set_config('request.jwt.claim.sub',v_owner::text,true);
  set local role authenticated;
  v_booking := public.cbbs_owner_confirm_event_booking(v_quote,v_start,v_end);
  v_duplicate_booking := public.cbbs_owner_confirm_event_booking(v_quote,v_start,v_end);
  if v_booking <> v_duplicate_booking then
    raise exception 'Repeated owner confirmation did not return the existing confirmed booking';
  end if;
  reset role;

  if (select status::text from public.event_bookings where id=v_booking) <> 'confirmed'
     or (select event_date from public.event_bookings where id=v_booking) <> v_event_date
     or (select starts_at from public.event_bookings where id=v_booking) <> v_start
     or (select ends_at from public.event_bookings where id=v_booking) <> v_end then
    raise exception 'Owner-confirmed event booking data is incorrect';
  end if;
  if (select count(*) from public.event_booking_items where event_booking_id=v_booking) <> 2
     or (select sum(quantity * unit_amount) from public.event_booking_items where event_booking_id=v_booking) <> 1500 then
    raise exception 'Quote items were not copied into the confirmed event booking';
  end if;
  if (select count(*) from public.calendar_allocations
      where event_booking_id=v_booking and status='reserved'
        and starts_at=v_start and ends_at=v_end and units=1) <> 1 then
    raise exception 'Owner confirmation did not create exactly one reserved calendar allocation';
  end if;
  if (select count(*) from public.payment_obligations
      where event_booking_id=v_booking and obligation_type='event'
        and required_amount=1500 and due_at=v_deadline) <> 1 then
    raise exception 'Owner confirmation did not create the full-total seven-day payment obligation';
  end if;
  if not exists(select 1 from public.audit_events
                where entity_type='event_booking' and entity_id=v_booking
                  and action='event_booking.owner_confirmed') then
    raise exception 'Final owner booking confirmation was not audited';
  end if;
  if not exists(select 1 from public.notification_outbox
                where idempotency_key='event-booking:'||v_booking::text||':confirmed:owner'
                  and channel='internal' and event_type='event.booking_confirmed') then
    raise exception 'Final booking did not create its internal owner notification';
  end if;

  -- A separate accepted quote cannot take an already-reserved time.
  insert into public.event_enquiries(customer_id,event_type,event_date,group_size,requested_services,status)
  values(v_customer,'Conflicting event',v_event_date,2,'["Makeup"]'::jsonb,'under_review')
  returning id into v_conflict_enquiry;
  perform set_config('request.jwt.claim.sub',v_owner::text,true);
  set local role authenticated;
  v_result := public.cbbs_owner_create_event_quote(
    v_conflict_enquiry,
    jsonb_build_array(jsonb_build_object('description','Makeup','quantity',1,'unit_amount',100)),
    25,v_deadline-interval '1 day','Conflict quote',v_token_b
  );
  v_conflict_quote := (v_result->>'quote_id')::uuid;
  reset role;
  set local role service_role;
  perform public.cbbs_public_respond_to_event_quote(v_token_b,'accepted',null);
  reset role;
  set local role authenticated;
  begin
    perform public.cbbs_owner_confirm_event_booking(v_conflict_quote,v_start,v_end);
    raise exception 'Overlapping event booking unexpectedly confirmed';
  exception when exclusion_violation then null;
  end;
  reset role;

  -- Declining a quote returns the enquiry to owner review so an alternative
  -- quote may be prepared. It does not create a booking or customer message.
  insert into public.event_enquiries(customer_id,event_type,event_date,group_size,requested_services,status)
  values(v_customer,'Declined event',v_event_date+2,2,'["Makeup"]'::jsonb,'under_review')
  returning id into v_decline_enquiry;
  set local role authenticated;
  v_result := public.cbbs_owner_create_event_quote(
    v_decline_enquiry,
    jsonb_build_array(jsonb_build_object('description','Makeup','quantity',1,'unit_amount',200)),
    20,v_deadline + interval '1 day',
    null,v_token_c
  );
  v_decline_quote := (v_result->>'quote_id')::uuid;
  reset role;
  set local role service_role;
  perform public.cbbs_public_respond_to_event_quote(v_token_c,'declined','Please discuss a smaller package.');
  reset role;
  if (select status from public.event_enquiries where id=v_decline_enquiry) <> 'under_review'
     or (select status from public.event_quotes where id=v_decline_quote) <> 'declined'
     or (select customer_response_note from public.event_quotes where id=v_decline_quote) <> 'Please discuss a smaller package.' then
    raise exception 'Customer decline did not return the enquiry to owner review';
  end if;

  -- An expired quote link releases its enquiry back to owner review.
  insert into public.event_enquiries(customer_id,event_type,event_date,group_size,requested_services,status)
  values(v_customer,'Expired event',v_event_date+3,1,'["Lashes"]'::jsonb,'under_review')
  returning id into v_expiry_enquiry;
  set local role authenticated;
  v_result := public.cbbs_owner_create_event_quote(
    v_expiry_enquiry,
    jsonb_build_array(jsonb_build_object('description','Lashes','quantity',1,'unit_amount',100)),
    15,v_deadline + interval '2 days',
    null,v_token_d
  );
  v_expiry_quote := (v_result->>'quote_id')::uuid;
  reset role;
  update public.event_quotes set valid_until=clock_timestamp()-interval '1 second' where id=v_expiry_quote;
  update app_private.event_quote_acceptance_tokens
  set expires_at=clock_timestamp()-interval '1 second'
  where quote_id=v_expiry_quote;
  set local role service_role;
  v_public_quote := public.cbbs_public_get_event_quote(v_token_d);
  reset role;
  if v_public_quote->>'status' <> 'expired'
     or (select status from public.event_enquiries where id=v_expiry_enquiry) <> 'under_review'
     or (select status from public.event_quotes where id=v_expiry_quote) <> 'expired' then
    raise exception 'Expired quote link did not expire the quote and release the enquiry to owner review';
  end if;

  -- Reissue rotates the token hash: the old link becomes unavailable.
  insert into public.event_enquiries(customer_id,event_type,event_date,group_size,requested_services,status)
  values(v_customer,'Reissue event',v_event_date+4,1,'["Brows"]'::jsonb,'under_review')
  returning id into v_reissue_enquiry;
  set local role authenticated;
  v_result := public.cbbs_owner_create_event_quote(
    v_reissue_enquiry,
    jsonb_build_array(jsonb_build_object('description','Brows','quantity',1,'unit_amount',300)),
    20,v_deadline + interval '3 days',
    null,v_token_e
  );
  v_reissue_quote := (v_result->>'quote_id')::uuid;
  perform public.cbbs_owner_reissue_event_quote_link(v_reissue_quote,v_token_f);
  reset role;
  set local role service_role;
  v_public_quote := public.cbbs_public_get_event_quote(v_token_e);
  if v_public_quote->>'status' <> 'unavailable' then
    raise exception 'Old quote link remained valid after token rotation';
  end if;
  v_public_quote := public.cbbs_public_get_event_quote(v_token_f);
  reset role;
  if v_public_quote->>'status' <> 'sent' then
    raise exception 'Replacement quote link is not valid';
  end if;

  -- Every newly created quote has a future expiry no later than the D-7 deadline.
  if exists(
    select 1 from public.event_quotes q
    join public.event_enquiries e on e.id=q.enquiry_id
    where q.id in (v_quote,v_conflict_quote,v_decline_quote,v_expiry_quote,v_reissue_quote)
      and q.valid_until > app_private.cbbs_final_payment_deadline(e.event_date)
  ) then
    raise exception 'A quote expiry extends beyond the seven-day final payment deadline';
  end if;

  if has_table_privilege('anon','public.event_quotes','SELECT')
     or has_table_privilege('authenticated','public.event_quotes','SELECT')
     or has_table_privilege('anon','public.event_quote_items','SELECT')
     or has_table_privilege('authenticated','public.event_quote_items','SELECT')
     or has_table_privilege('service_role','app_private.event_quote_acceptance_tokens','SELECT')
     or has_table_privilege('anon','app_private.event_quote_acceptance_tokens','SELECT')
     or has_table_privilege('authenticated','app_private.event_quote_acceptance_tokens','SELECT') then
    raise exception 'Event quote internals have an unexpected direct table privilege';
  end if;
end;
$cbbs_event_quote_lifecycle_tests$;

rollback;
select 'CBBS event quote acceptance and owner-confirmed booking lifecycle tests passed' as result;
