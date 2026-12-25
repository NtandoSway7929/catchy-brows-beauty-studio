-- Verified customer-account linking and customer-scoped appointment read tests.
begin;
do $$
declare
  owner_id uuid := '43000000-0000-4000-8000-000000000001';
  customer_auth_id uuid := '43000000-0000-4000-8000-000000000002';
  other_auth_id uuid := '43000000-0000-4000-8000-000000000003';
  unverified_auth_id uuid := '43000000-0000-4000-8000-000000000004';
  customer_id uuid;
  other_customer_id uuid;
  unverified_customer_id uuid;
  appointment_id uuid;
  other_appointment_id uuid;
  listed_count integer;
  listed_id uuid;
begin
  insert into auth.users(id,email,email_confirmed_at) values
    (owner_id,'account-link-owner@example.invalid',clock_timestamp()),
    (customer_auth_id,'linked-customer@example.invalid',clock_timestamp()),
    (other_auth_id,'other-customer@example.invalid',clock_timestamp()),
    (unverified_auth_id,'unverified-customer@example.invalid',null);
  insert into public.user_roles(user_id,role) values(owner_id,'owner');

  insert into public.customers(full_name,email) values
    ('Linked Customer','linked-customer@example.invalid') returning id into customer_id;
  insert into public.customers(full_name,email) values
    ('Other Customer','other-customer@example.invalid') returning id into other_customer_id;
  insert into public.customers(full_name,email) values
    ('Unverified Customer','unverified-customer@example.invalid') returning id into unverified_customer_id;

  insert into public.appointments(customer_id,status,requested_start_at,requested_end_at)
  values(customer_id,'requested',clock_timestamp()+interval '10 days',clock_timestamp()+interval '10 days 1 hour')
  returning id into appointment_id;
  insert into public.appointments(customer_id,status,requested_start_at,requested_end_at)
  values(other_customer_id,'requested',clock_timestamp()+interval '11 days',clock_timestamp()+interval '11 days 1 hour')
  returning id into other_appointment_id;

  -- Only an owner can link an account, and only after its email is verified and matches.
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  set local role authenticated;
  perform public.cbbs_owner_link_verified_customer_account(customer_id,customer_auth_id);
  perform public.cbbs_owner_link_verified_customer_account(other_customer_id,other_auth_id);

  begin
    perform public.cbbs_owner_link_verified_customer_account(unverified_customer_id,unverified_auth_id);
    raise exception 'Unverified account was unexpectedly linked';
  exception when insufficient_privilege then null;
  end;
  reset role;

  -- A signed-in customer can read only their own appointment rows through the RPC.
  perform set_config('request.jwt.claim.sub',customer_auth_id::text,true);
  set local role authenticated;
  select count(*), (array_agg(rows.appointment_id))[1] into listed_count, listed_id
  from public.cbbs_customer_list_appointments() as rows;
  if listed_count <> 1 or listed_id <> appointment_id then
    raise exception 'Customer appointment RPC returned another customer record or omitted the linked appointment';
  end if;
  reset role;

  if not exists(select 1 from public.audit_events
    where action='customer.account_linked' and entity_id=customer_id) then
    raise exception 'Customer account linking audit event is missing';
  end if;
end;
$$;
rollback;
select 'CBBS customer self-service read tests passed' as result;
