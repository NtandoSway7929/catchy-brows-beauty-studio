-- Owner administrative authorization requires an authenticated session and the database owner role.
-- AAL1 password sessions and AAL2 sessions are both accepted for the owner role.
begin;

do $cbbs_owner_access_tests$
declare
  v_owner_id uuid := '53000000-0000-4000-8000-000000000001';
  v_non_owner_id uuid := '53000000-0000-4000-8000-000000000002';
  v_status jsonb;
  v_visible_owner_rows integer;
begin
  insert into auth.users(id,email,email_confirmed_at) values
    (v_owner_id,'owner-password@example.invalid',clock_timestamp()),
    (v_non_owner_id,'non-owner-password@example.invalid',clock_timestamp());
  insert into public.user_roles(user_id,role)
  values(v_owner_id,'owner'),(v_non_owner_id,'customer');

  -- An authenticated password-only owner can read owner-scoped rows and use owner RPCs.
  perform set_config('request.jwt.claim.sub',v_owner_id::text,true);
  perform set_config('request.jwt.claim.aal','aal1',true);
  set local role authenticated;

  v_status := public.cbbs_owner_mfa_status();
  if v_status ->> 'is_owner' <> 'true'
     or v_status ->> 'current_aal' <> 'aal1'
     or v_status ->> 'required_aal' <> 'aal1'
     or v_status ->> 'access_granted' <> 'true' then
    raise exception 'AAL1 owner status did not grant password-authenticated owner access';
  end if;

  select count(*) into v_visible_owner_rows
  from public.user_roles
  where user_id = v_owner_id;
  if v_visible_owner_rows <> 1 then
    raise exception 'AAL1 owner cannot read their owner role row';
  end if;

  perform public.cbbs_owner_notification_inbox(50,false);
  reset role;

  -- A JWT without an AAL claim defaults to AAL1 and remains valid for the owner role.
  perform set_config('request.jwt.claim.aal','__missing__',true);
  set local role authenticated;
  v_status := public.cbbs_owner_mfa_status();
  if v_status ->> 'current_aal' <> 'aal1'
     or v_status ->> 'required_aal' <> 'aal1'
     or v_status ->> 'access_granted' <> 'true' then
    raise exception 'A missing AAL claim did not preserve authenticated owner access';
  end if;
  perform public.cbbs_owner_notification_inbox(50,false);
  reset role;

  -- AAL2 continues to work but is not required.
  perform set_config('request.jwt.claim.aal','aal2',true);
  set local role authenticated;
  v_status := public.cbbs_owner_mfa_status();
  if v_status ->> 'current_aal' <> 'aal2'
     or v_status ->> 'required_aal' <> 'aal1'
     or v_status ->> 'access_granted' <> 'true' then
    raise exception 'AAL2 owner status unexpectedly lost owner access';
  end if;
  perform public.cbbs_owner_notification_inbox(50,false);
  reset role;

  -- A signed-in non-owner is denied even with AAL2.
  perform set_config('request.jwt.claim.sub',v_non_owner_id::text,true);
  set local role authenticated;
  v_status := public.cbbs_owner_mfa_status();
  if v_status ->> 'is_owner' <> 'false'
     or v_status ->> 'access_granted' <> 'false' then
    raise exception 'Non-owner account gained studio access';
  end if;
  reset role;

  -- Anonymous clients cannot invoke the owner status RPC.
  set local role anon;
  begin
    perform public.cbbs_owner_mfa_status();
    raise exception 'Anonymous client unexpectedly invoked the owner access status RPC';
  exception when insufficient_privilege then null;
  end;
  reset role;
end;
$cbbs_owner_access_tests$;

rollback;
select 'CBBS owner access tests passed' as result;
