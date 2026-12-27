-- Owner-only possible customer match review: matching, limits and access.
begin;

do $$
declare
  v_owner_id uuid := '48000000-0000-4000-8000-000000000001';
  v_non_owner_id uuid := '48000000-0000-4000-8000-000000000002';
  v_base_id uuid;
  v_both_id uuid;
  v_email_id uuid;
  v_phone_id uuid;
  v_unmatched_id uuid;
  v_count integer;
  v_reason text;
begin
  insert into auth.users(id, email, email_confirmed_at) values
    (v_owner_id, 'possible-match-owner@example.invalid', clock_timestamp()),
    (v_non_owner_id, 'possible-match-customer@example.invalid', clock_timestamp());
  insert into public.user_roles(user_id, role) values (v_owner_id, 'owner');

  insert into public.customers(full_name, email, phone)
  values ('Jordan Example', '  Shared@example.invalid  ', '082 555 0101')
  returning id into v_base_id;

  insert into public.customers(full_name, email, phone)
  values ('Jordan Example Guest', 'shared@example.invalid', '(082) 555-0101')
  returning id into v_both_id;

  insert into public.customers(full_name, email, phone)
  values ('Jordan Example Email', 'SHARED@example.invalid', '082 555 0199')
  returning id into v_email_id;

  insert into public.customers(full_name, email, phone)
  values ('Jordan Example Phone', 'phone-only@example.invalid', '082-555-0101')
  returning id into v_phone_id;

  insert into public.customers(full_name, email, phone)
  values ('Jordan Example Similar Name', 'unrelated@example.invalid', '082 555 0102')
  returning id into v_unmatched_id;

  perform set_config('request.jwt.claim.sub', v_owner_id::text, true);
  set local role authenticated;

  select count(*) into v_count
  from public.cbbs_owner_customer_possible_matches(v_base_id, 20);
  if v_count <> 3 then
    raise exception 'Expected three contact-match candidates, received %', v_count;
  end if;

  select match_reason into v_reason
  from public.cbbs_owner_customer_possible_matches(v_base_id, 20)
  where customer_id = v_both_id;
  if v_reason <> 'email_and_phone' then
    raise exception 'Email-and-phone match was not classified correctly';
  end if;

  select match_reason into v_reason
  from public.cbbs_owner_customer_possible_matches(v_base_id, 20)
  where customer_id = v_email_id;
  if v_reason <> 'email' then
    raise exception 'Email-only match was not classified correctly';
  end if;

  select match_reason into v_reason
  from public.cbbs_owner_customer_possible_matches(v_base_id, 20)
  where customer_id = v_phone_id;
  if v_reason <> 'phone' then
    raise exception 'Phone-only match was not classified correctly';
  end if;

  if exists (
    select 1 from public.cbbs_owner_customer_possible_matches(v_base_id, 20)
    where customer_id in (v_base_id, v_unmatched_id)
  ) then
    raise exception 'Possible-match review included the selected record or a name-only/unmatched record';
  end if;

  select count(*) into v_count
  from public.cbbs_owner_customer_possible_matches(v_base_id, 2);
  if v_count <> 2 then
    raise exception 'Possible-match caller limit was not applied';
  end if;

  select count(*) into v_count
  from public.cbbs_owner_customer_possible_matches(v_email_id, 20);
  if v_count < 1 then
    raise exception 'Normalised email match was not discoverable from the other record';
  end if;

  begin
    perform * from public.cbbs_owner_customer_possible_matches(v_base_id, 26);
    raise exception 'Excessive possible-match limit unexpectedly succeeded';
  exception when invalid_parameter_value then null;
  end;

  begin
    perform * from public.cbbs_owner_customer_possible_matches(null, 20);
    raise exception 'Null customer identifier unexpectedly succeeded';
  exception when invalid_parameter_value then null;
  end;

  begin
    perform * from public.cbbs_owner_customer_possible_matches(
      '48000000-0000-4000-8000-000000000099', 20
    );
    raise exception 'Unknown customer identifier unexpectedly succeeded';
  exception when no_data_found then null;
  end;

  reset role;

  set local role authenticated;
  perform set_config('request.jwt.claim.sub', v_non_owner_id::text, true);
  begin
    perform * from public.cbbs_owner_customer_possible_matches(v_base_id, 20);
    raise exception 'Non-owner could read possible customer matches';
  exception when insufficient_privilege then null;
  end;
  reset role;

  set local role anon;
  begin
    perform * from public.cbbs_owner_customer_possible_matches(v_base_id, 20);
    raise exception 'Anonymous caller could read possible customer matches';
  exception when insufficient_privilege then null;
  end;
  reset role;
end;
$$;

rollback;
select 'CBBS owner possible customer match review tests passed' as result;
