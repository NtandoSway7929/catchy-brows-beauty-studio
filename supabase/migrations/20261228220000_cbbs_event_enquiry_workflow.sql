-- CBBS structured event enquiry intake and owner triage.
-- This is an enquiry workflow only: it does not create a quote or event booking.
begin;

alter table public.event_enquiries
  add column owner_response text,
  add column reviewed_by uuid references auth.users(id) on delete set null,
  add column reviewed_at timestamptz,
  add column declined_at timestamptz,
  add constraint event_enquiry_owner_response_length
    check (owner_response is null or length(owner_response) <= 2000);

create table app_private.cbbs_public_event_enquiry_rate_limits (
  request_fingerprint text primary key
    check (request_fingerprint ~ '^[0-9a-f]{64}$'),
  window_started_at timestamptz not null,
  attempt_count integer not null check (attempt_count >= 1),
  updated_at timestamptz not null default clock_timestamp()
);

alter table app_private.cbbs_public_event_enquiry_rate_limits
  enable row level security;
create index cbbs_public_event_enquiry_rate_limits_updated_idx
  on app_private.cbbs_public_event_enquiry_rate_limits(updated_at);
revoke all on table app_private.cbbs_public_event_enquiry_rate_limits
  from public, anon, authenticated, service_role;

create or replace function public.cbbs_allow_public_event_enquiry(
  p_request_fingerprint text
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog
as $cbbs_allow_public_event_enquiry$
declare
  v_attempt_count integer;
begin
  if p_request_fingerprint is null
     or p_request_fingerprint !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = '22023',
      message = 'A valid request fingerprint is required';
  end if;

  delete from app_private.cbbs_public_event_enquiry_rate_limits
  where updated_at < clock_timestamp() - interval '24 hours';

  insert into app_private.cbbs_public_event_enquiry_rate_limits as current_limit (
    request_fingerprint, window_started_at, attempt_count, updated_at
  )
  values (p_request_fingerprint, clock_timestamp(), 1, clock_timestamp())
  on conflict (request_fingerprint) do update
    set window_started_at = case
          when clock_timestamp() >= current_limit.window_started_at + interval '1 hour'
            then clock_timestamp()
          else current_limit.window_started_at
        end,
        attempt_count = case
          when clock_timestamp() >= current_limit.window_started_at + interval '1 hour'
            then 1
          else current_limit.attempt_count + 1
        end,
        updated_at = clock_timestamp()
  returning attempt_count into v_attempt_count;

  return v_attempt_count <= 10;
end;
$cbbs_allow_public_event_enquiry$;

create or replace function public.cbbs_submit_public_event_enquiry(
  p_full_name text,
  p_contact text,
  p_event_type text,
  p_event_date date,
  p_venue_name text,
  p_venue_address text,
  p_group_size integer,
  p_preferred_completion_time time without time zone,
  p_requested_services jsonb,
  p_customer_message text,
  p_idempotency_key uuid
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog
as $cbbs_submit_public_event_enquiry$
declare
  v_full_name text := nullif(btrim(p_full_name), '');
  v_contact text := nullif(btrim(p_contact), '');
  v_event_type text := nullif(btrim(p_event_type), '');
  v_venue_name text := nullif(btrim(p_venue_name), '');
  v_venue_address text := nullif(btrim(p_venue_address), '');
  v_customer_message text := nullif(btrim(p_customer_message), '');
  v_email text;
  v_phone text;
  v_phone_digits text;
  v_today date := (clock_timestamp() at time zone 'Africa/Johannesburg')::date;
  v_customer_id uuid;
  v_enquiry_id uuid;
  v_existing_id uuid;
  v_service_count integer;
  v_distinct_service_count integer;
  v_services jsonb;
begin
  if p_idempotency_key is null then
    raise exception using errcode = '22023',
      message = 'A request identifier is required';
  end if;

  perform pg_advisory_xact_lock(
    hashtext('cbbs-event-enquiry-idempotency:' || p_idempotency_key::text)
  );
  select id into v_existing_id
  from public.event_enquiries
  where idempotency_key = p_idempotency_key::text;
  if found then
    return v_existing_id;
  end if;

  if v_full_name is null or length(v_full_name) < 2 or length(v_full_name) > 160 then
    raise exception using errcode = '22023',
      message = 'Enter a name between 2 and 160 characters';
  end if;
  if v_contact is null or length(v_contact) > 254 then
    raise exception using errcode = '22023',
      message = 'Enter a valid email address or contact number';
  end if;
  if v_event_type is null or length(v_event_type) < 2 or length(v_event_type) > 120 then
    raise exception using errcode = '22023', message = 'Enter an event type';
  end if;
  if p_event_date is null or p_event_date < v_today then
    raise exception using errcode = '23514',
      message = 'The event date cannot be in the past';
  end if;
  if v_venue_name is not null and length(v_venue_name) > 160 then
    raise exception using errcode = '22001', message = 'Venue name is too long';
  end if;
  if v_venue_address is not null and length(v_venue_address) > 500 then
    raise exception using errcode = '22001', message = 'Venue address is too long';
  end if;
  if p_group_size is null or p_group_size < 1 then
    raise exception using errcode = '22023',
      message = 'Enter a group size greater than zero';
  end if;
  if length(coalesce(v_customer_message, '')) > 2000 then
    raise exception using errcode = '22001',
      message = 'Additional details must be 2,000 characters or fewer';
  end if;

  if jsonb_typeof(p_requested_services) is distinct from 'array' then
    raise exception using errcode = '22023',
      message = 'Select at least one requested service';
  end if;

  select
    count(*)::integer,
    count(distinct lower(btrim(value #>> '{}')))::integer
  into v_service_count, v_distinct_service_count
  from jsonb_array_elements(p_requested_services) as service(value)
  where jsonb_typeof(value) = 'string'
    and length(btrim(value #>> '{}')) between 1 and 120;

  if jsonb_array_length(p_requested_services) < 1
     or jsonb_array_length(p_requested_services) > 20
     or v_service_count <> jsonb_array_length(p_requested_services)
     or v_distinct_service_count <> v_service_count then
    raise exception using errcode = '22023',
      message = 'Select between 1 and 20 different valid services';
  end if;

  if position('@' in v_contact) > 0 then
    if v_contact !~* '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$' then
      raise exception using errcode = '22023',
        message = 'Enter a valid email address or contact number';
    end if;
    v_email := lower(v_contact);
  else
    if v_contact !~ '^[+0-9(). -]{7,24}$' then
      raise exception using errcode = '22023',
        message = 'Enter a valid email address or contact number';
    end if;
    v_phone_digits := regexp_replace(v_contact, '[^0-9]', '', 'g');
    if length(v_phone_digits) < 7 or length(v_phone_digits) > 15 then
      raise exception using errcode = '22023',
        message = 'Enter a valid email address or contact number';
    end if;
    v_phone := v_contact;
  end if;

  select jsonb_agg(to_jsonb(btrim(value #>> '{}')) order by ordinality)
  into v_services
  from jsonb_array_elements(p_requested_services)
       with ordinality as service(value, ordinality);

  -- A guest's unverified contact detail is not identity proof. Each new
  -- event enquiry gets its own customer record rather than merging by email
  -- address or phone number.
  insert into public.customers(full_name, email, phone)
  values (v_full_name, v_email, v_phone)
  returning id into v_customer_id;

  insert into public.event_enquiries(
    customer_id, event_type, event_date, venue_name, venue_address,
    group_size, preferred_completion_time, requested_services,
    customer_message, status, idempotency_key
  ) values (
    v_customer_id, v_event_type, p_event_date, v_venue_name, v_venue_address,
    p_group_size, p_preferred_completion_time, v_services,
    v_customer_message, 'submitted', p_idempotency_key::text
  )
  returning id into v_enquiry_id;

  insert into public.audit_events(
    actor_user_id, action, entity_type, entity_id, details
  ) values (
    null, 'event_enquiry.submitted', 'event_enquiry', v_enquiry_id,
    jsonb_build_object(
      'event_date', p_event_date,
      'group_size', p_group_size,
      'requested_service_count', v_service_count
    )
  );

  return v_enquiry_id;
end;
$cbbs_submit_public_event_enquiry$;

create or replace function public.cbbs_owner_event_enquiry_workspace(
  p_limit integer default 100
)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog
as $cbbs_owner_event_enquiry_workspace$
declare
  v_enquiries jsonb;
begin
  if not app_private.is_owner() then
    raise exception using errcode = '42501', message = 'Owner access required';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 100 then
    raise exception using errcode = '22023',
      message = 'Event enquiry limit must be between 1 and 100';
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'enquiry_id', e.id,
      'customer_name', c.full_name,
      'customer_email', c.email,
      'customer_phone', c.phone,
      'event_type', e.event_type,
      'event_date', e.event_date,
      'venue_name', e.venue_name,
      'venue_address', e.venue_address,
      'group_size', e.group_size,
      'preferred_completion_time', e.preferred_completion_time,
      'requested_services', e.requested_services,
      'customer_message', e.customer_message,
      'status', e.status,
      'owner_response', e.owner_response,
      'reviewed_at', e.reviewed_at,
      'declined_at', e.declined_at,
      'created_at', e.created_at,
      'updated_at', e.updated_at
    ) order by e.created_at desc, e.id desc
  ), '[]'::jsonb)
  into v_enquiries
  from (
    select *
    from public.event_enquiries
    order by created_at desc, id desc
    limit p_limit
  ) e
  join public.customers c on c.id = e.customer_id;

  return jsonb_build_object('enquiries', v_enquiries);
end;
$cbbs_owner_event_enquiry_workspace$;

create or replace function public.cbbs_owner_set_event_enquiry_status(
  p_enquiry_id uuid,
  p_status text,
  p_owner_response text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $cbbs_owner_set_event_enquiry_status$
declare
  v_enquiry public.event_enquiries%rowtype;
  v_response text := nullif(btrim(p_owner_response), '');
  v_action text;
begin
  if not app_private.is_owner() then
    raise exception using errcode = '42501', message = 'Owner access required';
  end if;
  if p_enquiry_id is null then
    raise exception using errcode = '22023', message = 'An event enquiry ID is required';
  end if;
  if p_status not in ('under_review', 'declined') then
    raise exception using errcode = '22023',
      message = 'Event enquiries can only be moved to under review or declined from this workflow';
  end if;
  if v_response is not null and length(v_response) > 2000 then
    raise exception using errcode = '22001',
      message = 'Owner note must be 2,000 characters or fewer';
  end if;
  if p_status = 'declined' and (v_response is null or length(v_response) < 3) then
    raise exception using errcode = '22023',
      message = 'Enter a reason before declining this event enquiry';
  end if;

  select * into v_enquiry
  from public.event_enquiries
  where id = p_enquiry_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'Event enquiry was not found';
  end if;
  if v_enquiry.status not in ('submitted', 'under_review') then
    raise exception using errcode = '23514',
      message = 'Only submitted or under-review event enquiries can be changed here';
  end if;

  update public.event_enquiries
  set status = p_status,
      owner_response = v_response,
      reviewed_by = auth.uid(),
      reviewed_at = clock_timestamp(),
      declined_at = case when p_status = 'declined' then clock_timestamp() else null end
  where id = p_enquiry_id
  returning * into v_enquiry;

  v_action := case when p_status = 'declined'
    then 'event_enquiry.declined'
    else 'event_enquiry.under_review'
  end;

  insert into public.audit_events(
    actor_user_id, action, entity_type, entity_id, details
  ) values (
    auth.uid(), v_action, 'event_enquiry', p_enquiry_id,
    jsonb_build_object('from_status', 'submitted_or_under_review', 'to_status', p_status)
  );

  return jsonb_build_object(
    'enquiry_id', v_enquiry.id,
    'status', v_enquiry.status,
    'reviewed_at', v_enquiry.reviewed_at,
    'declined_at', v_enquiry.declined_at
  );
end;
$cbbs_owner_set_event_enquiry_status$;

-- Public visitors may submit only through the Turnstile-verified Edge Function.
revoke all on function public.cbbs_allow_public_event_enquiry(text)
  from public, anon, authenticated;
grant execute on function public.cbbs_allow_public_event_enquiry(text)
  to service_role;

revoke all on function public.cbbs_submit_public_event_enquiry(
  text, text, text, date, text, text, integer, time without time zone, jsonb, text, uuid
) from public, anon, authenticated;
grant execute on function public.cbbs_submit_public_event_enquiry(
  text, text, text, date, text, text, integer, time without time zone, jsonb, text, uuid
) to service_role;

revoke all on function public.cbbs_owner_event_enquiry_workspace(integer)
  from public, anon;
grant execute on function public.cbbs_owner_event_enquiry_workspace(integer)
  to authenticated;

revoke all on function public.cbbs_owner_set_event_enquiry_status(uuid, text, text)
  from public, anon;
grant execute on function public.cbbs_owner_set_event_enquiry_status(uuid, text, text)
  to authenticated;

-- All event-enquiry reads go through the owner-only projection. Writes go
-- through the audited owner RPC, never direct browser table mutations.
revoke insert, update, delete, truncate, references, trigger
  on public.event_enquiries from authenticated;
grant select on public.event_enquiries to authenticated;

comment on function public.cbbs_submit_public_event_enquiry(
  text, text, text, date, text, text, integer, time without time zone, jsonb, text, uuid
) is
  'Service-role-only public event-enquiry intake. The verified Edge Function calls this after exact-origin, Turnstile and pseudonymous rate-limit checks. It never quotes or books an event.';
comment on function public.cbbs_owner_event_enquiry_workspace(integer) is
  'Owner-only bounded event-enquiry projection. Returns event details and necessary customer contact details but no payment transaction or provider payloads.';
comment on function public.cbbs_owner_set_event_enquiry_status(uuid, text, text) is
  'Audited owner-only event enquiry triage. Supports under-review and declined only; it does not issue quotes or create bookings.';

-- Add event enquiry triage to the existing aggregate owner dashboard.
drop function public.cbbs_owner_operational_dashboard_summary();
create function public.cbbs_owner_operational_dashboard_summary()
returns table (
  pending_appointment_requests bigint,
  pending_reschedule_requests bigint,
  customer_records_added_last_7_days bigint,
  pending_event_enquiries bigint,
  unread_payment_alerts bigint,
  unread_owner_alerts bigint
)
language plpgsql
stable
security definer
set search_path = pg_catalog
as $cbbs_owner_operational_dashboard_summary$
begin
  if not app_private.is_owner() then
    raise exception using errcode = '42501', message = 'Owner access required';
  end if;

  return query
  select
    (
      select count(*)::bigint
      from public.appointments a
      where a.status in ('requested', 'awaiting_review')
    ),
    (
      select count(*)::bigint
      from public.appointment_reschedule_requests r
      where r.status = 'pending'
    ),
    (
      select count(*)::bigint
      from public.customers c
      where c.created_at >= now() - interval '7 days'
        and c.created_at <= now()
    ),
    (
      select count(*)::bigint
      from public.event_enquiries e
      where e.status in ('submitted', 'under_review')
    ),
    (
      select count(*)::bigint
      from public.notification_outbox n
      where n.channel = 'internal'
        and n.purpose = 'transactional'
        and n.owner_read_at is null
        and n.event_type like '%payment%'
    ),
    public.cbbs_owner_unread_notification_count();
end;
$cbbs_owner_operational_dashboard_summary$;

revoke all on function public.cbbs_owner_operational_dashboard_summary()
  from public, anon;
grant execute on function public.cbbs_owner_operational_dashboard_summary()
  to authenticated;

comment on function public.cbbs_owner_operational_dashboard_summary() is
  'Owner-only aggregate dashboard counts for pending appointments, pending reschedules, recent customer records, pending event enquiries, unread payment alerts and unread internal alerts. Returns no customer or payment details and performs no writes.';

commit;
