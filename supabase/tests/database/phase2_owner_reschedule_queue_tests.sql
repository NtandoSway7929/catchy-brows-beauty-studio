-- Owner-only reschedule review queue regression tests.
begin;
do $$
declare
  owner_id uuid := '44000000-0000-4000-8000-000000000001';
  customer_auth_id uuid := '44000000-0000-4000-8000-000000000002';
  customer_id uuid;
  appointment_id uuid;
  v_request_id uuid;
  listed_count integer;
  listed_customer text;
begin
  insert into auth.users(id,email,email_confirmed_at) values
    (owner_id,'reschedule-queue-owner@example.invalid',clock_timestamp()),
    (customer_auth_id,'reschedule-queue-customer@example.invalid',clock_timestamp());
  insert into public.user_roles(user_id,role) values
    (owner_id,'owner'),(customer_auth_id,'customer');

  insert into public.customers(auth_user_id,full_name,email,phone)
  values(customer_auth_id,'Queue Customer','reschedule-queue-customer@example.invalid','0000000000')
  returning id into customer_id;

  insert into public.appointments(customer_id,status,requested_start_at,requested_end_at,location_type)
  values(customer_id,'confirmed',clock_timestamp()+interval '10 days',
         clock_timestamp()+interval '10 days 1 hour','studio')
  returning id into appointment_id;

  insert into public.appointment_reschedule_requests(
    appointment_id,customer_id,proposed_start_at,proposed_end_at,customer_message,status
  ) values (
    appointment_id,customer_id,clock_timestamp()+interval '11 days',
    clock_timestamp()+interval '11 days 1 hour','Please change my appointment.','pending'
  ) returning id into v_request_id;

  -- An owner receives the pending request and its associated customer/booking context.
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  set local role authenticated;
  select count(*), max(rows.customer_name)
    into listed_count, listed_customer
  from public.cbbs_owner_list_appointment_reschedule_requests() rows
  where rows.request_id = v_request_id;
  if listed_count <> 1 or listed_customer <> 'Queue Customer' then
    raise exception 'Owner queue omitted the pending request or its customer context';
  end if;
  reset role;

  -- A normal customer must not be able to use the owner queue, including for their own request.
  perform set_config('request.jwt.claim.sub',customer_auth_id::text,true);
  set local role authenticated;
  begin
    perform * from public.cbbs_owner_list_appointment_reschedule_requests();
    raise exception 'Customer unexpectedly accessed the owner reschedule queue';
  exception when insufficient_privilege then null;
  end;
  reset role;
end;
$$;
rollback;
select 'CBBS owner reschedule queue tests passed' as result;
