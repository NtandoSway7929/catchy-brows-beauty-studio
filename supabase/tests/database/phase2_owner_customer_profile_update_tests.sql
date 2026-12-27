-- Owner-only customer profile editing, validation and audit tests.
begin;
do $$
declare
  v_owner_id uuid := '46000000-0000-4000-8000-000000000001';
  v_linked_auth_id uuid := '46000000-0000-4000-8000-000000000002';
  v_non_owner_id uuid := '46000000-0000-4000-8000-000000000003';
  v_guest_customer uuid;
  v_linked_customer uuid;
  v_result record;
  v_details jsonb;
  v_initial_transactional boolean;
  v_initial_email_consent timestamptz;
  v_initial_whatsapp_consent timestamptz;
  v_post_transactional boolean;
  v_post_email_consent timestamptz;
  v_post_whatsapp_consent timestamptz;
begin
  insert into auth.users(id,email,email_confirmed_at) values
    (v_owner_id,'profile-owner@example.invalid',clock_timestamp()),
    (v_linked_auth_id,'linked.profile@example.invalid',clock_timestamp()),
    (v_non_owner_id,'profile-customer@example.invalid',clock_timestamp());
  insert into public.user_roles(user_id,role) values(v_owner_id,'owner');
  insert into public.customers(
    full_name,email,phone,email_transactional_enabled,
    email_marketing_consent_at,whatsapp_marketing_consent_at
  ) values (
    'Profile Guest','old.profile@example.invalid','082 555 0101',false,
    clock_timestamp(),clock_timestamp()
  ) returning id into v_guest_customer;
  insert into public.customers(full_name,email,phone,auth_user_id)
  values ('Linked Profile','linked.profile@example.invalid','083 555 0102',v_linked_auth_id)
  returning id into v_linked_customer;

  select email_transactional_enabled,email_marketing_consent_at,whatsapp_marketing_consent_at
    into v_initial_transactional,v_initial_email_consent,v_initial_whatsapp_consent
  from public.customers where id=v_guest_customer;

  perform set_config('request.jwt.claim.sub',v_owner_id::text,true);
  set local role authenticated;
  select * into v_result from public.cbbs_owner_update_customer_profile(
    v_guest_customer,'Updated Profile Guest','updated.profile@example.invalid',
    '+27 (82) 555-0101','inactive'
  );
  if v_result.customer_id <> v_guest_customer
     or v_result.full_name <> 'Updated Profile Guest'
     or v_result.email <> 'updated.profile@example.invalid'
     or v_result.phone <> '+27 (82) 555-0101'
     or v_result.customer_status <> 'inactive'
     or v_result.account_linked is not false then
    raise exception 'Owner customer profile update returned incorrect values';
  end if;
  reset role;

  -- Consent preferences and consent timestamps are never changed by this RPC.
  select email_transactional_enabled,email_marketing_consent_at,whatsapp_marketing_consent_at
    into v_post_transactional,v_post_email_consent,v_post_whatsapp_consent
  from public.customers where id=v_guest_customer;
  if v_post_transactional is distinct from v_initial_transactional
     or v_post_email_consent is distinct from v_initial_email_consent
     or v_post_whatsapp_consent is distinct from v_initial_whatsapp_consent then
    raise exception 'Customer profile update changed communication consent settings';
  end if;

  set local role authenticated;
  select * into v_result from public.cbbs_owner_update_customer_profile(
    v_linked_customer,'Linked Profile Updated','linked.profile@example.invalid',
    '083 555 0199','archived'
  );
  if v_result.customer_status <> 'archived'
     or v_result.account_linked is not true
     or v_result.email <> 'linked.profile@example.invalid' then
    raise exception 'Linked customer profile update returned incorrect values';
  end if;

  begin
    perform * from public.cbbs_owner_update_customer_profile(
      v_linked_customer,'Linked Profile Updated','different.email@example.invalid',
      '083 555 0199','archived'
    );
    raise exception 'Linked customer email change unexpectedly succeeded';
  exception when invalid_parameter_value then null;
  end;

  begin
    perform * from public.cbbs_owner_update_customer_profile(
      v_guest_customer,'X','updated.profile@example.invalid','0825550101','active'
    );
    raise exception 'Too-short customer name unexpectedly succeeded';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform * from public.cbbs_owner_update_customer_profile(
      v_guest_customer,'Valid Name','invalid-email','0825550101','active'
    );
    raise exception 'Invalid customer email unexpectedly succeeded';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform * from public.cbbs_owner_update_customer_profile(
      v_guest_customer,'Valid Name','valid@example.invalid','phone-number','active'
    );
    raise exception 'Invalid customer phone unexpectedly succeeded';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform * from public.cbbs_owner_update_customer_profile(
      v_guest_customer,'Valid Name',null,null,'active'
    );
    raise exception 'A customer without any contact method unexpectedly succeeded';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform * from public.cbbs_owner_update_customer_profile(
      v_guest_customer,'Valid Name','valid@example.invalid','0825550101','deleted'
    );
    raise exception 'Unsupported customer status unexpectedly succeeded';
  exception when invalid_parameter_value then null;
  end;
  reset role;

  select details into v_details
  from public.audit_events
  where action='customer.profile_updated' and entity_type='customer'
    and entity_id=v_guest_customer
  order by occurred_at desc limit 1;
  if v_details is null
     or not ((v_details -> 'changed_fields') @> '["full_name","email","phone","status"]'::jsonb)
     or v_details ->> 'previous_status' is distinct from 'active'
     or v_details ->> 'new_status' is distinct from 'inactive' then
    raise exception 'Customer profile update audit record is incomplete';
  end if;
  if v_details::text like '%updated.profile@example.invalid%'
     or v_details::text like '%082 555 0101%' then
    raise exception 'Customer profile audit record duplicated personal contact information';
  end if;

  set local role authenticated;
  perform set_config('request.jwt.claim.sub',v_non_owner_id::text,true);
  begin
    perform * from public.cbbs_owner_update_customer_profile(
      v_guest_customer,'Forbidden Change','updated.profile@example.invalid','0825550101','active'
    );
    raise exception 'Non-owner could update a customer profile';
  exception when insufficient_privilege then null;
  end;
  reset role;

  set local role anon;
  begin
    perform * from public.cbbs_owner_update_customer_profile(
      v_guest_customer,'Forbidden Change','updated.profile@example.invalid','0825550101','active'
    );
    raise exception 'Anonymous caller could update a customer profile';
  exception when insufficient_privilege then null;
  end;
  reset role;
end;
$$;
rollback;
select 'CBBS owner customer profile update tests passed' as result;
