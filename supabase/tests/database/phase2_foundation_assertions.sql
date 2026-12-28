-- Run after 20261221180000_cbbs_database_foundation.sql in a disposable DB.
-- Assertions are read-only and fail loudly when the expected foundation is absent.

do $$
declare
  expected text[] := array[
    'user_roles','service_categories','services','service_price_versions',
    'service_addons','service_addon_price_versions','customers','appointments',
    'appointment_items','training_programmes','training_sessions','training_enrolments',
    'event_enquiries','event_quotes','event_bookings','event_booking_items',
    'payment_obligations','payment_transactions','payment_allocations',
    'calendar_blocks','calendar_allocations','audit_events','notification_outbox','notification_attempts'
  ];
  missing text[];
  unprotected text[];
  price_count integer;
begin
  select array_agg(t)
    into missing
  from unnest(expected) as t
  where to_regclass('public.' || t) is null;

  if missing is not null then
    raise exception 'Missing CBBS tables: %', missing;
  end if;

  select array_agg(t)
    into unprotected
  from unnest(expected) as t
  join pg_class c on c.oid = to_regclass('public.' || t)
  where not c.relrowsecurity;

  if unprotected is not null then
    raise exception 'RLS is not enabled on: %', unprotected;
  end if;

  select count(*) into price_count
  from public.service_price_versions;

  if price_count <> 11 then
    raise exception 'Expected 11 approved flyer service prices; found %', price_count;
  end if;

  if not exists (
    select 1
    from public.service_addons a
    join public.service_addon_price_versions p on p.addon_id = a.id
    where a.slug = 'house-call-matsulu'
      and p.minimum_amount = 150
      and p.maximum_amount = 150
  ) then
    raise exception 'Approved R150 Matsulu house-call fee was not seeded correctly';
  end if;

  if exists (select 1 from public.service_categories where is_published) then
    raise exception 'Seed categories must remain unpublished pending owner approval';
  end if;

  if exists (
    select 1
    from public.services
    where slug in ('microblading','microshading','combination')
      and (not requires_deposit or deposit_percentage <> 30)
  ) then
    raise exception 'Semi-permanent eyebrow services must carry the approved 30%% deposit setting';
  end if;

  if not exists (
    select 1 from pg_trigger
    where tgrelid = 'public.audit_events'::regclass
      and tgname = 'trg_audit_events_append_only'
      and not tgisinternal
  ) then
    raise exception 'Audit append-only trigger is missing';
  end if;

  if has_function_privilege('anon', 'public.rls_auto_enable()', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.rls_auto_enable()', 'EXECUTE') then
    raise exception 'API roles still have direct execution privilege on rls_auto_enable()';
  end if;

  if not exists (
    select 1 from pg_event_trigger
    where evtname = 'ensure_rls'
      and evtfoid = 'public.rls_auto_enable()'::regprocedure
      and evtenabled <> 'D'
  ) then
    raise exception 'The existing ensure_rls event trigger is missing or disabled';
  end if;
end;
$$;

select
  'CBBS Phase 2 database foundation assertions passed' as result,
  (select count(*) from public.service_price_versions) as seeded_service_prices,
  (select count(*) from public.service_addon_price_versions) as seeded_addon_prices,
  (select count(*) from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity) as rls_protected_tables;
