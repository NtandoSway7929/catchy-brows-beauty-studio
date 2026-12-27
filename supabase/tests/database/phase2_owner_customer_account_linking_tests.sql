-- Owner-only customer account discovery and verified-email linking tests.
begin;
do $$
declare
  v_owner_id uuid := '44000000-0000-4000-8000-000000000001';
  v_verified_id uuid := '44000000-0000-4000-8000-000000000002';
  v_unverified_id uuid := '44000000-0000-4000-8000-000000000003';
  v_ambiguous_id_one uuid := '44000000-0000-4000-8000-000000000004';
  v_ambiguous_id_two uuid := '44000000-0000-4000-8000-000000000005';
  v_already_linked_id uuid := '44000000-0000-4000-8000-000000000006';
  v_non_owner_id uuid := '44000000-0000-4000-8000-000000000007';
  v_candidate_customer uuid;
  v_unverified_customer uuid;
  v_no_account_customer uuid;
  v_ambiguous_customer uuid;
  v_already_linked_customer uuid;
  v_duplicate_customer uuid;
  v_count integer;
  v_listed_customer uuid;
  v_linked_auth_user uuid;
  v_link_result uuid;
begin
  insert into auth.users(id,email,email_confirmed_at) values
    (v_owner_id,'owner-linking@example.invalid',clock_timestamp()),
    (v_verified_id,'eligible.customer@example.invalid',clock_timestamp()),
    (v_unverified_id,'unverified.customer@example.invalid',null),
    (v_ambiguous_id_one,'ambiguous.customer@example.invalid',clock_timestamp()),
    (v_ambiguous_id_two,'AMBIGUOUS.CUSTOMER@example.invalid',clock_timestamp()),
    (v_already_linked_id,'already.linked@example.invalid',clock_timestamp()),
    (v_non_owner_id,'ordinary.customer@example.invalid',clock_timestamp());

  insert into public.user_roles(user_id,role) values(v_owner_id,'owner');

  insert into public.customers(full_name,email) values
    ('Eligible Customer','eligible.customer@example.invalid')
    returning id into v_candidate_customer;
  insert into public.customers(full_name,email) values
    ('Unverified Customer','unverified.customer@example.invalid')
    returning id into v_unverified_customer;
  insert into public.customers(full_name,email) values
    ('Customer Awaiting Signup','no.account@example.invalid')
    returning id into v_no_account_customer;
  insert into public.customers(full_name,email) values
    ('Ambiguous Customer','ambiguous.customer@example.invalid')
    returning id into v_ambiguous_customer;
  insert into public.customers(full_name,email,auth_user_id) values
    ('Existing Linked Customer','already.linked@example.invalid',v_already_linked_id)
    returning id into v_already_linked_customer;
  insert into public.customers(full_name,email) values
    ('Duplicate Guest Customer','already.linked@example.invalid')
    returning id into v_duplicate_customer;

  -- Owner sees only the one customer record with one unique verified match.
  perform set_config('request.jwt.claim.sub',v_owner_id::text,true);
  set local role authenticated;
  select count(*), (array_agg(p.customer_id))[1]
    into v_count, v_listed_customer
  from public.cbbs_owner_list_customers_pending_account_link() p;
  if v_count <> 1 or v_listed_customer <> v_candidate_customer then
    raise exception 'Owner queue included ineligible customers or omitted the eligible record';
  end if;

  -- The UI passes only the customer ID. The database resolves Auth identity
  -- privately, rechecks email confirmation and uniqueness, and writes an audit event.
  v_link_result := public.cbbs_owner_link_customer_account_by_verified_email(v_candidate_customer);
  if v_link_result <> v_candidate_customer then
    raise exception 'Owner verified-email linking returned an unexpected customer reference';
  end if;
  reset role;

  select auth_user_id into v_linked_auth_user
  from public.customers where id=v_candidate_customer;
  if v_linked_auth_user <> v_verified_id then
    raise exception 'Customer was not linked to the matching verified Auth account';
  end if;
  if not exists (
    select 1 from public.audit_events
    where action='customer.account_linked' and entity_id=v_candidate_customer
  ) then
    raise exception 'Verified-email customer linking did not create its audit record';
  end if;

  -- No verified account or an ambiguous match must never be auto-linked.
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',v_owner_id::text,true);
  begin
    perform public.cbbs_owner_link_customer_account_by_verified_email(v_unverified_customer);
    raise exception 'Unverified email account was unexpectedly linked';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.cbbs_owner_link_customer_account_by_verified_email(v_no_account_customer);
    raise exception 'Customer with no Auth account was unexpectedly linked';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.cbbs_owner_link_customer_account_by_verified_email(v_ambiguous_customer);
    raise exception 'Ambiguous verified email matches were unexpectedly linked';
  exception when unique_violation then null;
  end;
  begin
    perform public.cbbs_owner_link_customer_account_by_verified_email(v_duplicate_customer);
    raise exception 'An Auth account already linked to another customer was unexpectedly linked';
  exception when unique_violation then null;
  end;
  begin
    perform public.cbbs_owner_link_customer_account_by_verified_email(v_candidate_customer);
    raise exception 'An already-linked customer was unexpectedly linked a second time';
  exception when unique_violation then null;
  end;
  reset role;

  -- A signed-in customer does not become an owner by calling the same RPC.
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',v_non_owner_id::text,true);
  begin
    perform * from public.cbbs_owner_list_customers_pending_account_link();
    raise exception 'Non-owner could view the account-linking queue';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.cbbs_owner_link_customer_account_by_verified_email(v_no_account_customer);
    raise exception 'Non-owner could link a customer account';
  exception when insufficient_privilege then null;
  end;
  reset role;

  -- Anonymous visitors cannot call either owner SECURITY DEFINER function.
  set local role anon;
  begin
    perform * from public.cbbs_owner_list_customers_pending_account_link();
    raise exception 'Anonymous visitor could view the account-linking queue';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.cbbs_owner_link_customer_account_by_verified_email(v_no_account_customer);
    raise exception 'Anonymous visitor could link a customer account';
  exception when insufficient_privilege then null;
  end;
  reset role;
end;
$$;
rollback;
select 'CBBS owner customer account-linking tests passed' as result;
