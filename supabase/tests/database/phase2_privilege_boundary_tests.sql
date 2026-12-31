-- Effective schema and function privilege regression checks.
-- Run as postgres after all CBBS migrations have been applied.

do $$
declare
  v_function text;
  v_object record;
  v_internal_functions text[] := array[
    'app_private.set_updated_at()',
    'app_private.prevent_audit_mutation()',
    'app_private.enforce_payment_allocation_limits()',
    'app_private.prevent_payment_allocation_mutation()',
    'app_private.protect_allocated_payment_transaction()',
    'app_private.protect_allocated_payment_obligation()',
    'app_private.cbbs_final_payment_deadline(date)',
    'app_private.cbbs_direct_marketing_delivery_allowed(uuid,text,text,text)',
    'app_private.lock_calendar_interval(timestamp with time zone,timestamp with time zone)',
    'public.cbbs_owner_link_verified_customer_account(uuid,uuid)',
    'public.rls_auto_enable()'
  ];
  v_owner_rpcs text[] := array[
    'public.cbbs_owner_confirm_appointment(uuid)',
    'public.cbbs_owner_set_appointment_schedule(uuid,timestamp with time zone,timestamp with time zone)',
    'public.cbbs_owner_confirm_training_enrolment(uuid)',
    'public.cbbs_owner_decline_appointment(uuid,text)',
    'public.cbbs_owner_decline_training_enrolment(uuid,text)',
    'public.cbbs_owner_complete_booking(text,uuid)',
    'public.cbbs_owner_create_calendar_block(text,text,timestamp with time zone,timestamp with time zone)',
    'public.cbbs_owner_update_calendar_block(uuid,text,text,timestamp with time zone,timestamp with time zone,boolean)',
    'public.cbbs_owner_create_training_programme(text,text,text,text,text,boolean,boolean,numeric,boolean,boolean)',
    'public.cbbs_owner_update_training_programme(uuid,text,text,text,text,text,boolean,boolean,numeric,boolean,boolean)',
    'public.cbbs_owner_create_training_session(uuid,text,date,timestamp with time zone,timestamp with time zone,integer,numeric,text)',
    'public.cbbs_owner_update_training_session(uuid,text,date,timestamp with time zone,timestamp with time zone,integer,numeric,text)',
    'public.cbbs_customer_request_appointment_reschedule(uuid,timestamp with time zone,timestamp with time zone,text)',
    'public.cbbs_owner_review_appointment_reschedule(uuid,text,text)',
    'public.cbbs_owner_list_appointment_reschedule_requests()',
    'public.cbbs_owner_update_customer_profile(uuid,text,text,text,text)',
    'public.cbbs_owner_customer_audit_history(uuid,integer)',
    'public.cbbs_owner_customer_possible_matches(uuid,integer)',
    'public.cbbs_owner_record_customer_marketing_consent(uuid,text,text,text,text)',
    'public.cbbs_owner_customer_consent_history(uuid,integer)',
    'public.cbbs_owner_notification_inbox(integer,boolean)',
    'public.cbbs_owner_unread_notification_count()',
    'public.cbbs_owner_operational_dashboard_summary()',
    'public.cbbs_owner_studio_overview()',
    'public.cbbs_owner_upcoming_confirmed_appointments(integer,integer)',
    'public.cbbs_owner_week_calendar(date)',
    'public.cbbs_owner_list_calendar_blocks(timestamp with time zone,timestamp with time zone,integer,integer)',
    'public.cbbs_owner_training_workspace(date,date)',
    'public.cbbs_owner_event_enquiry_workspace(integer)',
    'public.cbbs_owner_create_event_quote(uuid,jsonb,numeric,timestamp with time zone,text,text)',
    'public.cbbs_owner_reissue_event_quote_link(uuid,text)',
    'public.cbbs_owner_confirm_event_booking(uuid,timestamp with time zone,timestamp with time zone)',
    'public.cbbs_owner_set_event_enquiry_status(uuid,text,text)',
    'public.cbbs_owner_mark_notification_read(uuid)',
    'public.cbbs_owner_mark_all_notifications_read()',
    'public.cbbs_owner_notification_backlog(integer)',
    'public.cbbs_owner_expire_notification_backlog(uuid[],text)',
    'public.cbbs_owner_start_notification_channel_review(text)',
    'public.cbbs_owner_notification_channel_review(text,integer,timestamp with time zone,uuid)',
    'public.cbbs_owner_decide_notification_channel_backlog(text,uuid[],text,text)',
    'public.cbbs_owner_approve_notification_channel(text,text)',
    'public.cbbs_owner_mfa_status()'
  ];
  v_restricted_owner_functions text[] := array[
    'public.cbbs_owner_allocate_verified_checkout(uuid,numeric)',
    'public.cbbs_owner_delete_calendar_block(uuid)',
    'public.cbbs_owner_link_verified_customer_account(uuid,uuid)',
    'public.cbbs_owner_resolve_late_checkout(uuid)'
  ];
begin
  -- Verify default function ACLs for the migration owner, not just the
  -- functions that happen to exist in this migration today.
  execute 'create function public.__cbbs_default_acl_probe() returns integer language sql as ''select 1''';
  execute 'create function app_private.__cbbs_default_acl_probe() returns integer language sql as ''select 1''';

  if has_function_privilege('anon', 'public.__cbbs_default_acl_probe()', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.__cbbs_default_acl_probe()', 'EXECUTE') then
    raise exception 'Future public functions must not inherit API/PUBLIC EXECUTE';
  end if;
  if has_function_privilege('anon', 'app_private.__cbbs_default_acl_probe()', 'EXECUTE')
     or has_function_privilege('authenticated', 'app_private.__cbbs_default_acl_probe()', 'EXECUTE') then
    raise exception 'Future app_private functions must not inherit API/PUBLIC EXECUTE';
  end if;

  drop function public.__cbbs_default_acl_probe();
  drop function app_private.__cbbs_default_acl_probe();

  if has_schema_privilege('anon', 'app_private', 'USAGE') then
    raise exception 'anon must not have USAGE on app_private';
  end if;
  if has_schema_privilege('authenticated', 'app_private', 'USAGE') is not true then
    raise exception 'authenticated must have USAGE on app_private for RLS owner checks';
  end if;
  if has_schema_privilege('anon', 'app_private', 'CREATE')
     or has_schema_privilege('authenticated', 'app_private', 'CREATE') then
    raise exception 'API roles must not be able to create objects in app_private';
  end if;

  if has_schema_privilege('anon', 'public', 'CREATE')
     or has_schema_privilege('authenticated', 'public', 'CREATE') then
    raise exception 'API roles must not be able to create objects in public';
  end if;

  -- Every exposed base table must enable RLS, including tables added by
  -- future migrations. The current allowlist alone would miss a new table.
  for v_object in
    select c.oid, format('%I.%I', n.nspname, c.relname) as object_name
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p')
  loop
    if not (select relrowsecurity from pg_class where oid = v_object.oid) then
      raise exception 'Public table % does not have row-level security enabled', v_object.object_name;
    end if;
  end loop;

  -- PostgreSQL views execute with the view owner's permissions by default.
  -- Any exposed public view must opt into invoker permissions so base-table
  -- RLS remains effective for the calling API role.
  for v_object in
    select c.oid, format('%I.%I', n.nspname, c.relname) as object_name,
      c.reloptions
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'v'
  loop
    if not coalesce(v_object.reloptions @> array['security_invoker=true'], false) then
      raise exception 'Public view % must use security_invoker=true', v_object.object_name;
    end if;
  end loop;

  -- Anonymous access is read-only across the entire application schema.
  for v_object in
    select c.oid, format('%I.%I', n.nspname, c.relname) as object_name
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm', 'f')
  loop
    if has_table_privilege('anon', v_object.oid, 'INSERT')
       or has_table_privilege('anon', v_object.oid, 'UPDATE')
       or has_table_privilege('anon', v_object.oid, 'DELETE')
       or has_table_privilege('anon', v_object.oid, 'TRUNCATE')
       or has_table_privilege('anon', v_object.oid, 'REFERENCES')
       or has_table_privilege('anon', v_object.oid, 'TRIGGER') then
      raise exception 'anon has unexpected write/DDL-related privilege on %', v_object.object_name;
    end if;
  end loop;

  -- Anonymous users may read only the deliberately public service catalogue.
  for v_object in
    select c.oid, format('%I.%I', n.nspname, c.relname) as object_name
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm', 'f')
      and c.relname not in (
        'service_categories','services','service_price_versions',
        'service_addons','service_addon_price_versions'
      )
  loop
    if has_table_privilege('anon', v_object.oid, 'SELECT') then
      raise exception 'anon has unexpected SELECT privilege on non-public table/view %', v_object.object_name;
    end if;
  end loop;

  -- API roles must not consume or alter internal identity sequences directly.
  for v_object in
    select c.oid, format('%I.%I', n.nspname, c.relname) as object_name
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'S'
  loop
    if has_sequence_privilege('anon', v_object.oid, 'USAGE')
       or has_sequence_privilege('anon', v_object.oid, 'SELECT')
       or has_sequence_privilege('anon', v_object.oid, 'UPDATE')
       or has_sequence_privilege('authenticated', v_object.oid, 'USAGE')
       or has_sequence_privilege('authenticated', v_object.oid, 'SELECT')
       or has_sequence_privilege('authenticated', v_object.oid, 'UPDATE') then
      raise exception 'API role has unexpected direct sequence privilege on %', v_object.object_name;
    end if;
  end loop;

  if has_function_privilege('anon', 'app_private.is_owner_identity()', 'EXECUTE')
     or has_function_privilege('authenticated', 'app_private.is_owner_identity()', 'EXECUTE')
     or has_function_privilege('service_role', 'app_private.is_owner_identity()', 'EXECUTE') then
    raise exception 'Internal owner identity predicate must not be executable by API/service roles';
  end if;

  if has_function_privilege('anon', 'app_private.is_owner()', 'EXECUTE') then
    raise exception 'anon must not execute app_private.is_owner()';
  end if;

  -- SECURITY DEFINER routines must pin name resolution to pg_catalog.
  for v_object in
    select p.oid, format('%I.%I(%s)', n.nspname, p.proname,
      pg_get_function_identity_arguments(p.oid)) as function_name,
      p.proconfig
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'app_private')
      and p.prosecdef
  loop
    if not coalesce(v_object.proconfig @> array['search_path=pg_catalog'], false) then
      raise exception 'SECURITY DEFINER function % does not pin search_path to pg_catalog', v_object.function_name;
    end if;
  end loop;
  if has_function_privilege('authenticated', 'app_private.is_owner()', 'EXECUTE') is not true then
    raise exception 'authenticated must execute app_private.is_owner() for RLS';
  end if;

  -- No SECURITY DEFINER routine may inherit broad API execution through
  -- PostgreSQL's default PUBLIC EXECUTE grant. This catches future functions
  -- even when their names are not added to the explicit internal-function list.
  for v_object in
    select p.oid, format('%I.%I(%s)', n.nspname, p.proname,
      pg_get_function_identity_arguments(p.oid)) as function_name
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'app_private')
      and p.prosecdef
  loop
    if has_function_privilege('anon', v_object.oid, 'EXECUTE') then
      raise exception 'SECURITY DEFINER function % is executable by anon (including inherited PUBLIC grants)',
        v_object.function_name;
    end if;
  end loop;

  foreach v_function in array v_internal_functions loop
    if has_function_privilege('anon', v_function, 'EXECUTE')
       or has_function_privilege('authenticated', v_function, 'EXECUTE') then
      raise exception 'API role unexpectedly has EXECUTE on internal function %', v_function;
    end if;
  end loop;

  foreach v_function in array v_restricted_owner_functions loop
    if has_function_privilege('anon', v_function, 'EXECUTE')
       or has_function_privilege('authenticated', v_function, 'EXECUTE') then
      raise exception 'Unrouted owner function must not be directly executable by browser roles: %', v_function;
    end if;
    if has_function_privilege('postgres', v_function, 'EXECUTE') is not true then
      raise exception 'Database-owner execution must remain available for restricted owner function %', v_function;
    end if;
  end loop;

  foreach v_function in array v_owner_rpcs loop
    if has_function_privilege('anon', v_function, 'EXECUTE') then
      raise exception 'anon unexpectedly has EXECUTE on owner RPC %', v_function;
    end if;
    if has_function_privilege('authenticated', v_function, 'EXECUTE') is not true then
      raise exception 'authenticated is missing EXECUTE on owner RPC %', v_function;
    end if;
  end loop;

  -- Authenticated execution of SECURITY DEFINER functions is an explicit
  -- allowlist: the owner predicate (needed by RLS) and the owner RPCs above.
  -- New privileged functions must be deliberately reviewed and added here.
  for v_object in
    select p.oid, format('%I.%I(%s)', n.nspname, p.proname,
      pg_get_function_identity_arguments(p.oid)) as function_name
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'app_private')
      and p.prosecdef
  loop
    if has_function_privilege('authenticated', v_object.oid, 'EXECUTE')
       and v_object.oid <> 'app_private.is_owner()'::regprocedure
       and v_object.oid <> all (array[
         'public.cbbs_owner_confirm_appointment(uuid)',
    'public.cbbs_owner_set_appointment_schedule(uuid,timestamp with time zone,timestamp with time zone)'::regprocedure,
         'public.cbbs_owner_confirm_training_enrolment(uuid)'::regprocedure,
         'public.cbbs_owner_decline_appointment(uuid,text)'::regprocedure,
         'public.cbbs_owner_decline_training_enrolment(uuid,text)'::regprocedure,
         'public.cbbs_owner_complete_booking(text,uuid)'::regprocedure,
         'public.cbbs_owner_create_calendar_block(text,text,timestamp with time zone,timestamp with time zone)'::regprocedure,
         'public.cbbs_owner_update_calendar_block(uuid,text,text,timestamp with time zone,timestamp with time zone,boolean)'::regprocedure,
         'public.cbbs_owner_create_training_programme(text,text,text,text,text,boolean,boolean,numeric,boolean,boolean)'::regprocedure,
         'public.cbbs_owner_update_training_programme(uuid,text,text,text,text,text,boolean,boolean,numeric,boolean,boolean)'::regprocedure,
         'public.cbbs_owner_create_training_session(uuid,text,date,timestamp with time zone,timestamp with time zone,integer,numeric,text)'::regprocedure,
         'public.cbbs_owner_update_training_session(uuid,text,date,timestamp with time zone,timestamp with time zone,integer,numeric,text)'::regprocedure,
         'public.cbbs_customer_request_appointment_reschedule(uuid,timestamp with time zone,timestamp with time zone,text)'::regprocedure,
         'public.cbbs_owner_review_appointment_reschedule(uuid,text,text)',
    'public.cbbs_owner_list_appointment_reschedule_requests()'::regprocedure,
         'public.cbbs_owner_list_customers_pending_account_link()'::regprocedure,
         'public.cbbs_owner_link_customer_account_by_verified_email(uuid)'::regprocedure,
         'public.cbbs_owner_search_customers(text,integer)'::regprocedure,
         'public.cbbs_owner_customer_appointment_history(uuid,integer)'::regprocedure,
         'public.cbbs_owner_update_customer_profile(uuid,text,text,text,text)'::regprocedure,
         'public.cbbs_owner_customer_audit_history(uuid,integer)'::regprocedure,
         'public.cbbs_owner_customer_possible_matches(uuid,integer)'::regprocedure,
          'public.cbbs_owner_record_customer_marketing_consent(uuid,text,text,text,text)'::regprocedure,
          'public.cbbs_owner_customer_consent_history(uuid,integer)'::regprocedure,
          'public.cbbs_owner_notification_inbox(integer,boolean)'::regprocedure,
          'public.cbbs_owner_unread_notification_count()'::regprocedure,
          'public.cbbs_owner_operational_dashboard_summary()'::regprocedure,
          'public.cbbs_owner_upcoming_confirmed_appointments(integer,integer)'::regprocedure,
          'public.cbbs_owner_week_calendar(date)'::regprocedure,
          'public.cbbs_owner_list_calendar_blocks(timestamp with time zone,timestamp with time zone,integer,integer)'::regprocedure,
          'public.cbbs_owner_training_workspace(date,date)'::regprocedure,
          'public.cbbs_owner_event_enquiry_workspace(integer)'::regprocedure,
          'public.cbbs_owner_create_event_quote(uuid,jsonb,numeric,timestamp with time zone,text,text)'::regprocedure,
          'public.cbbs_owner_reissue_event_quote_link(uuid,text)'::regprocedure,
          'public.cbbs_owner_confirm_event_booking(uuid,timestamp with time zone,timestamp with time zone)'::regprocedure,
          'public.cbbs_owner_set_event_enquiry_status(uuid,text,text)'::regprocedure,
          'public.cbbs_owner_mark_notification_read(uuid)'::regprocedure,
          'public.cbbs_owner_mark_all_notifications_read()'::regprocedure,
          'public.cbbs_owner_notification_backlog(integer)'::regprocedure,
          'public.cbbs_owner_expire_notification_backlog(uuid[],text)'::regprocedure,
          'public.cbbs_owner_start_notification_channel_review(text)'::regprocedure,
          'public.cbbs_owner_notification_channel_review(text,integer,timestamp with time zone,uuid)'::regprocedure,
          'public.cbbs_owner_decide_notification_channel_backlog(text,uuid[],text,text)'::regprocedure,
          'public.cbbs_owner_approve_notification_channel(text,text)'::regprocedure,
          'public.cbbs_owner_mfa_status()'::regprocedure,
         'public.cbbs_customer_list_appointments()'::regprocedure,
         'public.cbbs_customer_loyalty_summary()'::regprocedure,
         'public.cbbs_owner_list_loyalty_accounts(integer)'::regprocedure,
         'public.cbbs_owner_customer_loyalty_ledger(uuid,integer)'::regprocedure,
         'public.cbbs_owner_record_loyalty_transaction(uuid,text,integer,text,text,uuid)'::regprocedure,
         'public.cbbs_owner_list_training_enquiries(integer)'::regprocedure,
         'public.cbbs_owner_update_training_enquiry(uuid,text,text,numeric,timestamp with time zone)'::regprocedure,
         'public.cbbs_owner_list_services_catalogue()'::regprocedure,
         'public.cbbs_owner_update_service(uuid,text,text,boolean,text,numeric,numeric)'::regprocedure,
         'public.cbbs_owner_list_payments(integer)'::regprocedure,
         'public.cbbs_owner_list_pending_refunds(integer)'::regprocedure,
         'public.cbbs_owner_record_manual_payment(uuid,text,numeric,text,text)'::regprocedure,
         'public.cbbs_owner_list_audit_events(integer,text)'::regprocedure,
         'public.cbbs_owner_get_business_settings()'::regprocedure,
         'public.cbbs_owner_update_business_setting(text,jsonb)'::regprocedure,
         'public.cbbs_owner_studio_overview()'::regprocedure
       ]) then
      raise exception 'SECURITY DEFINER function % is unexpectedly executable by authenticated',
        v_object.function_name;
    end if;
  end loop;

  if has_function_privilege('anon', 'public.cbbs_submit_appointment_request(text,text,timestamp with time zone,text,text,text,jsonb,uuid)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.cbbs_submit_appointment_request(text,text,timestamp with time zone,text,text,text,jsonb,uuid)', 'EXECUTE')
     or has_function_privilege('anon', 'public.cbbs_allow_public_appointment_intake(text)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.cbbs_allow_public_appointment_intake(text)', 'EXECUTE') then
    raise exception 'Public appointment intake database functions must not be directly executable by API roles';
  end if;
  if has_function_privilege('service_role', 'public.cbbs_submit_appointment_request(text,text,timestamp with time zone,text,text,text,jsonb,uuid)', 'EXECUTE') is not true
     or has_function_privilege('service_role', 'public.cbbs_allow_public_appointment_intake(text)', 'EXECUTE') is not true then
    raise exception 'service_role is missing appointment intake database function execution';
  end if;

  if has_function_privilege('anon', 'public.cbbs_submit_public_event_enquiry(text,text,text,date,text,text,integer,time without time zone,jsonb,text,uuid)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.cbbs_submit_public_event_enquiry(text,text,text,date,text,text,integer,time without time zone,jsonb,text,uuid)', 'EXECUTE')
     or has_function_privilege('anon', 'public.cbbs_allow_public_event_enquiry(text)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.cbbs_allow_public_event_enquiry(text)', 'EXECUTE') then
    raise exception 'Public event enquiry database functions must not be directly executable by API roles';
  end if;
  if has_function_privilege('service_role', 'public.cbbs_submit_public_event_enquiry(text,text,text,date,text,text,integer,time without time zone,jsonb,text,uuid)', 'EXECUTE') is not true
     or has_function_privilege('service_role', 'public.cbbs_allow_public_event_enquiry(text)', 'EXECUTE') is not true then
    raise exception 'service_role is missing event enquiry intake database function execution';
  end if;

  if has_function_privilege('anon','public.cbbs_allow_public_event_quote_request(text)','EXECUTE')
     or has_function_privilege('authenticated','public.cbbs_allow_public_event_quote_request(text)','EXECUTE')
     or has_function_privilege('anon','public.cbbs_public_get_event_quote(text)','EXECUTE')
     or has_function_privilege('authenticated','public.cbbs_public_get_event_quote(text)','EXECUTE')
     or has_function_privilege('anon','public.cbbs_public_respond_to_event_quote(text,text,text)','EXECUTE')
     or has_function_privilege('authenticated','public.cbbs_public_respond_to_event_quote(text,text,text)','EXECUTE') then
    raise exception 'Public event quote server RPCs must not be directly executable by browser roles';
  end if;
  if has_function_privilege('service_role','public.cbbs_allow_public_event_quote_request(text)','EXECUTE') is not true
     or has_function_privilege('service_role','public.cbbs_public_get_event_quote(text)','EXECUTE') is not true
     or has_function_privilege('service_role','public.cbbs_public_respond_to_event_quote(text,text,text)','EXECUTE') is not true then
    raise exception 'service_role is missing public event quote RPC execution';
  end if;

  if has_table_privilege('anon','public.event_quotes','SELECT')
     or has_table_privilege('authenticated','public.event_quotes','SELECT')
     or has_table_privilege('anon','public.event_quote_items','SELECT')
     or has_table_privilege('authenticated','public.event_quote_items','SELECT')
     or has_table_privilege('anon','app_private.event_quote_acceptance_tokens','SELECT')
     or has_table_privilege('authenticated','app_private.event_quote_acceptance_tokens','SELECT')
     or has_table_privilege('service_role','app_private.event_quote_acceptance_tokens','SELECT') then
    raise exception 'Event quote internals must be read through restricted RPC projections only';
  end if;

  if has_function_privilege('anon', 'public.cbbs_owner_mfa_status()', 'EXECUTE')
     or has_function_privilege('public', 'public.cbbs_owner_mfa_status()', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.cbbs_owner_mfa_status()', 'EXECUTE') is not true then
    raise exception 'Owner MFA status RPC execution boundary is incorrect';
  end if;

  if has_function_privilege('anon', 'public.cbbs_owner_notification_inbox(integer,boolean)', 'EXECUTE')
     or has_function_privilege('anon', 'public.cbbs_owner_mark_notification_read(uuid)', 'EXECUTE')
     or has_function_privilege('anon', 'public.cbbs_owner_mark_all_notifications_read()', 'EXECUTE') then
    raise exception 'Anonymous users must not execute owner notification inbox functions';
  end if;
  if has_function_privilege('authenticated', 'public.cbbs_owner_notification_inbox(integer,boolean)', 'EXECUTE') is not true
     or has_function_privilege('authenticated', 'public.cbbs_owner_mark_notification_read(uuid)', 'EXECUTE') is not true
     or has_function_privilege('authenticated', 'public.cbbs_owner_mark_all_notifications_read()', 'EXECUTE') is not true then
    raise exception 'Authenticated owner inbox RPC privileges are missing';
  end if;

  if has_function_privilege('anon', 'public.cbbs_claim_notification_batch(integer,integer,text[])', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.cbbs_claim_notification_batch(integer,integer,text[])', 'EXECUTE')
     or has_function_privilege('anon', 'public.cbbs_authorize_notification_send(uuid,uuid)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.cbbs_authorize_notification_send(uuid,uuid)', 'EXECUTE')
     or has_function_privilege('anon', 'public.cbbs_complete_notification_attempt(uuid,uuid,text,timestamp with time zone,text,text)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.cbbs_complete_notification_attempt(uuid,uuid,text,timestamp with time zone,text,text)', 'EXECUTE') then
    raise exception 'Notification worker functions must not be executable by API roles';
  end if;
  if has_function_privilege('service_role', 'public.cbbs_claim_notification_batch(integer,integer,text[])', 'EXECUTE') is not true
     or has_function_privilege('service_role', 'public.cbbs_authorize_notification_send(uuid,uuid)', 'EXECUTE') is not true
     or has_function_privilege('service_role', 'public.cbbs_complete_notification_attempt(uuid,uuid,text,timestamp with time zone,text,text)', 'EXECUTE') is not true then
    raise exception 'service_role is missing notification worker function execution';
  end if;

  if has_table_privilege('anon','public.notification_outbox','SELECT')
     or has_table_privilege('authenticated','public.notification_outbox','SELECT')
     or has_table_privilege('authenticated','public.notification_outbox','INSERT')
     or has_table_privilege('authenticated','public.notification_outbox','UPDATE')
     or has_table_privilege('authenticated','public.notification_outbox','DELETE') then
    raise exception 'API roles must use the safe owner inbox RPC, not direct notification outbox table access';
  end if;

  if has_function_privilege('anon', 'public.process_expired_payment_deadlines(integer)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.process_expired_payment_deadlines(integer)', 'EXECUTE') then
    raise exception 'API role unexpectedly has EXECUTE on payment deadline worker';
  end if;
  if has_function_privilege('service_role', 'public.process_expired_payment_deadlines(integer)', 'EXECUTE') is not true then
    raise exception 'service_role is missing EXECUTE on payment deadline worker';
  end if;
end;
$$;

-- The managed ensure_rls event trigger must still run after the migration
-- revokes direct EXECUTE from API roles. Event-trigger invocation is performed
-- by PostgreSQL's trigger manager, not as an ordinary API function call.
do $cbbs_probe$
begin
  create table public.__cbbs_event_trigger_probe (id integer);
  if not (select relrowsecurity from pg_class where oid = 'public.__cbbs_event_trigger_probe'::regclass) then
    raise exception 'ensure_rls did not enable RLS after direct API EXECUTE was revoked';
  end if;
  drop table public.__cbbs_event_trigger_probe;
end;
$cbbs_probe$;

select 'CBBS schema and function privilege boundary tests passed' as result;


-- Internal summary generation is a service-only invoker function, not an owner-facing API.
do $cbbs_owner_summary_privilege_tests$
begin
  if has_function_privilege('anon','public.cbbs_enqueue_owner_operational_summary(text)','EXECUTE')
     or has_function_privilege('authenticated','public.cbbs_enqueue_owner_operational_summary(text)','EXECUTE')
     or has_function_privilege('public','public.cbbs_enqueue_owner_operational_summary(text)','EXECUTE') then
    raise exception 'Owner summary enqueue function is exposed to API/PUBLIC roles';
  end if;
  if has_function_privilege('service_role','public.cbbs_enqueue_owner_operational_summary(text)','EXECUTE') is not true then
    raise exception 'service_role is missing owner summary enqueue function execution';
  end if;
end;
$cbbs_owner_summary_privilege_tests$;

