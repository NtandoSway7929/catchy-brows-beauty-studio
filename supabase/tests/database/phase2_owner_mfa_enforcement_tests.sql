-- Owner administrative authorization must fail closed below Supabase Auth AAL2.
begin;

do $cbbs_owner_mfa_enforcement_tests$
declare
  v_owner_id uuid := '53000000-0000-4000-8000-000000000001';
  v_non_owner_id uuid := '53000000-0000-4000-8000-000000000002';
  v_status jsonb;
  v_visible_owner_rows integer;
begin
  insert into auth.users(id,email,email_confirmed_at) values
    (v_owner_id,'mfa-owner@example.invalid',clock_timestamp()),
    (v_non_owner_id,'mfa-non-owner@example.invalid',clock_timestamp());
  insert into public.user_roles(user_id,role)
  values(v_owner_id,'owner'),(v_non_owner_id,'customer');

  -- A normal first-factor login is recognised as an owner needing MFA,
  -- but it must not expose owner rows or allow any existing owner RPC.
  perform set_config('request.jwt.claim.sub',v_owner_id::text,true);
  perform set_config('request.jwt.claim.aal','aal1',true);
  set local role authenticated;

  v_status := public.cbbs_owner_mfa_status();
  if v_status ->> 'is_owner' <> 'true'
     or v_status ->> 'current_aal' <> 'aal1'
     or v_status ->> 'required_aal' <> 'aal2'
     or v_status ->> 'access_granted' <> 'false' then
    raise exception 'AAL1 owner status did not report MFA as required';
  end if;

  select count(*) into v_visible_owner_rows
  from public.user_roles
  where user_id = v_owner_id;
  if v_visible_owner_rows <> 0 then
    raise exception 'AAL1 owner can read owner role rows';
  end if;

  begin
    perform public.cbbs_owner_notification_inbox(50,false);
    raise exception 'AAL1 owner unexpectedly accessed the owner notification inbox';
  exception when insufficient_privilege then null;
  end;
  reset role;

  -- A JWT without an AAL claim is treated as AAL1, never as an implicit pass.
  perform set_config('request.jwt.claim.aal','__missing__',true);
  set local role authenticated;
  v_status := public.cbbs_owner_mfa_status();
  if v_status ->> 'current_aal' <> 'aal1'
     or v_status ->> 'access_granted' <> 'false' then
    raise exception 'A missing AAL claim did not fail closed to AAL1';
  end if;
  reset role;

  -- Only AAL2 restores owner access.
  perform set_config('request.jwt.claim.aal','aal2',true);
  set local role authenticated;
  v_status := public.cbbs_owner_mfa_status();
  if v_status ->> 'current_aal' <> 'aal2'
     or v_status ->> 'access_granted' <> 'true' then
    raise exception 'AAL2 owner status did not grant owner access';
  end if;

  select count(*) into v_visible_owner_rows
  from public.user_roles
  where user_id = v_owner_id;
  if v_visible_owner_rows <> 1 then
    raise exception 'AAL2 owner cannot read their owner role row';
  end if;

  perform public.cbbs_owner_notification_inbox(50,false);
  reset role;

  -- A signed-in non-owner may inspect only their own minimal status, but AAL2
  -- does not grant studio access unless the database owner role is assigned.
  perform set_config('request.jwt.claim.sub',v_non_owner_id::text,true);
  set local role authenticated;
  v_status := public.cbbs_owner_mfa_status();
  if v_status ->> 'is_owner' <> 'false'
     or v_status ->> 'access_granted' <> 'false' then
    raise exception 'Non-owner self-status exposed owner access';
  end if;
  reset role;

  -- Anonymous clients cannot invoke the onboarding exception.
  set local role anon;
  begin
    perform public.cbbs_owner_mfa_status();
    raise exception 'Anonymous client unexpectedly invoked the owner MFA status RPC';
  exception when insufficient_privilege then null;
  end;
  reset role;
end;
$cbbs_owner_mfa_enforcement_tests$;

rollback;
select 'CBBS owner MFA enforcement tests passed' as result;
