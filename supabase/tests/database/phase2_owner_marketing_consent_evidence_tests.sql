-- Owner-only marketing consent evidence, immutability and privacy tests.
begin;

do $$
declare
  v_owner_id uuid := '49000000-0000-4000-8000-000000000001';
  v_non_owner_id uuid := '49000000-0000-4000-8000-000000000002';
  v_customer_id uuid;
  v_email_only_customer_id uuid;
  v_result record;
  v_event_count integer;
  v_legacy_email timestamptz;
  v_legacy_whatsapp timestamptz;
  v_audit_details jsonb;
begin
  insert into auth.users(id,email,email_confirmed_at) values
    (v_owner_id,'consent-owner@example.invalid',clock_timestamp()),
    (v_non_owner_id,'consent-customer@example.invalid',clock_timestamp());
  insert into public.user_roles(user_id,role) values(v_owner_id,'owner');

  insert into public.customers(
    full_name,email,phone,email_marketing_consent_at,whatsapp_marketing_consent_at
  ) values (
    'Consent Test Customer','consent.customer@example.invalid','082 111 2233',
    clock_timestamp() - interval '1 year',
    clock_timestamp() - interval '1 year'
  ) returning id into v_customer_id;

  insert into public.customers(full_name,email,phone)
  values ('Email Only Customer','email.only@example.invalid',null)
  returning id into v_email_only_customer_id;

  select email_marketing_consent_at,whatsapp_marketing_consent_at
  into v_legacy_email,v_legacy_whatsapp
  from public.customers where id=v_customer_id;

  perform set_config('request.jwt.claim.sub',v_owner_id::text,true);
  set local role authenticated;

  select * into v_result
  from public.cbbs_owner_record_customer_marketing_consent(
    v_customer_id,'email','granted','customer_form','notice-2026-01'
  );
  if v_result.channel <> 'email'
     or v_result.purpose <> 'direct_marketing'
     or v_result.decision <> 'granted'
     or v_result.notice_version <> 'notice-2026-01'
     or v_result.source <> 'customer_form'
     or v_result.recorded_at is null then
    raise exception 'Granted email consent evidence was not recorded correctly';
  end if;

  perform * from public.cbbs_owner_record_customer_marketing_consent(
    v_customer_id,'whatsapp','withdrawn','customer_whatsapp',null
  );
  perform * from public.cbbs_owner_record_customer_marketing_consent(
    v_customer_id,'email','withdrawn','customer_email',null
  );

  select count(*) into v_event_count
  from public.cbbs_owner_customer_consent_history(v_customer_id,50);
  if v_event_count <> 3 then
    raise exception 'Consent history did not return all appended events';
  end if;

  select * into v_result
  from public.cbbs_owner_customer_consent_history(v_customer_id,1);
  if v_result.channel <> 'email' or v_result.decision <> 'withdrawn' then
    raise exception 'Most recent consent history event was not returned first';
  end if;

  begin
    perform * from public.cbbs_owner_record_customer_marketing_consent(
      v_customer_id,'email','granted','customer_form',null
    );
    raise exception 'Granted consent without a notice version unexpectedly succeeded';
  exception when invalid_parameter_value then null;
  end;

  begin
    perform * from public.cbbs_owner_record_customer_marketing_consent(
      v_customer_id,'sms','granted','customer_form','notice-2026-01'
    );
    raise exception 'Unsupported consent channel unexpectedly succeeded';
  exception when invalid_parameter_value then null;
  end;

  begin
    perform * from public.cbbs_owner_record_customer_marketing_consent(
      v_customer_id,'email','granted','unapproved_source','notice-2026-01'
    );
    raise exception 'Unsupported consent source unexpectedly succeeded';
  exception when invalid_parameter_value then null;
  end;

  begin
    perform * from public.cbbs_owner_record_customer_marketing_consent(
      v_email_only_customer_id,'whatsapp','withdrawn','customer_phone',null
    );
    raise exception 'WhatsApp consent was recorded without a phone number';
  exception when invalid_parameter_value then null;
  end;

  begin
    perform * from public.cbbs_owner_customer_consent_history(v_customer_id,101);
    raise exception 'Excessive consent history limit unexpectedly succeeded';
  exception when invalid_parameter_value then null;
  end;

  begin
    perform * from public.cbbs_owner_customer_consent_history(
      '49000000-0000-4000-8000-000000000099',50
    );
    raise exception 'Unknown customer consent history unexpectedly succeeded';
  exception when no_data_found then null;
  end;

  reset role;

  -- The legacy timestamp fields are neither overwritten nor automatically
  -- treated as a verified current grant by the new evidence ledger.
  select email_marketing_consent_at,whatsapp_marketing_consent_at
  into v_result
  from public.customers where id=v_customer_id;
  if v_result.email_marketing_consent_at is distinct from v_legacy_email
     or v_result.whatsapp_marketing_consent_at is distinct from v_legacy_whatsapp then
    raise exception 'Consent ledger modified legacy consent timestamps';
  end if;

  select details into v_audit_details
  from public.audit_events
  where action='customer.marketing_consent_recorded'
    and entity_type='customer' and entity_id=v_customer_id
  order by occurred_at desc,id desc limit 1;
  if v_audit_details ->> 'channel' <> 'email'
     or v_audit_details ->> 'decision' <> 'withdrawn'
     or v_audit_details::text like '%consent.customer@example.invalid%'
     or v_audit_details::text like '%082 111 2233%' then
    raise exception 'Consent audit event is incomplete or contains customer contact data';
  end if;

  -- The ledger is append-only even for the migration owner.
  begin
    update public.customer_consent_events set decision='granted'
    where customer_id=v_customer_id;
    raise exception 'Consent event UPDATE unexpectedly succeeded';
  exception when others then
    if sqlerrm = 'Consent event UPDATE unexpectedly succeeded' then raise; end if;
  end;
  begin
    delete from public.customer_consent_events where customer_id=v_customer_id;
    raise exception 'Consent event DELETE unexpectedly succeeded';
  exception when others then
    if sqlerrm = 'Consent event DELETE unexpectedly succeeded' then raise; end if;
  end;

  -- Non-owner authenticated callers are denied by the owner RPC.
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',v_non_owner_id::text,true);
  begin
    perform * from public.cbbs_owner_customer_consent_history(v_customer_id,50);
    raise exception 'Non-owner could read customer consent history';
  exception when insufficient_privilege then null;
  end;
  begin
    perform * from public.cbbs_owner_record_customer_marketing_consent(
      v_customer_id,'email','withdrawn','customer_email',null
    );
    raise exception 'Non-owner could record customer consent';
  exception when insufficient_privilege then null;
  end;
  reset role;

  -- No direct API-role table read or write path exists.
  if has_table_privilege('authenticated','public.customer_consent_events','SELECT')
     or has_table_privilege('authenticated','public.customer_consent_events','INSERT')
     or has_table_privilege('authenticated','public.customer_consent_events','UPDATE')
     or has_table_privilege('authenticated','public.customer_consent_events','DELETE')
     or has_table_privilege('anon','public.customer_consent_events','SELECT')
     or has_table_privilege('anon','public.customer_consent_events','INSERT') then
    raise exception 'API role has direct privileges on customer_consent_events';
  end if;
  if (select relrowsecurity from pg_class where oid='public.customer_consent_events'::regclass) is not true then
    raise exception 'Customer consent evidence table must have RLS enabled';
  end if;

  set local role anon;
  begin
    perform * from public.cbbs_owner_customer_consent_history(v_customer_id,50);
    raise exception 'Anonymous caller could read customer consent history';
  exception when insufficient_privilege then null;
  end;
  reset role;
end;
$$;

rollback;
select 'CBBS owner marketing consent evidence tests passed' as result;
