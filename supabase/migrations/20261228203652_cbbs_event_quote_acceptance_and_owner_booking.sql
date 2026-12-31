-- CBBS event quote, customer response and owner-confirmed booking lifecycle.
-- Customer acceptance does not reserve the event. Only the owner confirmation RPC
-- creates the event booking, calendar allocation and seven-day payment obligation.
begin;

alter table public.event_quotes
  add column updated_at timestamptz not null default now(),
  add column sent_at timestamptz,
  add column accepted_at timestamptz,
  add column declined_at timestamptz,
  add column customer_response_note text,
  add constraint event_quote_customer_note_length
    check (customer_response_note is null or length(customer_response_note) <= 1000);

create table public.event_quote_items (
  id uuid primary key default gen_random_uuid(),
  quote_id uuid not null references public.event_quotes(id) on delete cascade,
  description text not null check (length(btrim(description)) between 1 and 200),
  quantity integer not null check (quantity between 1 and 1000),
  unit_amount numeric(12,2) not null check (unit_amount >= 0),
  line_total numeric(14,2) generated always as (round(quantity * unit_amount, 2)) stored,
  created_at timestamptz not null default now()
);
create index event_quote_items_quote_idx on public.event_quote_items(quote_id, created_at, id);
alter table public.event_quote_items enable row level security;
create policy owner_all_event_quote_items
  on public.event_quote_items for all to authenticated
  using ((select app_private.is_owner()))
  with check ((select app_private.is_owner()));
revoke all on table public.event_quote_items from public, anon, authenticated;

create table app_private.event_quote_acceptance_tokens (
  quote_id uuid primary key references public.event_quotes(id) on delete cascade,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null,
  responded_at timestamptz,
  revoked_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default clock_timestamp()
);
alter table app_private.event_quote_acceptance_tokens enable row level security;
revoke all on table app_private.event_quote_acceptance_tokens
  from public, anon, authenticated, service_role;

create table app_private.cbbs_public_event_quote_rate_limits (
  request_fingerprint text primary key
    check (request_fingerprint ~ '^[0-9a-f]{64}$'),
  window_started_at timestamptz not null,
  attempt_count integer not null check (attempt_count >= 1),
  updated_at timestamptz not null default clock_timestamp()
);
alter table app_private.cbbs_public_event_quote_rate_limits enable row level security;
create index cbbs_public_event_quote_rate_limits_updated_idx
  on app_private.cbbs_public_event_quote_rate_limits(updated_at);
revoke all on table app_private.cbbs_public_event_quote_rate_limits
  from public, anon, authenticated, service_role;

revoke all on table public.event_quotes from public, anon, authenticated;

create or replace function public.cbbs_owner_create_event_quote(
  p_enquiry_id uuid,
  p_items jsonb,
  p_deposit_percentage numeric,
  p_valid_until timestamptz,
  p_terms text,
  p_token_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $cbbs_owner_create_event_quote$
declare
  v_enquiry public.event_enquiries%rowtype;
  v_quote_id uuid;
  v_reference text;
  v_deadline timestamptz;
  v_total numeric(14,2);
  v_deposit numeric(12,2);
  v_item_count integer;
  v_invalid_count integer;
  v_item record;
  v_expired_count integer := 0;
  v_now timestamptz := clock_timestamp();
begin
  if not app_private.is_owner() then
    raise exception using errcode = '42501', message = 'Owner access required';
  end if;
  if p_enquiry_id is null
     or p_token_hash is null
     or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = '22023', message = 'A valid enquiry and secure acceptance-token hash are required';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array'
     or jsonb_array_length(p_items) < 1
     or jsonb_array_length(p_items) > 50 then
    raise exception using errcode = '22023', message = 'A quote must contain between 1 and 50 line items';
  end if;
  if p_deposit_percentage is null
     or p_deposit_percentage <= 0
     or p_deposit_percentage > 100
     or round(p_deposit_percentage, 2) <> p_deposit_percentage then
    raise exception using errcode = '22023', message = 'Deposit percentage must be between 0.01% and 100%, to two decimal places';
  end if;
  if p_valid_until is null or p_valid_until <= v_now then
    raise exception using errcode = '22023', message = 'Quote expiry must be in the future';
  end if;
  if length(coalesce(p_terms, '')) > 3000 then
    raise exception using errcode = '22001', message = 'Quote terms must be 3,000 characters or fewer';
  end if;

  select * into v_enquiry
  from public.event_enquiries
  where id = p_enquiry_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Event enquiry was not found';
  end if;
  if v_enquiry.status = 'quoted' then
    update public.event_quotes
    set status = 'expired'
    where enquiry_id = p_enquiry_id
      and status = 'sent'
      and valid_until <= v_now;
    get diagnostics v_expired_count = row_count;

    if v_expired_count > 0 then
      update app_private.event_quote_acceptance_tokens t
      set revoked_at = v_now
      from public.event_quotes q
      where q.id = t.quote_id
        and q.enquiry_id = p_enquiry_id
        and q.status = 'expired'
        and t.revoked_at is null;
      update public.event_enquiries set status = 'under_review' where id = p_enquiry_id;
      v_enquiry.status := 'under_review';
    end if;
  end if;

  if v_enquiry.status <> 'under_review' then
    raise exception using errcode = '23514', message = 'Move the event enquiry under review or let its previous quote expire before issuing a new quote';
  end if;
  if exists (select 1 from public.event_bookings eb
             join public.event_quotes eq on eq.id = eb.quote_id
             where eq.enquiry_id = p_enquiry_id) then
    raise exception using errcode = '23514', message = 'This enquiry already has an event booking; a new quote cannot replace it';
  end if;

  v_deadline := app_private.cbbs_final_payment_deadline(v_enquiry.event_date);
  if v_deadline <= v_now then
    raise exception using errcode = '23514', message = 'The seven-day final payment deadline has already passed for this event date';
  end if;
  if p_valid_until > v_deadline then
    raise exception using errcode = '23514', message = 'Quote expiry cannot extend beyond the seven-day final payment deadline';
  end if;

  select count(*)::integer,
         count(*) filter (
           where description is null
              or length(btrim(description)) not between 1 and 200
              or quantity is null
              or quantity not between 1 and 1000
              or unit_amount is null
              or unit_amount < 0
              or round(unit_amount, 2) <> unit_amount
         )::integer,
         round(coalesce(sum(quantity * unit_amount), 0), 2)
  into v_item_count, v_invalid_count, v_total
  from jsonb_to_recordset(p_items)
    as item(description text, quantity integer, unit_amount numeric);

  if v_item_count <> jsonb_array_length(p_items) or v_invalid_count <> 0 then
    raise exception using errcode = '22023', message = 'Each quote item needs a description, quantity and valid two-decimal unit amount';
  end if;
  if v_total <= 0 or v_total > 9999999999.99 then
    raise exception using errcode = '22023', message = 'Quote total must be greater than zero and within the supported ZAR amount';
  end if;

  v_deposit := round(v_total * p_deposit_percentage / 100, 2);
  if v_deposit <= 0 or v_deposit > v_total then
    raise exception using errcode = '22023', message = 'The calculated deposit must be greater than zero and no more than the quote total';
  end if;

  -- Only one live quote may be awaiting customer response for an enquiry.
  update public.event_quotes
  set status = 'superseded'
  where enquiry_id = p_enquiry_id
    and status in ('draft', 'sent');

  update app_private.event_quote_acceptance_tokens t
  set revoked_at = v_now
  from public.event_quotes q
  where q.id = t.quote_id
    and q.enquiry_id = p_enquiry_id
    and q.status = 'superseded'
    and t.revoked_at is null;

  v_reference := 'CBBS-EV-' ||
    to_char(v_now at time zone 'Africa/Johannesburg', 'YYYYMMDD') ||
    '-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));

  insert into public.event_quotes(
    enquiry_id, quote_reference, total_amount, deposit_percentage,
    valid_until, terms, status, created_by, sent_at
  ) values (
    p_enquiry_id, v_reference, v_total, p_deposit_percentage,
    p_valid_until, nullif(btrim(p_terms), ''), 'sent', auth.uid(), v_now
  )
  returning id into v_quote_id;

  insert into public.event_quote_items(quote_id, description, quantity, unit_amount)
  select v_quote_id, btrim(item.description), item.quantity, item.unit_amount
  from jsonb_to_recordset(p_items)
    as item(description text, quantity integer, unit_amount numeric);

  insert into app_private.event_quote_acceptance_tokens(
    quote_id, token_hash, expires_at, created_by
  ) values (
    v_quote_id, p_token_hash, p_valid_until, auth.uid()
  );

  update public.event_enquiries
  set status = 'quoted'
  where id = p_enquiry_id;

  insert into public.audit_events(actor_user_id, action, entity_type, entity_id, details)
  values (
    auth.uid(), 'event_quote.issued', 'event_quote', v_quote_id,
    jsonb_build_object(
      'enquiry_id', p_enquiry_id,
      'quote_reference', v_reference,
      'total_amount', v_total,
      'deposit_percentage', p_deposit_percentage,
      'deposit_amount', v_deposit,
      'item_count', v_item_count,
      'valid_until', p_valid_until,
      'final_payment_deadline_at', v_deadline
    )
  );

  return jsonb_build_object(
    'quote_id', v_quote_id,
    'quote_reference', v_reference,
    'total_amount', v_total,
    'deposit_amount', v_deposit,
    'valid_until', p_valid_until,
    'status', 'sent'
  );
end;
$cbbs_owner_create_event_quote$;

create or replace function public.cbbs_owner_reissue_event_quote_link(
  p_quote_id uuid,
  p_token_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $cbbs_owner_reissue_event_quote_link$
declare
  v_quote public.event_quotes%rowtype;
  v_now timestamptz := clock_timestamp();
begin
  if not app_private.is_owner() then
    raise exception using errcode = '42501', message = 'Owner access required';
  end if;
  if p_quote_id is null or p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = '22023', message = 'A valid quote and secure acceptance-token hash are required';
  end if;

  select * into v_quote
  from public.event_quotes
  where id = p_quote_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Event quote was not found';
  end if;
  if v_quote.status = 'sent' and (v_quote.valid_until is null or v_quote.valid_until <= v_now) then
    update public.event_quotes set status = 'expired' where id = v_quote.id;
    update public.event_enquiries set status = 'under_review'
    where id = v_quote.enquiry_id and status = 'quoted';
    update app_private.event_quote_acceptance_tokens
    set revoked_at = v_now where quote_id = v_quote.id and revoked_at is null;
    return jsonb_build_object('status', 'expired');
  end if;

  if v_quote.status <> 'sent' then
    raise exception using errcode = '23514', message = 'Only a current quote awaiting customer response can receive a new link';
  end if;

  insert into app_private.event_quote_acceptance_tokens(
    quote_id, token_hash, expires_at, responded_at, revoked_at, created_by, created_at
  ) values (
    v_quote.id, p_token_hash, v_quote.valid_until, null, null, auth.uid(), v_now
  )
  on conflict (quote_id) do update
  set token_hash = excluded.token_hash,
      expires_at = excluded.expires_at,
      responded_at = null,
      revoked_at = null,
      created_by = excluded.created_by,
      created_at = excluded.created_at;

  insert into public.audit_events(actor_user_id, action, entity_type, entity_id, details)
  values (
    auth.uid(), 'event_quote.acceptance_link_reissued', 'event_quote', v_quote.id,
    jsonb_build_object('quote_reference', v_quote.quote_reference, 'expires_at', v_quote.valid_until)
  );

  return jsonb_build_object(
    'quote_id', v_quote.id,
    'quote_reference', v_quote.quote_reference,
    'valid_until', v_quote.valid_until
  );
end;
$cbbs_owner_reissue_event_quote_link$;

create or replace function public.cbbs_allow_public_event_quote_request(
  p_request_fingerprint text
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog
as $cbbs_allow_public_event_quote_request$
declare
  v_attempt_count integer;
begin
  if p_request_fingerprint is null or p_request_fingerprint !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = '22023', message = 'A valid request fingerprint is required';
  end if;

  delete from app_private.cbbs_public_event_quote_rate_limits
  where updated_at < clock_timestamp() - interval '24 hours';

  insert into app_private.cbbs_public_event_quote_rate_limits as current_limit (
    request_fingerprint, window_started_at, attempt_count, updated_at
  ) values (
    p_request_fingerprint, clock_timestamp(), 1, clock_timestamp()
  )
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

  return v_attempt_count <= 30;
end;
$cbbs_allow_public_event_quote_request$;

create or replace function public.cbbs_public_get_event_quote(
  p_token_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $cbbs_public_get_event_quote$
declare
  v_token app_private.event_quote_acceptance_tokens%rowtype;
  v_quote public.event_quotes%rowtype;
  v_enquiry public.event_enquiries%rowtype;
  v_customer public.customers%rowtype;
  v_deadline timestamptz;
  v_items jsonb;
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('status', 'unavailable');
  end if;

  select * into v_token
  from app_private.event_quote_acceptance_tokens
  where token_hash = p_token_hash
  for update;
  if not found or v_token.revoked_at is not null then
    return jsonb_build_object('status', 'unavailable');
  end if;

  select * into v_quote
  from public.event_quotes
  where id = v_token.quote_id
  for update;
  if not found then
    return jsonb_build_object('status', 'unavailable');
  end if;

  if v_quote.status = 'sent'
     and (v_quote.valid_until is null
       or v_quote.valid_until <= clock_timestamp()
       or v_token.expires_at <= clock_timestamp()) then
    update public.event_quotes set status = 'expired' where id = v_quote.id;
    update public.event_enquiries
    set status = 'under_review'
    where id = v_quote.enquiry_id and status = 'quoted';
    update app_private.event_quote_acceptance_tokens
    set revoked_at = clock_timestamp()
    where quote_id = v_quote.id;
    return jsonb_build_object('status', 'expired');
  end if;

  if v_quote.status not in ('sent', 'accepted', 'declined') then
    return jsonb_build_object('status', 'unavailable');
  end if;

  select * into v_enquiry from public.event_enquiries where id = v_quote.enquiry_id;
  select * into v_customer from public.customers where id = v_enquiry.customer_id;
  v_deadline := app_private.cbbs_final_payment_deadline(v_enquiry.event_date);

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'description', i.description,
      'quantity', i.quantity,
      'unit_amount', i.unit_amount,
      'line_total', i.line_total
    ) order by i.created_at, i.id
  ), '[]'::jsonb)
  into v_items
  from public.event_quote_items i
  where i.quote_id = v_quote.id;

  return jsonb_build_object(
    'status', v_quote.status,
    'quote_reference', v_quote.quote_reference,
    'customer_name', v_customer.full_name,
    'event_type', v_enquiry.event_type,
    'event_date', v_enquiry.event_date,
    'venue_name', v_enquiry.venue_name,
    'venue_address', v_enquiry.venue_address,
    'group_size', v_enquiry.group_size,
    'preferred_completion_time', v_enquiry.preferred_completion_time,
    'total_amount', v_quote.total_amount,
    'deposit_percentage', v_quote.deposit_percentage,
    'deposit_amount', round(v_quote.total_amount * v_quote.deposit_percentage / 100, 2),
    'final_payment_deadline_at', v_deadline,
    'valid_until', v_quote.valid_until,
    'terms', v_quote.terms,
    'customer_response_note', v_quote.customer_response_note,
    'items', v_items
  );
end;
$cbbs_public_get_event_quote$;

create or replace function public.cbbs_public_respond_to_event_quote(
  p_token_hash text,
  p_decision text,
  p_customer_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $cbbs_public_respond_to_event_quote$
declare
  v_token app_private.event_quote_acceptance_tokens%rowtype;
  v_quote public.event_quotes%rowtype;
  v_enquiry public.event_enquiries%rowtype;
  v_decision text := lower(coalesce(p_decision, ''));
  v_note text := nullif(btrim(p_customer_note), '');
  v_now timestamptz := clock_timestamp();
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$'
     or v_decision not in ('accepted', 'declined') then
    raise exception using errcode = '22023', message = 'A valid quote response is required';
  end if;
  if length(coalesce(v_note, '')) > 1000 then
    raise exception using errcode = '22001', message = 'Your note must be 1,000 characters or fewer';
  end if;

  select * into v_token
  from app_private.event_quote_acceptance_tokens
  where token_hash = p_token_hash
  for update;
  if not found or v_token.revoked_at is not null then
    raise exception using errcode = 'P0002', message = 'This quote link is not available';
  end if;

  select * into v_quote
  from public.event_quotes
  where id = v_token.quote_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'This quote link is not available';
  end if;

  if v_token.responded_at is not null then
    if v_quote.status = v_decision then
      return jsonb_build_object('status', v_quote.status, 'already_recorded', true);
    end if;
    raise exception using errcode = '23514', message = 'A response has already been recorded for this quote';
  end if;

  if v_quote.status <> 'sent' then
    raise exception using errcode = '23514', message = 'This quote is no longer awaiting a response';
  end if;

  if v_quote.valid_until is null
     or v_quote.valid_until <= v_now
     or v_token.expires_at <= v_now then
    update public.event_quotes set status = 'expired' where id = v_quote.id;
    update public.event_enquiries
    set status = 'under_review'
    where id = v_quote.enquiry_id and status = 'quoted';
    update app_private.event_quote_acceptance_tokens
    set revoked_at = v_now
    where quote_id = v_quote.id;
    return jsonb_build_object('status', 'expired');
  end if;

  select * into v_enquiry
  from public.event_enquiries
  where id = v_quote.enquiry_id
  for update;
  if not found or v_enquiry.status <> 'quoted' then
    raise exception using errcode = '23514', message = 'This event enquiry is no longer awaiting a quote response';
  end if;

  update public.event_quotes
  set status = v_decision,
      accepted_at = case when v_decision = 'accepted' then v_now else null end,
      declined_at = case when v_decision = 'declined' then v_now else null end,
      customer_response_note = v_note
  where id = v_quote.id;

  update public.event_enquiries
  set status = case when v_decision = 'accepted' then 'accepted' else 'under_review' end
  where id = v_enquiry.id;

  update app_private.event_quote_acceptance_tokens
  set responded_at = v_now
  where quote_id = v_quote.id;

  insert into public.audit_events(actor_user_id, action, entity_type, entity_id, details)
  values (
    null,
    case when v_decision = 'accepted' then 'event_quote.customer_accepted' else 'event_quote.customer_declined' end,
    'event_quote',
    v_quote.id,
    jsonb_build_object(
      'enquiry_id', v_enquiry.id,
      'quote_reference', v_quote.quote_reference,
      'response', v_decision,
      'customer_note_provided', v_note is not null
    )
  );

  insert into public.notification_outbox(
    idempotency_key, event_type, recipient_name, channel, payload, purpose
  ) values (
    'event-quote:' || v_quote.id::text || ':' || v_decision || ':owner',
    case when v_decision = 'accepted' then 'event.quote_accepted' else 'event.quote_declined' end,
    'CBBS owner',
    'internal',
    jsonb_build_object(
      'quote_id', v_quote.id,
      'quote_reference', v_quote.quote_reference,
      'enquiry_id', v_enquiry.id,
      'event_date', v_enquiry.event_date,
      'total_amount', v_quote.total_amount,
      'customer_note_provided', v_note is not null
    ),
    'transactional'
  ) on conflict (idempotency_key) do nothing;

  return jsonb_build_object('status', v_decision, 'already_recorded', false);
end;
$cbbs_public_respond_to_event_quote$;

create or replace function public.cbbs_owner_confirm_event_booking(
  p_quote_id uuid,
  p_starts_at timestamptz,
  p_ends_at timestamptz
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog
as $cbbs_owner_confirm_event_booking$
declare
  v_quote public.event_quotes%rowtype;
  v_enquiry public.event_enquiries%rowtype;
  v_booking_id uuid;
  v_existing public.event_bookings%rowtype;
  v_deadline timestamptz;
  v_now timestamptz := clock_timestamp();
begin
  if not app_private.is_owner() then
    raise exception using errcode = '42501', message = 'Owner access required';
  end if;
  if p_quote_id is null or p_starts_at is null or p_ends_at is null or p_ends_at <= p_starts_at then
    raise exception using errcode = '22023', message = 'A quote and a valid event start/end time are required';
  end if;

  select * into v_quote
  from public.event_quotes
  where id = p_quote_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Event quote was not found';
  end if;

  select * into v_enquiry
  from public.event_enquiries
  where id = v_quote.enquiry_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Event enquiry was not found';
  end if;

  select * into v_existing
  from public.event_bookings
  where quote_id = v_quote.id
  for update;
  if found then
    if v_existing.status = 'confirmed'
       and exists (
         select 1 from public.calendar_allocations ca
         where ca.event_booking_id = v_existing.id and ca.status = 'reserved'
       ) then
      return v_existing.id;
    end if;
    raise exception using errcode = '23514', message = 'This quote already has an event booking that requires owner review';
  end if;

  if v_quote.status <> 'accepted'
     or v_quote.accepted_at is null
     or v_enquiry.status <> 'accepted' then
    raise exception using errcode = '23514', message = 'The customer must accept this quote before the owner confirms the event booking';
  end if;

  if (p_starts_at at time zone 'Africa/Johannesburg')::date <> v_enquiry.event_date
     or p_starts_at <= v_now then
    raise exception using errcode = '23514', message = 'Event start time must be in the future on the accepted event date';
  end if;

  v_deadline := app_private.cbbs_final_payment_deadline(v_enquiry.event_date);
  if v_deadline <= v_now then
    raise exception using errcode = '23514', message = 'The seven-day final payment deadline has already passed';
  end if;

  perform app_private.lock_calendar_interval(p_starts_at, p_ends_at);

  if exists (
    select 1 from public.calendar_blocks b
    where b.is_active
      and tstzrange(b.starts_at, b.ends_at, '[)') &&
          tstzrange(p_starts_at, p_ends_at, '[)')
  ) then
    raise exception using errcode = '23P01', message = 'Event time overlaps an owner calendar block';
  end if;

  if exists (
    select 1 from public.calendar_allocations ca
    where ca.status = 'reserved'
      and tstzrange(ca.starts_at, ca.ends_at, '[)') &&
          tstzrange(p_starts_at, p_ends_at, '[)')
  ) then
    raise exception using errcode = '23P01', message = 'Event time is no longer available';
  end if;

  insert into public.event_bookings(
    quote_id, customer_id, status, event_date, starts_at, ends_at,
    group_size, confirmed_at, payment_deadline_at
  ) values (
    v_quote.id, v_enquiry.customer_id, 'confirmed', v_enquiry.event_date,
    p_starts_at, p_ends_at, v_enquiry.group_size, v_now, v_deadline
  )
  returning id into v_booking_id;

  insert into public.event_booking_items(
    event_booking_id, description, quantity, unit_amount
  )
  select v_booking_id, description, quantity, unit_amount
  from public.event_quote_items
  where quote_id = v_quote.id
  order by created_at, id;

  insert into public.calendar_allocations(
    event_booking_id, starts_at, ends_at, units, status
  ) values (
    v_booking_id, p_starts_at, p_ends_at, 1, 'reserved'
  );

  insert into public.payment_obligations(
    event_booking_id, obligation_type, description, required_amount, due_at, created_by
  ) values (
    v_booking_id,
    'event',
    'Event quote ' || v_quote.quote_reference || ' total, including the agreed deposit',
    v_quote.total_amount,
    v_deadline,
    auth.uid()
  );

  insert into public.audit_events(actor_user_id, action, entity_type, entity_id, details)
  values (
    auth.uid(), 'event_booking.owner_confirmed', 'event_booking', v_booking_id,
    jsonb_build_object(
      'quote_id', v_quote.id,
      'quote_reference', v_quote.quote_reference,
      'enquiry_id', v_enquiry.id,
      'event_date', v_enquiry.event_date,
      'starts_at', p_starts_at,
      'ends_at', p_ends_at,
      'group_size', v_enquiry.group_size,
      'total_amount', v_quote.total_amount,
      'deposit_percentage', v_quote.deposit_percentage,
      'payment_deadline_at', v_deadline
    )
  );

  insert into public.notification_outbox(
    idempotency_key, event_type, recipient_name, channel, payload, purpose
  ) values (
    'event-booking:' || v_booking_id::text || ':confirmed:owner',
    'event.booking_confirmed',
    'CBBS owner',
    'internal',
    jsonb_build_object(
      'event_booking_id', v_booking_id,
      'quote_reference', v_quote.quote_reference,
      'event_date', v_enquiry.event_date,
      'starts_at', p_starts_at,
      'ends_at', p_ends_at,
      'payment_deadline_at', v_deadline
    ),
    'transactional'
  ) on conflict (idempotency_key) do nothing;

  return v_booking_id;
end;
$cbbs_owner_confirm_event_booking$;

-- Replace the owner-only projection with quote, acceptance and booking state.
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
    raise exception using errcode = '22023', message = 'Event enquiry limit must be between 1 and 100';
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
      'updated_at', e.updated_at,
      'quotes', coalesce((
        select jsonb_agg(
          jsonb_build_object(
            'quote_id', q.id,
            'quote_reference', q.quote_reference,
            'total_amount', q.total_amount,
            'deposit_percentage', q.deposit_percentage,
            'deposit_amount', round(q.total_amount * q.deposit_percentage / 100, 2),
            'valid_until', q.valid_until,
            'terms', q.terms,
            'status', q.status,
            'sent_at', q.sent_at,
            'accepted_at', q.accepted_at,
            'declined_at', q.declined_at,
            'customer_response_note', q.customer_response_note,
            'has_active_acceptance_link', exists (
              select 1 from app_private.event_quote_acceptance_tokens t
              where t.quote_id = q.id
                and t.revoked_at is null
                and t.expires_at > clock_timestamp()
            ),
            'items', coalesce((
              select jsonb_agg(
                jsonb_build_object(
                  'description', i.description,
                  'quantity', i.quantity,
                  'unit_amount', i.unit_amount,
                  'line_total', i.line_total
                ) order by i.created_at, i.id
              )
              from public.event_quote_items i
              where i.quote_id = q.id
            ), '[]'::jsonb),
            'booking', (
              select jsonb_build_object(
                'booking_id', eb.id,
                'status', eb.status,
                'event_date', eb.event_date,
                'starts_at', eb.starts_at,
                'ends_at', eb.ends_at,
                'confirmed_at', eb.confirmed_at,
                'payment_deadline_at', eb.payment_deadline_at,
                'cancellation_reason', eb.cancellation_reason
              )
              from public.event_bookings eb
              where eb.quote_id = q.id
            )
          ) order by q.created_at desc, q.id desc
        )
        from (
          select * from public.event_quotes
          where enquiry_id = e.id
          order by created_at desc, id desc
          limit 10
        ) q
      ), '[]'::jsonb)
    ) order by e.created_at desc, e.id desc
  ), '[]'::jsonb)
  into v_enquiries
  from (
    select * from public.event_enquiries
    order by created_at desc, id desc
    limit p_limit
  ) e
  join public.customers c on c.id = e.customer_id;

  return jsonb_build_object('enquiries', v_enquiries);
end;
$cbbs_owner_event_enquiry_workspace$;

-- Extend the aggregate dashboard with customer-accepted quotes awaiting owner confirmation.
drop function public.cbbs_owner_operational_dashboard_summary();
create function public.cbbs_owner_operational_dashboard_summary()
returns table (
  pending_appointment_requests bigint,
  pending_reschedule_requests bigint,
  customer_records_added_last_7_days bigint,
  pending_event_enquiries bigint,
  accepted_event_quotes_pending_confirmation bigint,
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
      select count(*)::bigint from public.appointments a
      where a.status in ('requested', 'awaiting_review')
    ),
    (
      select count(*)::bigint from public.appointment_reschedule_requests r
      where r.status = 'pending'
    ),
    (
      select count(*)::bigint from public.customers c
      where c.created_at >= now() - interval '7 days' and c.created_at <= now()
    ),
    (
      select count(*)::bigint from public.event_enquiries e
      where e.status in ('submitted', 'under_review')
    ),
    (
      select count(*)::bigint
      from public.event_quotes q
      where q.status = 'accepted'
        and not exists (select 1 from public.event_bookings eb where eb.quote_id = q.id)
    ),
    (
      select count(*)::bigint from public.notification_outbox n
      where n.channel = 'internal' and n.purpose = 'transactional'
        and n.owner_read_at is null and n.event_type like '%payment%'
    ),
    public.cbbs_owner_unread_notification_count();
end;
$cbbs_owner_operational_dashboard_summary$;

revoke all on function public.cbbs_owner_create_event_quote(uuid, jsonb, numeric, timestamptz, text, text)
  from public, anon;
grant execute on function public.cbbs_owner_create_event_quote(uuid, jsonb, numeric, timestamptz, text, text)
  to authenticated;
revoke all on function public.cbbs_owner_reissue_event_quote_link(uuid, text)
  from public, anon;
grant execute on function public.cbbs_owner_reissue_event_quote_link(uuid, text)
  to authenticated;
revoke all on function public.cbbs_owner_confirm_event_booking(uuid, timestamptz, timestamptz)
  from public, anon;
grant execute on function public.cbbs_owner_confirm_event_booking(uuid, timestamptz, timestamptz)
  to authenticated;

revoke all on function public.cbbs_allow_public_event_quote_request(text)
  from public, anon, authenticated;
grant execute on function public.cbbs_allow_public_event_quote_request(text)
  to service_role;
revoke all on function public.cbbs_public_get_event_quote(text)
  from public, anon, authenticated;
grant execute on function public.cbbs_public_get_event_quote(text)
  to service_role;
revoke all on function public.cbbs_public_respond_to_event_quote(text, text, text)
  from public, anon, authenticated;
grant execute on function public.cbbs_public_respond_to_event_quote(text, text, text)
  to service_role;

revoke all on function public.cbbs_owner_event_enquiry_workspace(integer)
  from public, anon;
grant execute on function public.cbbs_owner_event_enquiry_workspace(integer)
  to authenticated;

revoke all on function public.cbbs_owner_operational_dashboard_summary()
  from public, anon;
grant execute on function public.cbbs_owner_operational_dashboard_summary()
  to authenticated;

comment on function public.cbbs_owner_create_event_quote(uuid, jsonb, numeric, timestamptz, text, text) is
  'Owner-only itemized event quote creation. Issues a short-lived single-customer bearer link but sends no email or WhatsApp message.';
comment on function public.cbbs_public_get_event_quote(text) is
  'Service-role-only public quote projection. The verified quote Edge Function supplies a SHA-256 token hash; no contact details are returned.';
comment on function public.cbbs_public_respond_to_event_quote(text, text, text) is
  'Service-role-only customer quote acceptance/decline. Acceptance changes quote/enquiry status only and never creates or reserves an event booking.';
comment on function public.cbbs_owner_confirm_event_booking(uuid, timestamptz, timestamptz) is
  'Owner-only final event confirmation. Requires customer quote acceptance, checks time conflicts and final-payment deadline, then creates the booking, calendar allocation and payment obligation.';

commit;
