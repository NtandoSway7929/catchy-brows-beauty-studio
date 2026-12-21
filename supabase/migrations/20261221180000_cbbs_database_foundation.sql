-- CBBS Phase 2: initial business database foundation.
-- Forward-only migration. Do not apply to production without explicit release approval.
-- Project: bvqelwkeoqfzdacaoerp (verified dedicated CBBS Supabase project).
-- Business timezone: Africa/Johannesburg. Currency: ZAR.

begin;

create schema if not exists app_private;
revoke all on schema app_private from public, anon;
grant usage on schema app_private to authenticated;

-- Migrations run as the postgres role in the managed project and CI.
-- Future routines must receive no implicit API/PUBLIC EXECUTE privileges;
-- each callable routine must be granted explicitly after security review.
-- PostgreSQL's built-in global function default grants EXECUTE to PUBLIC.
-- Revoke it globally: a schema-specific REVOKE cannot cancel a global default grant.
alter default privileges for role postgres
  revoke execute on functions from public, anon, authenticated;

alter default privileges for role postgres in schema public
  revoke execute on functions from public, anon, authenticated;
alter default privileges for role postgres in schema app_private
  revoke execute on functions from public, anon, authenticated;

create type public.cbbs_appointment_status as enum
  ('requested','awaiting_review','confirmed','declined','rescheduling_requested','cancelled','completed');
create type public.cbbs_training_enrolment_status as enum
  ('requested','awaiting_review','confirmed','declined','cancelled','completed');
create type public.cbbs_event_booking_status as enum
  ('confirmed','cancelled','completed');
create type public.cbbs_payment_method as enum
  ('cash','payfast','yoco','eft','other_manual');
create type public.cbbs_payment_status as enum
  ('pending','pending_review','succeeded','failed','refunded','partially_refunded');
create type public.cbbs_calendar_allocation_status as enum
  ('reserved','released');

create table public.user_roles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null check (role in ('owner','customer')),
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null
);

create or replace function app_private.is_owner()
returns boolean
language sql
stable
security definer
set search_path = pg_catalog
as $$
  select exists (
    select 1
    from public.user_roles ur
    where ur.user_id = (select auth.uid())
      and ur.role = 'owner'
  );
$$;
revoke all on function app_private.is_owner() from public, anon;
grant execute on function app_private.is_owner() to authenticated;

-- The existing event-trigger function is owned by the platform and is invoked by
-- PostgreSQL's ensure_rls event trigger. Remove direct execution by API roles.
revoke all on function public.rls_auto_enable() from public, anon, authenticated;

create or replace function app_private.set_updated_at()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
revoke all on function app_private.set_updated_at() from public, anon, authenticated;

create table public.service_categories (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  description text,
  sort_order integer not null default 0,
  is_published boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.services (
  id uuid primary key default gen_random_uuid(),
  category_id uuid not null references public.service_categories(id) on delete restrict,
  slug text not null unique,
  name text not null,
  description text,
  image_path text,
  is_active boolean not null default true,
  requires_deposit boolean not null default false,
  deposit_percentage numeric(5,2),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint services_deposit_percentage_valid
    check (deposit_percentage is null or (deposit_percentage > 0 and deposit_percentage <= 100)),
  constraint services_deposit_consistent
    check ((requires_deposit and deposit_percentage is not null) or (not requires_deposit and deposit_percentage is null))
);

create table public.service_price_versions (
  id uuid primary key default gen_random_uuid(),
  service_id uuid not null references public.services(id) on delete restrict,
  price_label text not null,
  minimum_amount numeric(12,2) not null check (minimum_amount >= 0),
  maximum_amount numeric(12,2) not null check (maximum_amount >= minimum_amount),
  currency char(3) not null default 'ZAR' check (currency = 'ZAR'),
  valid_from date not null default (timezone('Africa/Johannesburg', now())::date),
  valid_until date,
  source_note text,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null,
  constraint service_price_validity check (valid_until is null or valid_until >= valid_from),
  constraint service_price_version_start_unique unique (service_id, valid_from)
);
create index service_price_current_idx
  on public.service_price_versions(service_id, valid_from desc, valid_until);

create table public.service_addons (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  description text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.service_addon_price_versions (
  id uuid primary key default gen_random_uuid(),
  addon_id uuid not null references public.service_addons(id) on delete restrict,
  minimum_amount numeric(12,2) not null check (minimum_amount >= 0),
  maximum_amount numeric(12,2) not null check (maximum_amount >= minimum_amount),
  currency char(3) not null default 'ZAR' check (currency = 'ZAR'),
  valid_from date not null default (timezone('Africa/Johannesburg', now())::date),
  valid_until date,
  source_note text,
  created_at timestamptz not null default now(),
  constraint addon_price_validity check (valid_until is null or valid_until >= valid_from),
  constraint addon_price_version_start_unique unique (addon_id, valid_from)
);

create table public.customers (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid references auth.users(id) on delete set null,
  full_name text not null,
  email text,
  phone text,
  email_transactional_enabled boolean not null default true,
  whatsapp_transactional_consent_at timestamptz,
  email_marketing_consent_at timestamptz,
  whatsapp_marketing_consent_at timestamptz,
  status text not null default 'active' check (status in ('active','inactive','archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint customers_contact_required check (
    nullif(btrim(coalesce(email,'')), '') is not null
    or nullif(btrim(coalesce(phone,'')), '') is not null
  )
);
create unique index customers_auth_user_unique_idx on public.customers(auth_user_id) where auth_user_id is not null;
create index customers_email_lower_idx on public.customers(lower(email)) where email is not null;
create index customers_phone_idx on public.customers(phone) where phone is not null;

create table public.appointments (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers(id) on delete restrict,
  status public.cbbs_appointment_status not null default 'requested',
  requested_start_at timestamptz not null,
  requested_end_at timestamptz,
  location_type text not null default 'studio' check (location_type in ('studio','house_call')),
  address text,
  customer_message text,
  owner_response text,
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz,
  confirmed_at timestamptz,
  cancelled_at timestamptz,
  completed_at timestamptz,
  idempotency_key text unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint appointment_time_order check (requested_end_at is null or requested_end_at > requested_start_at),
  constraint appointment_house_call_address check (location_type <> 'house_call' or nullif(btrim(coalesce(address,'')), '') is not null)
);
create index appointments_status_start_idx on public.appointments(status, requested_start_at);
create index appointments_customer_created_idx on public.appointments(customer_id, created_at desc);

create table public.appointment_items (
  id uuid primary key default gen_random_uuid(),
  appointment_id uuid not null references public.appointments(id) on delete cascade,
  service_id uuid not null references public.services(id) on delete restrict,
  price_version_id uuid references public.service_price_versions(id) on delete restrict,
  service_name_snapshot text not null,
  price_label_snapshot text not null,
  minimum_amount_snapshot numeric(12,2) not null check (minimum_amount_snapshot >= 0),
  maximum_amount_snapshot numeric(12,2) not null check (maximum_amount_snapshot >= minimum_amount_snapshot),
  agreed_amount numeric(12,2) check (agreed_amount is null or agreed_amount >= 0),
  quantity integer not null default 1 check (quantity > 0),
  created_at timestamptz not null default now()
);
create index appointment_items_appointment_idx on public.appointment_items(appointment_id);

create table public.training_programmes (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  description text,
  requirements text,
  materials_description text,
  includes_starter_kit boolean not null default false,
  certificate_available boolean not null default false,
  fee_amount numeric(12,2) check (fee_amount is null or fee_amount >= 0),
  currency char(3) not null default 'ZAR' check (currency = 'ZAR'),
  is_published boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.training_sessions (
  id uuid primary key default gen_random_uuid(),
  programme_id uuid not null references public.training_programmes(id) on delete restrict,
  session_name text,
  scheduled_date date not null,
  starts_at timestamptz,
  ends_at timestamptz,
  capacity integer not null check (capacity > 0),
  fee_amount numeric(12,2) check (fee_amount is null or fee_amount >= 0),
  status text not null default 'scheduled' check (status in ('draft','scheduled','cancelled','completed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint training_session_time_order check (starts_at is null or ends_at is null or ends_at > starts_at)
);
create index training_sessions_date_idx on public.training_sessions(scheduled_date, status);

create table public.training_enrolments (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.training_sessions(id) on delete restrict,
  customer_id uuid not null references public.customers(id) on delete restrict,
  status public.cbbs_training_enrolment_status not null default 'requested',
  seats_requested integer not null default 1 check (seats_requested > 0),
  customer_message text,
  owner_response text,
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz,
  confirmed_at timestamptz,
  cancelled_at timestamptz,
  cancellation_reason text,
  payment_deadline_at timestamptz,
  idempotency_key text unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index training_enrolments_session_status_idx on public.training_enrolments(session_id, status);
create index training_enrolments_deadline_idx on public.training_enrolments(payment_deadline_at)
  where status = 'confirmed';

create table public.event_enquiries (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers(id) on delete restrict,
  event_type text not null,
  event_date date not null,
  venue_name text,
  venue_address text,
  group_size integer not null check (group_size > 0),
  preferred_completion_time time,
  requested_services jsonb not null default '[]'::jsonb
    check (jsonb_typeof(requested_services) = 'array'),
  customer_message text,
  status text not null default 'submitted'
    check (status in ('submitted','under_review','quoted','accepted','declined','withdrawn')),
  idempotency_key text unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index event_enquiries_date_status_idx on public.event_enquiries(event_date, status);

create table public.event_quotes (
  id uuid primary key default gen_random_uuid(),
  enquiry_id uuid not null references public.event_enquiries(id) on delete restrict,
  quote_reference text not null unique,
  total_amount numeric(12,2) not null check (total_amount >= 0),
  deposit_percentage numeric(5,2) not null check (deposit_percentage > 0 and deposit_percentage <= 100),
  valid_until timestamptz,
  terms text,
  status text not null default 'draft' check (status in ('draft','sent','accepted','declined','expired','superseded')),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.event_bookings (
  id uuid primary key default gen_random_uuid(),
  quote_id uuid not null unique references public.event_quotes(id) on delete restrict,
  customer_id uuid not null references public.customers(id) on delete restrict,
  status public.cbbs_event_booking_status not null default 'confirmed',
  event_date date not null,
  starts_at timestamptz,
  ends_at timestamptz,
  group_size integer not null check (group_size > 0),
  confirmed_at timestamptz not null default now(),
  cancelled_at timestamptz,
  cancellation_reason text,
  payment_deadline_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint event_booking_time_order check (starts_at is null or ends_at is null or ends_at > starts_at)
);
create index event_bookings_deadline_idx on public.event_bookings(payment_deadline_at)
  where status = 'confirmed';

create table public.event_booking_items (
  id uuid primary key default gen_random_uuid(),
  event_booking_id uuid not null references public.event_bookings(id) on delete cascade,
  service_id uuid references public.services(id) on delete restrict,
  description text not null,
  quantity integer not null default 1 check (quantity > 0),
  unit_amount numeric(12,2) not null check (unit_amount >= 0),
  created_at timestamptz not null default now()
);

create table public.payment_obligations (
  id uuid primary key default gen_random_uuid(),
  appointment_id uuid references public.appointments(id) on delete restrict,
  training_enrolment_id uuid references public.training_enrolments(id) on delete restrict,
  event_booking_id uuid references public.event_bookings(id) on delete restrict,
  obligation_type text not null check (obligation_type in ('appointment','training','event')),
  description text not null,
  required_amount numeric(12,2) not null check (required_amount >= 0),
  currency char(3) not null default 'ZAR' check (currency = 'ZAR'),
  due_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null,
  constraint payment_obligation_single_parent check (
    num_nonnulls(appointment_id, training_enrolment_id, event_booking_id) = 1
  ),
  constraint payment_obligation_parent_type check (
    (obligation_type = 'appointment' and appointment_id is not null)
    or (obligation_type = 'training' and training_enrolment_id is not null)
    or (obligation_type = 'event' and event_booking_id is not null)
  )
);
create index payment_obligations_training_idx on public.payment_obligations(training_enrolment_id);
create index payment_obligations_event_idx on public.payment_obligations(event_booking_id);

create table public.payment_transactions (
  id uuid primary key default gen_random_uuid(),
  method public.cbbs_payment_method not null,
  provider_name text,
  provider_transaction_reference text,
  amount numeric(12,2) not null check (amount > 0),
  currency char(3) not null default 'ZAR' check (currency = 'ZAR'),
  status public.cbbs_payment_status not null default 'pending',
  provider_completed_at timestamptz,
  received_at timestamptz,
  verified_at timestamptz,
  verified_by uuid references auth.users(id) on delete set null,
  failure_reason_code text,
  metadata jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint payment_provider_reference_unique unique (provider_name, provider_transaction_reference),
  constraint payment_manual_verification check (
    method <> 'eft' or status <> 'succeeded' or (verified_at is not null and verified_by is not null)
  )
);
create index payment_transactions_status_created_idx on public.payment_transactions(status, created_at desc);

create table public.payment_allocations (
  id uuid primary key default gen_random_uuid(),
  payment_transaction_id uuid not null references public.payment_transactions(id) on delete restrict,
  payment_obligation_id uuid not null references public.payment_obligations(id) on delete restrict,
  allocated_amount numeric(12,2) not null check (allocated_amount > 0),
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null,
  unique (payment_transaction_id, payment_obligation_id)
);
create index payment_allocations_obligation_idx on public.payment_allocations(payment_obligation_id);

create table public.calendar_blocks (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  reason text,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  is_active boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint calendar_block_time_order check (ends_at > starts_at)
);
create index calendar_blocks_active_time_idx on public.calendar_blocks(starts_at, ends_at)
  where is_active;

create table public.calendar_allocations (
  id uuid primary key default gen_random_uuid(),
  appointment_id uuid references public.appointments(id) on delete restrict,
  training_enrolment_id uuid references public.training_enrolments(id) on delete restrict,
  event_booking_id uuid references public.event_bookings(id) on delete restrict,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  units integer not null default 1 check (units > 0),
  status public.cbbs_calendar_allocation_status not null default 'reserved',
  released_at timestamptz,
  release_reason text,
  created_at timestamptz not null default now(),
  constraint calendar_allocation_single_parent check (
    num_nonnulls(appointment_id, training_enrolment_id, event_booking_id) = 1
  ),
  constraint calendar_allocation_time_order check (ends_at > starts_at)
);
create index calendar_allocations_active_time_idx on public.calendar_allocations(starts_at, ends_at)
  where status = 'reserved';
create unique index calendar_allocation_appointment_unique on public.calendar_allocations(appointment_id)
  where appointment_id is not null and status = 'reserved';
create unique index calendar_allocation_training_unique on public.calendar_allocations(training_enrolment_id)
  where training_enrolment_id is not null and status = 'reserved';
create unique index calendar_allocation_event_unique on public.calendar_allocations(event_booking_id)
  where event_booking_id is not null and status = 'reserved';

create or replace function app_private.prevent_audit_mutation()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
begin
  raise exception 'audit_events is append-only';
end;
$$;
revoke all on function app_private.prevent_audit_mutation() from public, anon, authenticated;

create table public.audit_events (
  id bigint generated always as identity primary key,
  actor_user_id uuid references auth.users(id) on delete set null,
  action text not null,
  entity_type text not null,
  entity_id uuid,
  occurred_at timestamptz not null default now(),
  correlation_id uuid,
  details jsonb not null default '{}'::jsonb check (jsonb_typeof(details) = 'object')
);
create index audit_events_entity_idx on public.audit_events(entity_type, entity_id, occurred_at desc);
create index audit_events_occurred_idx on public.audit_events(occurred_at desc);

create trigger trg_audit_events_append_only
  before update or delete on public.audit_events
  for each row execute function app_private.prevent_audit_mutation();

create table public.notification_outbox (
  id uuid primary key default gen_random_uuid(),
  idempotency_key text not null unique,
  event_type text not null,
  recipient_name text,
  recipient_email text,
  recipient_phone text,
  channel text not null check (channel in ('email','whatsapp','internal')),
  payload jsonb not null check (jsonb_typeof(payload) = 'object'),
  status text not null default 'pending'
    check (status in ('pending','processing','sent','failed','cancelled')),
  attempts integer not null default 0 check (attempts >= 0),
  available_at timestamptz not null default now(),
  locked_at timestamptz,
  sent_at timestamptz,
  last_error_code text,
  created_at timestamptz not null default now()
);
create index notification_outbox_dispatch_idx
  on public.notification_outbox(status, available_at)
  where status in ('pending','failed');

create table public.notification_attempts (
  id bigint generated always as identity primary key,
  notification_id uuid not null references public.notification_outbox(id) on delete restrict,
  attempted_at timestamptz not null default now(),
  outcome text not null check (outcome in ('sent','failed')),
  provider_reference text,
  error_code text
);
create index notification_attempts_notification_idx
  on public.notification_attempts(notification_id, attempted_at desc);

-- Updated-at triggers are deliberately limited to mutable business tables.
do $$
declare t text;
begin
  foreach t in array array[
    'service_categories','services','service_addons','customers','appointments','calendar_blocks',
    'training_programmes','training_sessions','training_enrolments',
    'event_enquiries','event_bookings','payment_transactions'
  ] loop
    execute format(
      'create trigger %I before update on public.%I for each row execute function app_private.set_updated_at()',
      'trg_' || t || '_updated_at', t
    );
  end loop;
end $$;

-- Explicit RLS: do not rely solely on the pre-existing ensure_rls event trigger.
do $$
declare t text;
begin
  foreach t in array array[
    'service_categories','services','service_price_versions',
    'service_addons','service_addon_price_versions',
    'customers','appointments','appointment_items','training_programmes',
    'training_sessions','training_enrolments','event_enquiries','event_quotes',
    'event_bookings','event_booking_items','payment_obligations',
    'payment_transactions','payment_allocations','calendar_blocks','calendar_allocations'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format(
      'create policy %I on public.%I for all to authenticated using ((select app_private.is_owner())) with check ((select app_private.is_owner()))',
      'owner_all_' || t, t
    );
  end loop;
end $$;

-- These four tables have dedicated read-only owner policies below. Enable RLS
-- without adding the broader owner_all policy used for operational tables.
do $$
declare t text;
begin
  foreach t in array array['user_roles','audit_events','notification_outbox','notification_attempts'] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

create policy owner_read_user_roles
  on public.user_roles for select to authenticated
  using ((select app_private.is_owner()));

create policy owner_read_audit_events
  on public.audit_events for select to authenticated
  using (app_private.is_owner());

create policy owner_read_notification_outbox
  on public.notification_outbox for select to authenticated
  using (app_private.is_owner());

create policy owner_read_notification_attempts
  on public.notification_attempts for select to authenticated
  using (app_private.is_owner());

create policy public_read_published_categories
  on public.service_categories for select to anon, authenticated
  using (is_published = true);

create policy public_read_active_services
  on public.services for select to anon, authenticated
  using (
    is_active = true
    and exists (
      select 1 from public.service_categories c
      where c.id = category_id and c.is_published = true
    )
  );

create policy public_read_active_service_addons
  on public.service_addons for select to anon, authenticated
  using (is_active = true);

create policy public_read_current_addon_prices
  on public.service_addon_price_versions for select to anon, authenticated
  using (
    valid_from <= timezone('Africa/Johannesburg', now())::date
    and (valid_until is null or valid_until >= timezone('Africa/Johannesburg', now())::date)
    and exists (
      select 1 from public.service_addons a
      where a.id = addon_id and a.is_active
    )
  );

create policy public_read_current_service_prices
  on public.service_price_versions for select to anon, authenticated
  using (
    valid_from <= timezone('Africa/Johannesburg', now())::date
    and (valid_until is null or valid_until >= timezone('Africa/Johannesburg', now())::date)
    and exists (
      select 1 from public.services s
      join public.service_categories c on c.id = s.category_id
      where s.id = service_id and s.is_active and c.is_published
    )
  );

-- Remove any platform/default broad grants before exposing the catalogue.
revoke all privileges on all tables in schema public from anon;
revoke all privileges on all sequences in schema public from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on tables from anon;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated;

grant select on public.service_categories, public.services, public.service_price_versions, public.service_addons, public.service_addon_price_versions to anon, authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
-- Privileged application operations run only on trusted server-side paths.
grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;

-- Public catalogue records start unpublished. Owner approval is required before publication.
insert into public.service_categories (slug, name, sort_order, is_published) values
  ('nails', 'Nails', 1, false),
  ('semi-permanent-eyebrows', 'Semi-permanent eyebrows', 2, false),
  ('professional-makeup', 'Professional makeup', 3, false),
  ('eyelashes', 'Eyelashes', 4, false);

insert into public.service_addons (slug, name, description)
values ('house-call-matsulu', 'House call around Matsulu', 'Approved local house-call fee; other locations require an owner quotation.');

insert into public.service_addon_price_versions
  (addon_id, minimum_amount, maximum_amount, source_note)
select id, 150, 150, 'Approved CBBS flyer dated 11 December 2024'
from public.service_addons where slug = 'house-call-matsulu';

insert into public.services
  (category_id, slug, name, requires_deposit, deposit_percentage)
select c.id, v.slug, v.name, v.requires_deposit, v.deposit_percentage
from (values
  ('nails','nails','Nails',false,null::numeric),
  ('nails','mani-pedi','Mani & Pedi',false,null::numeric),
  ('nails','gel','Gel',false,null::numeric),
  ('nails','buff-shine','Buff & Shine',false,null::numeric),
  ('nails','footscrub-gel','Footscrub & Gel',false,null::numeric),
  ('nails','kiddies-gel','Kiddies Gel',false,null::numeric),
  ('semi-permanent-eyebrows','microblading','Microblading',true,30::numeric),
  ('semi-permanent-eyebrows','microshading','Microshading',true,30::numeric),
  ('semi-permanent-eyebrows','combination','Combination',true,30::numeric),
  ('professional-makeup','professional-make-up','Professional make-up',false,null::numeric),
  ('eyelashes','individual-eyelashes','Individual eyelashes',false,null::numeric)
) as v(category_slug,slug,name,requires_deposit,deposit_percentage)
join public.service_categories c on c.slug = v.category_slug;

insert into public.service_price_versions
  (service_id, price_label, minimum_amount, maximum_amount, source_note)
select s.id, v.price_label, v.minimum_amount, v.maximum_amount,
       'Approved CBBS flyer dated 11 December 2024'
from (values
  ('nails','R120–R220',120::numeric,220::numeric),
  ('mani-pedi','R250',250::numeric,250::numeric),
  ('gel','R80',80::numeric,80::numeric),
  ('buff-shine','R80',80::numeric,80::numeric),
  ('footscrub-gel','R200',200::numeric,200::numeric),
  ('kiddies-gel','R50',50::numeric,50::numeric),
  ('microblading','R800',800::numeric,800::numeric),
  ('microshading','R1,000',1000::numeric,1000::numeric),
  ('combination','R1,300',1300::numeric,1300::numeric),
  ('professional-make-up','R200–R650',200::numeric,650::numeric),
  ('individual-eyelashes','R100–R350',100::numeric,350::numeric)
) as v(slug,price_label,minimum_amount,maximum_amount)
join public.services s on s.slug = v.slug;

commit;
