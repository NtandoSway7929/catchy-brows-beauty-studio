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

  if price_count < 13 then
    raise exception 'Expected the current onboarding prices plus retained price history; found %', price_count;
  end if;

  if exists (
    select 1 from public.service_addons
    where slug = 'house-call-matsulu' and is_active
  ) then
    raise exception 'House-call add-on must not remain active because it is absent from the onboarding form';
  end if;

  if exists (
    select 1
    from public.service_categories
    where slug in ('semi-permanent-eyebrows','nails','eyelashes','professional-makeup','skin-treatments')
      and not is_published
  ) then
    raise exception 'The onboarding service categories must be published';
  end if;

  if exists (
    select 1
    from public.services
    where slug in ('microblading','microshading','combination','nails','individual-eyelashes','professional-make-up','facial','dermaplaning')
      and (requires_deposit or deposit_percentage is not null)
  ) then
    raise exception 'The onboarding form does not specify any service deposit requirements';
  end if;

  if (
    select count(*)
    from (values
      ('microblading', 'R800', 800::numeric),
      ('microshading', 'R1,000', 1000::numeric),
      ('combination', 'R2,000', 2000::numeric),
      ('nails', 'R180', 180::numeric),
      ('individual-eyelashes', 'R120', 120::numeric),
      ('professional-make-up', 'R300', 300::numeric),
      ('facial', 'R300', 300::numeric),
      ('dermaplaning', 'R280', 280::numeric)
    ) as expected(slug, price_label, amount)
    join public.services s on s.slug = expected.slug and s.is_active
    join public.service_categories c on c.id = s.category_id and c.is_published
    join public.service_price_versions p
      on p.service_id = s.id
     and p.valid_from = date '2027-01-01'
     and p.valid_until is null
     and p.price_label = expected.price_label
     and p.minimum_amount = expected.amount
     and p.maximum_amount = expected.amount
  ) <> 8 then
    raise exception 'The current eight-service onboarding price list is incomplete or inconsistent';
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
