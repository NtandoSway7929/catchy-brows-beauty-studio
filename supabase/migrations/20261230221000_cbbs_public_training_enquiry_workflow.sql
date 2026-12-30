-- CBBS: public training enquiry intake, rate limiting, and owner triage RPCs.
-- Supports the enquiry-led training workflow:
-- Customer enquiry -> Owner review -> Requirements assessment -> Quotation/agreement -> Payment -> Confirmation -> Completion.

begin;

create table public.training_enquiries (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null
    references public.customers(id) on delete restrict,
  training_interest text not null
    check (length(btrim(training_interest)) between 2 and 240),
  preferred_date date,
  customer_message text
    check (customer_message is null or length(customer_message) <= 2000),
  status text not null default 'submitted'
    check (status in ('submitted', 'under_review', 'quoted', 'enrolled', 'declined', 'withdrawn')),
  quoted_amount numeric(12,2)
    check (quoted_amount is null or quoted_amount >= 0),
  currency char(3) not null default 'ZAR' check (currency = 'ZAR'),
  payment_deadline_at timestamptz,
  owner_response text
    check (owner_response is null or length(owner_response) <= 2000),
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz,
  idempotency_key text unique
    check (idempotency_key is null or length(idempotency_key) between 1 and 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index training_enquiries_status_created_idx
  on public.training_enquiries(status, created_at desc);

create index training_enquiries_customer_idx
  on public.training_enquiries(customer_id, created_at desc);

alter table public.training_enquiries enable row level security;
revoke all on public.training_enquiries from public, anon, authenticated;
grant select, insert, update on public.training_enquiries to service_role;

create trigger trg_training_enquiries_updated_at
  before update on public.training_enquiries
  for each row execute function app_private.set_updated_at();

create table app_private.cbbs_public_training_enquiry_rate_limits (
  request_fingerprint text primary key
    check (request_fingerprint ~ '^[0-9a-f]{64}$'),
  window_started_at timestamptz not null,
  attempt_count integer not null check (attempt_count >= 1),
  updated_at timestamptz not null default clock_timestamp()
);

alter table app_private.cbbs_public_training_enquiry_rate_limits
  enable row level security;

create index cbbs_public_training_enquiry_rate_limits_updated_idx
  on app_private.cbbs_public_training_enquiry_rate_limits(updated_at);

revoke all on table app_private.cbbs_public_training_enquiry_rate_limits
  from public, anon, authenticated, service_role;

create or replace function public.cbbs_allow_public_training_enquiry(
  p_request_fingerprint text
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_attempt_count integer;
begin
  if p_request_fingerprint is null
     or p_request_fingerprint !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = '22023',
      message = 'A valid request fingerprint is required';
  end if;

  delete from app_private.cbbs_public_training_enquiry_rate_limits
  where updated_at < clock_timestamp() - interval '24 hours';

  insert into app_private.cbbs_public_training_enquiry_rate_limits as current_limit (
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
$$;

revoke all on function public.cbbs_allow_public_training_enquiry(text) from public, anon, authenticated;
grant execute on function public.cbbs_allow_public_training_enquiry(text) to service_role;

create or replace function public.cbbs_submit_public_training_enquiry(
  p_full_name text,
  p_contact text,
  p_training_interest text,
  p_preferred_date date,
  p_customer_message text,
  p_idempotency_key uuid
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_full_name text := nullif(btrim(p_full_name), '');
  v_contact text := nullif(btrim(p_contact), '');
  v_interest text := nullif(btrim(p_training_interest), '');
  v_message text := nullif(btrim(p_customer_message), '');
  v_email text;
  v_phone text;
  v_phone_digits text;
  v_today date := (clock_timestamp() at time zone 'Africa/Johannesburg')::date;
  v_customer_id uuid;
  v_enquiry_id uuid;
  v_existing_id uuid;
begin
  if p_idempotency_key is null then
    raise exception using errcode = '22023', message = 'A request identifier is required';
  end if;

  perform pg_advisory_xact_lock(
    hashtext('cbbs-training-enquiry-idempotency:' || p_idempotency_key::text)
  );
  select id into v_existing_id
  from public.training_enquiries
  where idempotency_key = p_idempotency_key::text;
  if found then
    return v_existing_id;
  end if;

  if v_full_name is null or length(v_full_name) < 2 or length(v_full_name) > 160 then
    raise exception using errcode = '22023', message = 'Enter a name between 2 and 160 characters';
  end if;
  if v_contact is null or length(v_contact) > 254 then
    raise exception using errcode = '22023', message = 'Enter a valid email address or contact number';
  end if;
  if v_interest is null or length(v_interest) < 2 or length(v_interest) > 240 then
    raise exception using errcode = '22023', message = 'Enter a training interest between 2 and 240 characters';
  end if;
  if p_preferred_date is not null and p_preferred_date < v_today then
    raise exception using errcode = '23514', message = 'Preferred training date cannot be in the past';
  end if;
  if length(coalesce(v_message, '')) > 2000 then
    raise exception using errcode = '22001', message = 'Training message must be 2,000 characters or fewer';
  end if;

  if position('@' in v_contact) > 0 then
    if v_contact !~* '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then
      raise exception using errcode = '22023', message = 'Enter a valid email address or contact number';
    end if;
    v_email := lower(v_contact);
  else
    if v_contact !~ '^[+0-9(). -]{7,24}$' then
      raise exception using errcode = '22023', message = 'Enter a valid email address or contact number';
    end if;
    v_phone_digits := regexp_replace(v_contact, '[^0-9]', '', 'g');
    if length(v_phone_digits) < 7 or length(v_phone_digits) > 15 then
      raise exception using errcode = '22023', message = 'Enter a valid email address or contact number';
    end if;
    v_phone := v_contact;
  end if;

  insert into public.customers(full_name, email, phone)
  values (v_full_name, v_email, v_phone)
  returning id into v_customer_id;

  insert into public.training_enquiries(
    customer_id, training_interest, preferred_date, customer_message, idempotency_key
  ) values (
    v_customer_id, v_interest, p_preferred_date, v_message, p_idempotency_key::text
  )
  returning id into v_enquiry_id;

  -- Internal owner inbox notification
  insert into public.notification_outbox(
    idempotency_key, event_type, channel, recipient_name, payload, status
  ) values (
    'training-enquiry:' || v_enquiry_id::text || ':owner-submitted',
    'owner.training_enquiry_submitted',
    'internal',
    'CBBS Studio Owner',
    jsonb_build_object(
      'training_enquiry_id', v_enquiry_id,
      'customer_name', v_full_name,
      'training_interest', v_interest,
      'preferred_date', p_preferred_date
    ),
    'pending'
  ) on conflict (idempotency_key) do nothing;

  -- Transactional email acknowledgement if email was provided
  if v_email is not null then
    insert into public.notification_outbox(
      idempotency_key, event_type, channel, customer_id,
      recipient_name, recipient_email, payload, status
    ) values (
      'training-enquiry:' || v_enquiry_id::text || ':customer-ack:email',
      'training_enquiry.received',
      'email',
      v_customer_id,
      v_full_name,
      v_email,
      jsonb_build_object(
        'training_enquiry_id', v_enquiry_id,
        'training_interest', v_interest,
        'preferred_date', p_preferred_date
      ),
      'pending'
    ) on conflict (idempotency_key) do nothing;
  end if;

  insert into public.audit_events(actor_user_id, action, entity_type, entity_id, details)
  values (
    null,
    'training_enquiry.submitted',
    'training_enquiry',
    v_enquiry_id,
    jsonb_build_object('training_interest', v_interest, 'preferred_date', p_preferred_date)
  );

  return v_enquiry_id;
end;
$$;

revoke all on function public.cbbs_submit_public_training_enquiry(text, text, text, date, text, uuid) from public, anon, authenticated;
grant execute on function public.cbbs_submit_public_training_enquiry(text, text, text, date, text, uuid) to service_role;

-- Owner AAL2 RPC: list training enquiries.
create or replace function public.cbbs_owner_list_training_enquiries(p_limit integer default 50)
returns table (
  id uuid,
  customer_id uuid,
  customer_name text,
  customer_email text,
  customer_phone text,
  training_interest text,
  preferred_date date,
  customer_message text,
  status text,
  quoted_amount numeric,
  currency char(3),
  payment_deadline_at timestamptz,
  owner_response text,
  reviewed_at timestamptz,
  created_at timestamptz
)
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200);
begin
  if not app_private.is_owner() then
    raise exception using errcode = '42501', message = 'Owner authorization required';
  end if;

  return query
  select
    te.id,
    te.customer_id,
    c.full_name as customer_name,
    c.email as customer_email,
    c.phone as customer_phone,
    te.training_interest,
    te.preferred_date,
    te.customer_message,
    te.status,
    te.quoted_amount,
    te.currency,
    te.payment_deadline_at,
    te.owner_response,
    te.reviewed_at,
    te.created_at
  from public.training_enquiries te
  join public.customers c on c.id = te.customer_id
  order by te.created_at desc
  limit v_limit;
end;
$$;

revoke all on function public.cbbs_owner_list_training_enquiries(integer) from public, anon, authenticated;
grant execute on function public.cbbs_owner_list_training_enquiries(integer) to authenticated;

-- Owner AAL2 RPC: update training enquiry status, response, and quotation.
create or replace function public.cbbs_owner_update_training_enquiry(
  p_enquiry_id uuid,
  p_status text,
  p_owner_response text default null,
  p_quoted_amount numeric default null,
  p_payment_deadline_at timestamptz default null
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_existing public.training_enquiries%rowtype;
begin
  if not app_private.is_owner() then
    raise exception using errcode = '42501', message = 'Owner authorization required';
  end if;

  if p_status not in ('under_review', 'quoted', 'enrolled', 'declined', 'withdrawn') then
    raise exception using errcode = '22023', message = 'Invalid training enquiry status';
  end if;
  if p_quoted_amount is not null and p_quoted_amount < 0 then
    raise exception using errcode = '22023', message = 'Quoted amount cannot be negative';
  end if;

  select * into v_existing
  from public.training_enquiries
  where id = p_enquiry_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'Training enquiry not found';
  end if;

  update public.training_enquiries
  set status = p_status,
      owner_response = coalesce(nullif(btrim(p_owner_response), ''), owner_response),
      quoted_amount = coalesce(p_quoted_amount, quoted_amount),
      payment_deadline_at = coalesce(p_payment_deadline_at, payment_deadline_at),
      reviewed_by = auth.uid(),
      reviewed_at = clock_timestamp()
  where id = p_enquiry_id;

  insert into public.audit_events(actor_user_id, action, entity_type, entity_id, details)
  values (
    auth.uid(),
    'training_enquiry.updated',
    'training_enquiry',
    p_enquiry_id,
    jsonb_build_object(
      'previous_status', v_existing.status,
      'new_status', p_status,
      'quoted_amount', coalesce(p_quoted_amount, v_existing.quoted_amount),
      'payment_deadline_at', coalesce(p_payment_deadline_at, v_existing.payment_deadline_at)
    )
  );

  return p_enquiry_id;
end;
$$;

revoke all on function public.cbbs_owner_update_training_enquiry(uuid, text, text, numeric, timestamptz) from public, anon, authenticated;
grant execute on function public.cbbs_owner_update_training_enquiry(uuid, text, text, numeric, timestamptz) to authenticated;

commit;
