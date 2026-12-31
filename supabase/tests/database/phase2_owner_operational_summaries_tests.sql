-- Owner daily/weekly summary aggregation, idempotency and privacy tests.
begin;

do $cbbs_owner_operational_summaries_tests$
declare
  v_owner_id uuid := '53000000-0000-4000-8000-000000000001';
  v_customer_id uuid := '53000000-0000-4000-8000-000000000010';
  v_programme_id uuid;
  v_session_id uuid;
  v_daily jsonb;
  v_duplicate jsonb;
  v_weekly jsonb;
  v_row record;
  v_summary_notification_id uuid;
  v_window_start timestamptz;
  v_appointments_before bigint;
  v_customers_before bigint;
  v_training_before bigint;
  v_events_before bigint;
begin
  v_window_start := date_trunc('day', timezone('Africa/Johannesburg', clock_timestamp()))
    at time zone 'Africa/Johannesburg';

  select count(*) into v_appointments_before from public.appointments
  where created_at >= v_window_start and created_at < clock_timestamp();
  select count(*) into v_customers_before from public.customers
  where created_at >= v_window_start and created_at < clock_timestamp();
  select count(*) into v_training_before from public.training_enrolments
  where created_at >= v_window_start and created_at < clock_timestamp();
  select count(*) into v_events_before from public.event_enquiries
  where created_at >= v_window_start and created_at < clock_timestamp();
  insert into auth.users(id,email,email_confirmed_at)
  values (v_owner_id,'summary-owner@example.invalid',clock_timestamp());
  insert into public.user_roles(user_id,role) values (v_owner_id,'owner');

  insert into public.customers(id,full_name,email,created_at)
  values (v_customer_id,'Private Summary Customer','summary-customer@example.invalid',clock_timestamp());

  insert into public.appointments(customer_id,status,requested_start_at,requested_end_at,created_at)
  values (
    v_customer_id,'requested',
    clock_timestamp() + interval '3 days',
    clock_timestamp() + interval '3 days 1 hour',
    clock_timestamp()
  );

  insert into public.training_programmes(name,slug)
  values ('Summary Test Programme','summary-test-programme')
  returning id into v_programme_id;

  insert into public.training_sessions(programme_id,session_name,scheduled_date,starts_at,ends_at,capacity)
  values (
    v_programme_id,'Summary Test Session',
    timezone('Africa/Johannesburg',clock_timestamp())::date + 3,
    clock_timestamp() + interval '3 days',
    clock_timestamp() + interval '3 days 2 hours',
    5
  ) returning id into v_session_id;

  insert into public.training_enrolments(session_id,customer_id,status,seats_requested)
  values(v_session_id,v_customer_id,'requested',2);

  insert into public.event_enquiries(customer_id,event_type,event_date,group_size)
  values (
    v_customer_id,'Summary test event',
    timezone('Africa/Johannesburg',clock_timestamp())::date + 5,
    4
  );

  set local role service_role;
  select public.cbbs_enqueue_owner_operational_summary('daily') into v_daily;
  select public.cbbs_enqueue_owner_operational_summary('daily') into v_duplicate;
  select public.cbbs_enqueue_owner_operational_summary('weekly') into v_weekly;
  reset role;

  if v_daily->>'period' <> 'daily'
     or v_daily->>'created' <> 'true'
     or (v_daily->>'period_start_local') is null then
    raise exception 'Daily summary was not generated with its local date boundary';
  end if;
  if v_duplicate->>'created' <> 'false' then
    raise exception 'A repeated daily invocation created a duplicate summary';
  end if;
  if v_weekly->>'period' <> 'weekly'
     or v_weekly->>'created' <> 'true' then
    raise exception 'Weekly summary was not generated independently';
  end if;

  select id into v_summary_notification_id
  from public.notification_outbox
  where idempotency_key = 'owner-summary:daily:' || (v_daily->>'period_start_local');
  if v_summary_notification_id is null then
    raise exception 'Daily summary was not recorded in the owner inbox';
  end if;

  if (select (payload->>'appointments_created')::bigint
      from public.notification_outbox where id = v_summary_notification_id) <> v_appointments_before + 1
     or (select (payload->>'new_customer_records')::bigint
         from public.notification_outbox where id = v_summary_notification_id) <> v_customers_before + 1
     or (select (payload->>'training_enrolments_received')::bigint
         from public.notification_outbox where id = v_summary_notification_id) <> v_training_before + 1
     or (select (payload->>'event_enquiries_received')::bigint
         from public.notification_outbox where id = v_summary_notification_id) <> v_events_before + 1 then
    raise exception 'Daily activity metrics did not increment each baseline count by one';
  end if;

  if (select channel from public.notification_outbox where id = v_summary_notification_id) <> 'internal' then
    raise exception 'Summary was not recorded as internal-only';
  end if;

  if has_table_privilege('service_role','public.appointment_reschedule_requests','SELECT') is not true then
    raise exception 'Summary service role is missing read access to the operational reschedule queue';
  end if;
  if has_function_privilege('anon','public.cbbs_enqueue_owner_operational_summary(text)','EXECUTE')
     or has_function_privilege('authenticated','public.cbbs_enqueue_owner_operational_summary(text)','EXECUTE') then
    raise exception 'Untrusted API roles can execute the summary enqueue RPC';
  end if;
  if has_function_privilege('service_role','public.cbbs_enqueue_owner_operational_summary(text)','EXECUTE') is not true then
    raise exception 'service_role cannot execute the summary enqueue RPC';
  end if;

  perform set_config('request.jwt.claim.sub',v_owner_id::text,true);
  set local role authenticated;

  select * into v_row
  from public.cbbs_owner_notification_inbox(50,false)
  where notification_id = v_summary_notification_id;

  if v_row.title <> 'Daily studio summary'
     or v_row.summary not like ('%Received: ' || (v_appointments_before + 1)::text || ' appointments%')
     or v_row.summary not like ('%' || (v_customers_before + 1)::text || ' new customer records%')
     or v_row.summary not like ('%' || (v_training_before + 1)::text || ' training enrolments%')
     or v_row.summary not like ('%' || (v_events_before + 1)::text || ' event enquiries%')
     or v_row.summary like '%Private Summary Customer%' then
    raise exception 'Owner summary inbox projection was missing, miscounted or leaked private customer data: %', v_row.summary;
  end if;

  begin
    perform count(*) from public.notification_outbox;
    raise exception 'Authenticated owner can directly read summary payloads';
  exception when insufficient_privilege then null;
  end;

  reset role;

  begin
    perform public.cbbs_enqueue_owner_operational_summary('monthly');
    raise exception 'Unsupported summary period unexpectedly succeeded';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.cbbs_enqueue_owner_operational_summary(null);
    raise exception 'A null summary period unexpectedly succeeded';
  exception when invalid_parameter_value then null;
  end;
end;
$cbbs_owner_operational_summaries_tests$;

rollback;

select 'CBBS owner operational summaries tests passed' as result;
