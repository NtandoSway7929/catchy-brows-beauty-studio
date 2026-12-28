-- Owner training workspace: projection, capacity metrics, enrolment details and access.
begin;

do $cbbs_owner_training_workspace_tests$
declare
  v_owner_id uuid := '56000000-0000-4000-8000-000000000001';
  v_non_owner_id uuid := '56000000-0000-4000-8000-000000000002';
  v_customer_id uuid := '56000000-0000-4000-8000-000000000010';
  v_programme_id uuid := '56000000-0000-4000-8000-000000000020';
  v_session_id uuid := '56000000-0000-4000-8000-000000000021';
  v_confirmed_id uuid;
  v_missing_allocation_id uuid;
  v_pending_id uuid;
  v_from date;
  v_to date;
  v_result jsonb;
  v_session jsonb;
  v_enrolment jsonb;
begin
  v_from := timezone('Africa/Johannesburg', now())::date + 20;
  v_to := v_from + 30;

  insert into auth.users(id,email,email_confirmed_at) values
    (v_owner_id,'training-workspace-owner@example.invalid',clock_timestamp()),
    (v_non_owner_id,'training-workspace-non-owner@example.invalid',clock_timestamp());
  insert into public.user_roles(user_id,role) values(v_owner_id,'owner');
  insert into public.customers(id,full_name,email,phone)
  values(v_customer_id,'Training Workspace Customer','private-training-email@example.invalid','+27829998877');

  insert into public.training_programmes(
    id,slug,name,description,requirements,materials_description,
    includes_starter_kit,certificate_available,fee_amount,is_published,is_active
  ) values (
    v_programme_id,'training-workspace-test','Training Workspace Programme',
    'Programme description','Prerequisites','Materials included',true,true,1200,true,true
  );

  insert into public.training_sessions(
    id,programme_id,session_name,scheduled_date,starts_at,ends_at,capacity,fee_amount,status
  ) values (
    v_session_id,v_programme_id,'Practical session',v_from,
    v_from::timestamp at time zone 'Africa/Johannesburg' + interval '9 hours',
    v_from::timestamp at time zone 'Africa/Johannesburg' + interval '13 hours',
    5,null,'scheduled'
  );

  insert into public.training_enrolments(session_id,customer_id,status,seats_requested,customer_message,confirmed_at)
  values(v_session_id,v_customer_id,'confirmed',2,'Confirmed student request',clock_timestamp())
  returning id into v_confirmed_id;
  insert into public.calendar_allocations(training_enrolment_id,starts_at,ends_at,units,status)
  select v_confirmed_id,starts_at,ends_at,2,'reserved'
  from public.training_sessions where id=v_session_id;

  insert into public.training_enrolments(session_id,customer_id,status,seats_requested)
  values(v_session_id,v_customer_id,'confirmed',1)
  returning id into v_missing_allocation_id;

  insert into public.training_enrolments(session_id,customer_id,status,seats_requested,customer_message)
  values(v_session_id,v_customer_id,'requested',1,'Please confirm available kit options')
  returning id into v_pending_id;

  set local role authenticated;
  perform set_config('request.jwt.claim.sub',v_owner_id::text,true);
  v_result := public.cbbs_owner_training_workspace(v_from,v_to);

  if jsonb_array_length(v_result->'programmes') <> 1
     or jsonb_array_length(v_result->'sessions') <> 1
     or jsonb_array_length(v_result->'enrolments') <> 3 then
    raise exception 'Training workspace did not return all expected programmes, sessions and enrolments';
  end if;

  select value into v_session
  from jsonb_array_elements(v_result->'sessions')
  where value->>'session_id' = v_session_id::text;
  if v_session is null
     or v_session->>'programme_name' <> 'Training Workspace Programme'
     or (v_session->>'confirmed_seats')::integer <> 3
     or (v_session->>'reserved_seats')::integer <> 2
     or (v_session->>'pending_enrolments')::integer <> 1
     or (v_session->>'missing_allocations')::integer <> 1
     or (v_session->>'effective_fee_amount')::numeric <> 1200 then
    raise exception 'Training session capacity or missing-allocation metrics are incorrect';
  end if;

  select value into v_enrolment
  from jsonb_array_elements(v_result->'enrolments')
  where value->>'enrolment_id' = v_pending_id::text;
  if v_enrolment is null
     or v_enrolment->>'customer_name' <> 'Training Workspace Customer'
     or v_enrolment->>'status' <> 'requested'
     or (v_enrolment->>'seats_requested')::integer <> 1
     or v_enrolment->>'customer_message' <> 'Please confirm available kit options'
     or v_enrolment->>'has_active_allocation' <> 'false' then
    raise exception 'Pending training enrolment owner-review details are incorrect';
  end if;

  select value into v_enrolment
  from jsonb_array_elements(v_result->'enrolments')
  where value->>'enrolment_id' = v_confirmed_id::text;
  if v_enrolment->>'has_active_allocation' <> 'true' then
    raise exception 'Confirmed enrolment active allocation indicator is incorrect';
  end if;

  if v_result::text like '%private-training-email@example.invalid%'
     or v_result::text like '%+27829998877%'
     or v_result::text like '%payment_obligation%'
     or v_result::text like '%provider_transaction_reference%' then
    raise exception 'Training workspace exposes customer contact or payment transaction information';
  end if;

  begin
    perform public.cbbs_owner_training_workspace(v_from,v_from);
    raise exception 'Empty training workspace date range unexpectedly succeeded';
  exception when invalid_parameter_value then null;
  end;

  begin
    perform public.cbbs_owner_training_workspace(v_from,v_from+367);
    raise exception 'Training workspace range beyond 366 days unexpectedly succeeded';
  exception when invalid_parameter_value then null;
  end;

  reset role;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',v_non_owner_id::text,true);
  begin
    perform public.cbbs_owner_training_workspace(v_from,v_to);
    raise exception 'Non-owner unexpectedly read the training workspace';
  exception when insufficient_privilege then null;
  end;

  reset role;
  if has_function_privilege('anon','public.cbbs_owner_training_workspace(date,date)','EXECUTE') then
    raise exception 'Anonymous role unexpectedly has execute privilege on training workspace';
  end if;
end;
$cbbs_owner_training_workspace_tests$;

rollback;
select 'CBBS owner training workspace tests passed' as result;
