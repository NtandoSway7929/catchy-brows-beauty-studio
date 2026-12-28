-- Owner notification inbox: access boundary, fixed summaries and read state.
begin;

do $cbbs_owner_notification_inbox_tests$
declare
  v_owner_id uuid := '51000000-0000-4000-8000-000000000001';
  v_non_owner_id uuid := '51000000-0000-4000-8000-000000000002';
  v_request_id uuid;
  v_payment_id uuid;
  v_email_id uuid;
  v_row record;
  v_marked integer;
  v_unread_count bigint;
begin
  insert into auth.users(id,email,email_confirmed_at) values
    (v_owner_id,'inbox-owner@example.invalid',clock_timestamp()),
    (v_non_owner_id,'inbox-customer@example.invalid',clock_timestamp());
  insert into public.user_roles(user_id,role) values(v_owner_id,'owner');

  insert into public.notification_outbox(
    idempotency_key,event_type,recipient_name,recipient_email,channel,payload,purpose
  ) values (
    'inbox-test-appointment-request',
    'appointment.requested',
    'CBBS owner',
    null,
    'internal',
    jsonb_build_object(
      'customer_id','51000000-0000-4000-8000-000000000010',
      'customer_name','Private Customer Name',
      'customer_message','Private customer note must never appear in inbox projection'
    ),
    'transactional'
  ) returning id into v_request_id;

  insert into public.notification_outbox(
    idempotency_key,event_type,recipient_name,channel,payload,purpose
  ) values (
    'inbox-test-late-checkout',
    'payment.checkout_late_success_requires_owner_review',
    'CBBS owner',
    'internal',
    jsonb_build_object('provider_secret_like_value','must not be returned'),
    'transactional'
  ) returning id into v_payment_id;

  insert into public.notification_outbox(
    idempotency_key,event_type,recipient_name,recipient_email,channel,payload,purpose
  ) values (
    'inbox-test-customer-email',
    'appointment.confirmed',
    'Private Customer Name',
    'private.customer@example.invalid',
    'email',
    jsonb_build_object('private','not an owner inbox item'),
    'transactional'
  ) returning id into v_email_id;

  perform set_config('request.jwt.claim.sub',v_owner_id::text,true);
  set local role authenticated;

  select * into v_row
  from public.cbbs_owner_notification_inbox(50,false)
  where notification_id=v_request_id;

  if v_row.title <> 'New appointment request'
     or v_row.severity <> 'info'
     or v_row.read_at is not null
     or v_row.queue_status <> 'pending'
     or v_row.summary not like 'A customer has submitted an appointment request.%' then
    raise exception 'Appointment request was not projected into the owner inbox safely';
  end if;

  select public.cbbs_owner_unread_notification_count() into v_unread_count;
  if v_unread_count <> 2 then
    raise exception 'Owner unread count should include both internal alerts; got %',v_unread_count;
  end if;

  if exists (
    select 1 from public.cbbs_owner_notification_inbox(50,false)
    where notification_id=v_email_id
  ) then
    raise exception 'Customer email outbox row was exposed in the owner inbox';
  end if;

  select * into v_row
  from public.cbbs_owner_notification_inbox(50,false)
  where notification_id=v_payment_id;

  if v_row.title <> 'Late checkout payment requires review'
     or v_row.severity <> 'critical'
     or v_row.summary like '%provider_secret_like_value%' then
    raise exception 'Late checkout alert summary was incorrect or leaked raw payload';
  end if;

  if pg_get_function_result('public.cbbs_owner_notification_inbox(integer,boolean)'::regprocedure)
     like '%recipient_email%'
     or pg_get_function_result('public.cbbs_owner_notification_inbox(integer,boolean)'::regprocedure)
     like '%payload%' then
    raise exception 'Owner inbox RPC result schema includes raw recipient/payload fields';
  end if;

  begin
    perform count(*) from public.notification_outbox;
    raise exception 'Authenticated owner can directly select raw notification outbox';
  exception when insufficient_privilege then null;
  end;

  select * into v_row
  from public.cbbs_owner_mark_notification_read(v_request_id);
  if v_row.notification_id <> v_request_id or v_row.read_at is null then
    raise exception 'Single notification read acknowledgement failed';
  end if;

  select public.cbbs_owner_unread_notification_count() into v_unread_count;
  if v_unread_count <> 1 then
    raise exception 'Single read acknowledgement did not decrement the unread count';
  end if;

  select public.cbbs_owner_mark_all_notifications_read() into v_marked;
  if v_marked <> 1 then
    raise exception 'Mark-all-read should have acknowledged exactly the remaining internal notification; got %',v_marked;
  end if;

  if exists (
    select 1 from public.cbbs_owner_notification_inbox(50,true)
  ) then
    raise exception 'Unread-only inbox returned acknowledged notifications';
  end if;

  select public.cbbs_owner_unread_notification_count() into v_unread_count;
  if v_unread_count <> 0 then
    raise exception 'Mark-all-read did not clear the unread count';
  end if;

  begin
    perform * from public.cbbs_owner_notification_inbox(101,false);
    raise exception 'Excessive inbox limit unexpectedly succeeded';
  exception when invalid_parameter_value then null;
  end;

  begin
    perform * from public.cbbs_owner_mark_notification_read(v_email_id);
    raise exception 'Owner could mark a customer-facing email as an internal inbox item';
  exception when no_data_found then null;
  end;

  reset role;

  set local role authenticated;
  perform set_config('request.jwt.claim.sub',v_non_owner_id::text,true);
  begin
    perform public.cbbs_owner_unread_notification_count();
    raise exception 'Non-owner could read the unread notification count';
  exception when insufficient_privilege then null;
  end;
  begin
    perform * from public.cbbs_owner_notification_inbox(50,false);
    raise exception 'Non-owner could read the owner notification inbox';
  exception when insufficient_privilege then null;
  end;
  begin
    perform * from public.cbbs_owner_mark_notification_read(v_request_id);
    raise exception 'Non-owner could acknowledge an owner notification';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.cbbs_owner_mark_all_notifications_read();
    raise exception 'Non-owner could acknowledge all owner notifications';
  exception when insufficient_privilege then null;
  end;
  reset role;

  if has_table_privilege('authenticated','public.notification_outbox','SELECT')
     or has_table_privilege('authenticated','public.notification_outbox','INSERT')
     or has_table_privilege('authenticated','public.notification_outbox','UPDATE')
     or has_table_privilege('authenticated','public.notification_outbox','DELETE')
     or has_table_privilege('anon','public.notification_outbox','SELECT') then
    raise exception 'API roles retain direct privileges on notification_outbox';
  end if;

  if has_function_privilege('anon','public.cbbs_owner_notification_inbox(integer,boolean)','EXECUTE')
     or has_function_privilege('anon','public.cbbs_owner_mark_notification_read(uuid)','EXECUTE')
     or has_function_privilege('anon','public.cbbs_owner_mark_all_notifications_read()','EXECUTE') then
    raise exception 'Anonymous role can execute owner inbox functions';
  end if;

  if has_function_privilege('authenticated','public.cbbs_owner_notification_inbox(integer,boolean)','EXECUTE') is not true
     or has_function_privilege('authenticated','public.cbbs_owner_mark_notification_read(uuid)','EXECUTE') is not true
     or has_function_privilege('authenticated','public.cbbs_owner_mark_all_notifications_read()','EXECUTE') is not true then
    raise exception 'Authenticated owner RPC grants are missing';
  end if;
end;
$cbbs_owner_notification_inbox_tests$;

rollback;
select 'CBBS owner notification inbox tests passed' as result;
