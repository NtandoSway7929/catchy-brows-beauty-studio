-- Owner-only customer audit history projection and access tests.
begin;
do $$
declare
  v_owner_id uuid := '47000000-0000-4000-8000-000000000001';
  v_non_owner_id uuid := '47000000-0000-4000-8000-000000000002';
  v_linked_auth_id uuid := '47000000-0000-4000-8000-000000000003';
  v_customer_id uuid;
  v_event_count integer;
  v_event record;
  v_link_event_id bigint;
  v_profile_event_id bigint;
begin
  insert into auth.users(id,email,email_confirmed_at) values
    (v_owner_id,'audit-owner@example.invalid',clock_timestamp()),
    (v_non_owner_id,'audit-customer@example.invalid',clock_timestamp()),
    (v_linked_auth_id,'linked.audit@example.invalid',clock_timestamp());
  insert into public.user_roles(user_id,role) values(v_owner_id,'owner');
  insert into public.customers(full_name,email,phone,auth_user_id)
  values ('Audit History Customer','linked.audit@example.invalid','082 777 0011',v_linked_auth_id)
  returning id into v_customer_id;

  insert into public.audit_events(actor_user_id,action,entity_type,entity_id,occurred_at,details)
  values (
    v_owner_id,
    'customer.profile_updated',
    'customer',
    v_customer_id,
    clock_timestamp() - interval '2 minutes',
    jsonb_build_object(
      'changed_fields', jsonb_build_array('full_name','email','phone','status','auth_user_id'),
      'previous_status','active',
      'new_status','inactive',
      'email','do-not-return-this@example.invalid',
      'phone','0827770011'
    )
  ) returning id into v_profile_event_id;

  insert into public.audit_events(actor_user_id,action,entity_type,entity_id,occurred_at,details)
  values (
    v_owner_id,
    'customer.account_linked',
    'customer',
    v_customer_id,
    clock_timestamp() - interval '1 minute',
    jsonb_build_object(
      'auth_user_id',v_linked_auth_id,
      'method','owner_verified_email_match',
      'email','do-not-return-this@example.invalid'
    )
  ) returning id into v_link_event_id;

  -- An unrelated customer audit action must not appear in this specific timeline.
  insert into public.audit_events(actor_user_id,action,entity_type,entity_id,details)
  values (v_owner_id,'customer.internal_note_added','customer',v_customer_id,
          jsonb_build_object('note','not part of the allowed timeline'));

  perform set_config('request.jwt.claim.sub',v_owner_id::text,true);
  set local role authenticated;

  select count(*) into v_event_count
  from public.cbbs_owner_customer_audit_history(v_customer_id,50);
  if v_event_count <> 2 then
    raise exception 'Customer audit history returned an unexpected set of events';
  end if;

  select * into v_event
  from public.cbbs_owner_customer_audit_history(v_customer_id,50)
  limit 1;
  if v_event.event_id <> v_link_event_id
     or v_event.event_action <> 'customer.account_linked'
     or v_event.link_method <> 'verified_email_match'
     or cardinality(v_event.changed_fields) <> 0 then
    raise exception 'Customer account-link event projection is incorrect';
  end if;

  select * into v_event
  from public.cbbs_owner_customer_audit_history(v_customer_id,50)
  where event_id = v_profile_event_id;
  if v_event.event_action <> 'customer.profile_updated'
     or not (v_event.changed_fields @> array['full_name','email','phone','status']::text[])
     or 'auth_user_id' = any(v_event.changed_fields)
     or v_event.previous_status <> 'active'
     or v_event.new_status <> 'inactive'
     or v_event.link_method is not null then
    raise exception 'Customer profile audit event projection is incorrect or unsafe';
  end if;

  -- Caller-selected limits are bounded in the database.
  begin
    perform * from public.cbbs_owner_customer_audit_history(v_customer_id,101);
    raise exception 'Excessive customer audit history limit unexpectedly succeeded';
  exception when invalid_parameter_value then null;
  end;

  begin
    perform * from public.cbbs_owner_customer_audit_history('47000000-0000-4000-8000-000000000099',50);
    raise exception 'Unknown customer audit history unexpectedly succeeded';
  exception when no_data_found then null;
  end;

  reset role;

  -- Non-owner authenticated accounts cannot read customer audit history.
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',v_non_owner_id::text,true);
  begin
    perform * from public.cbbs_owner_customer_audit_history(v_customer_id,50);
    raise exception 'Non-owner could read customer audit history';
  exception when insufficient_privilege then null;
  end;
  reset role;

  -- Anonymous callers are rejected at the function privilege boundary.
  set local role anon;
  begin
    perform * from public.cbbs_owner_customer_audit_history(v_customer_id,50);
    raise exception 'Anonymous caller could read customer audit history';
  exception when insufficient_privilege then null;
  end;
  reset role;
end;
$$;
rollback;
select 'CBBS owner customer audit history tests passed' as result;
