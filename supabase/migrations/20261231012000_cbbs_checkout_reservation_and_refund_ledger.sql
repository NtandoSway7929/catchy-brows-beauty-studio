-- CBBS: Checkout reservation-first RPCs, dedicated refund ledger, deterministic
-- net-payment accounting, and refund-aware deadline calculations.
-- Forward-only migration. Do not edit or reorder previously applied migrations.

begin;

-- ============================================================================
-- 1. DEDICATED REFUND LEDGER
-- ============================================================================

create table public.payment_refunds (
  id uuid primary key default gen_random_uuid(),
  payment_transaction_id uuid not null
    references public.payment_transactions(id) on delete restrict,
  provider_name text not null check (provider_name in ('payfast', 'yoco')),
  provider_refund_reference text not null
    check (length(btrim(provider_refund_reference)) between 1 and 200),
  provider_event_key text not null
    check (length(btrim(provider_event_key)) between 1 and 200),
  amount numeric(12,2) not null check (amount > 0),
  currency char(3) not null default 'ZAR' check (currency = 'ZAR'),
  status text not null
    check (status in ('succeeded', 'failed', 'pending_reconciliation')),
  reported_refundable_amount numeric(12,2)
    check (reported_refundable_amount is null or reported_refundable_amount >= 0),
  provider_completed_at timestamptz,
  payload_sha256 text not null check (payload_sha256 ~ '^[0-9a-f]{64}$'),
  reconciliation_note text
    check (reconciliation_note is null or length(reconciliation_note) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint payment_refunds_provider_event_unique
    unique (provider_name, provider_event_key)
);

create index payment_refunds_tx_status_idx
  on public.payment_refunds(payment_transaction_id, status, provider_completed_at);

alter table public.payment_refunds enable row level security;
revoke all on public.payment_refunds from public, anon, authenticated;
grant select, insert, update on public.payment_refunds to service_role;

create trigger trg_payment_refunds_updated_at
  before update on public.payment_refunds
  for each row execute function app_private.set_updated_at();

comment on table public.payment_refunds is
  'Append-focused ledger of individual verified provider refund events (succeeded, failed, or pending_reconciliation). Original payment_transactions.amount is never mutated.';

-- ============================================================================
-- 2. DETERMINISTIC NET PAYMENT & ALLOCATION HELPERS
-- ============================================================================

-- Returns cumulative succeeded refunds for a payment transaction.
-- When p_as_of is provided, only refunds with provider_completed_at <= p_as_of are included.
create or replace function app_private.cbbs_payment_refunded_total(
  p_payment_transaction_id uuid,
  p_as_of timestamptz default null
)
returns numeric(12,2)
language sql
stable
set search_path = pg_catalog
as $$
  select coalesce(sum(pr.amount), 0)::numeric(12,2)
  from public.payment_refunds pr
  where pr.payment_transaction_id = p_payment_transaction_id
    and pr.status = 'succeeded'
    and (
      p_as_of is null
      or (pr.provider_completed_at is not null and pr.provider_completed_at <= p_as_of)
    );
$$;
revoke all on function app_private.cbbs_payment_refunded_total(uuid, timestamptz)
  from public, anon, authenticated;

-- Returns retained value of a payment transaction: original amount minus cumulative succeeded refunds.
create or replace function app_private.cbbs_payment_retained_amount(
  p_payment_transaction_id uuid,
  p_as_of timestamptz default null
)
returns numeric(12,2)
language sql
stable
set search_path = pg_catalog
as $$
  select greatest(
    pt.amount - app_private.cbbs_payment_refunded_total(pt.id, p_as_of),
    0
  )::numeric(12,2)
  from public.payment_transactions pt
  where pt.id = p_payment_transaction_id;
$$;
revoke all on function app_private.cbbs_payment_retained_amount(uuid, timestamptz)
  from public, anon, authenticated;

-- Deterministic refund distribution across allocations of a single payment transaction:
-- 1. Any unallocated portion of the payment absorbs refunds first.
-- 2. Remaining refund amount reduces allocations in deterministic reverse-chronological
--    order (created_at DESC, id DESC), capped at each allocation's allocated_amount.
-- This guarantees exact cent conservation (zero rounding drift), never produces negative
-- balances, and preserves immutability of payment_allocations rows.
create or replace function app_private.cbbs_allocation_net_amount(
  p_allocation_id uuid,
  p_as_of timestamptz default null
)
returns numeric(12,2)
language plpgsql
stable
set search_path = pg_catalog
as $$
declare
  v_tx_id uuid;
  v_tx_amount numeric(12,2);
  v_tx_status public.cbbs_payment_status;
  v_total_allocated numeric(12,2);
  v_refunded numeric(12,2);
  v_unallocated numeric(12,2);
  v_alloc_refund_remaining numeric(12,2);
  v_prior_later_allocs numeric(12,2);
  v_target_amount numeric(12,2);
  v_target_created_at timestamptz;
  v_refund_on_target numeric(12,2);
begin
  select pa.payment_transaction_id, pa.allocated_amount, pa.created_at,
         pt.amount, pt.status
    into v_tx_id, v_target_amount, v_target_created_at,
         v_tx_amount, v_tx_status
  from public.payment_allocations pa
  join public.payment_transactions pt on pt.id = pa.payment_transaction_id
  where pa.id = p_allocation_id;

  if not found then
    return 0;
  end if;

  if v_tx_status not in ('succeeded', 'partially_refunded', 'refunded') then
    return 0;
  end if;

  v_refunded := app_private.cbbs_payment_refunded_total(v_tx_id, p_as_of);
  if v_refunded <= 0 then
    return v_target_amount;
  end if;

  select coalesce(sum(pa.allocated_amount), 0)::numeric(12,2)
    into v_total_allocated
  from public.payment_allocations pa
  where pa.payment_transaction_id = v_tx_id;

  v_unallocated := greatest(v_tx_amount - v_total_allocated, 0);
  v_alloc_refund_remaining := greatest(v_refunded - v_unallocated, 0);

  if v_alloc_refund_remaining <= 0 then
    return v_target_amount;
  end if;

  -- Sum of allocations newer than this allocation (absorbs refunds before this one).
  select coalesce(sum(pa.allocated_amount), 0)::numeric(12,2)
    into v_prior_later_allocs
  from public.payment_allocations pa
  where pa.payment_transaction_id = v_tx_id
    and (pa.created_at > v_target_created_at
         or (pa.created_at = v_target_created_at and pa.id > p_allocation_id));

  v_refund_on_target := least(
    v_target_amount,
    greatest(v_alloc_refund_remaining - v_prior_later_allocs, 0)
  );

  return greatest(v_target_amount - v_refund_on_target, 0)::numeric(12,2);
end;
$$;
revoke all on function app_private.cbbs_allocation_net_amount(uuid, timestamptz)
  from public, anon, authenticated;

-- ============================================================================
-- 3. UPDATE ALLOCATION-PROTECTION & ALLOCATION-LIMIT TRIGGERS
-- ============================================================================

-- Allow allocated payment_transactions.status to transition ONLY to
-- 'partially_refunded' or 'refunded' when backed by verified succeeded rows in
-- public.payment_refunds. All other columns remain strictly immutable.
create or replace function app_private.protect_allocated_payment_transaction()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
declare
  v_refunded numeric(12,2);
begin
  if exists (
    select 1
    from public.payment_allocations pa
    where pa.payment_transaction_id = old.id
  ) then
    if row(
      new.method,
      new.provider_name,
      new.provider_transaction_reference,
      new.amount,
      new.currency,
      new.provider_completed_at,
      new.received_at,
      new.verified_at,
      new.verified_by,
      new.failure_reason_code,
      new.metadata,
      new.created_at
    ) is distinct from row(
      old.method,
      old.provider_name,
      old.provider_transaction_reference,
      old.amount,
      old.currency,
      old.provider_completed_at,
      old.received_at,
      old.verified_at,
      old.verified_by,
      old.failure_reason_code,
      old.metadata,
      old.created_at
    ) then
      raise exception using errcode = '23514',
        message = 'Allocated payment evidence is immutable; use a separately reviewed reversal and correction workflow';
    end if;

    if new.status is distinct from old.status then
      v_refunded := app_private.cbbs_payment_refunded_total(old.id, null);

      if old.status in ('succeeded', 'partially_refunded')
         and new.status = 'partially_refunded'
         and v_refunded > 0
         and v_refunded < old.amount then
        return new;
      end if;

      if old.status in ('succeeded', 'partially_refunded')
         and new.status = 'refunded'
         and v_refunded = old.amount then
        return new;
      end if;

      raise exception using errcode = '23514',
        message = 'Allocated payment evidence is immutable; use a separately reviewed reversal and correction workflow';
    end if;
  end if;

  return new;
end;
$$;
revoke all on function app_private.protect_allocated_payment_transaction() from public, anon, authenticated;

-- Update allocation limit validation to respect retained payment value and net obligation balance.
create or replace function app_private.enforce_payment_allocation_limits()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
declare
  payment_amount numeric(12,2);
  payment_retained numeric(12,2);
  payment_currency char(3);
  payment_status public.cbbs_payment_status;
  payment_method public.cbbs_payment_method;
  obligation_amount numeric(12,2);
  obligation_currency char(3);
  obligation_type text;
  allocated_to_payment numeric(12,2);
  net_allocated_to_obligation numeric(12,2);
begin
  select pt.amount, pt.currency, pt.status, pt.method
    into payment_amount, payment_currency, payment_status, payment_method
  from public.payment_transactions pt
  where pt.id = new.payment_transaction_id
  for update;

  if not found then
    raise exception using errcode = '23503', message = 'Payment transaction does not exist';
  end if;

  select po.required_amount, po.currency, po.obligation_type
    into obligation_amount, obligation_currency, obligation_type
  from public.payment_obligations po
  where po.id = new.payment_obligation_id
  for update;

  if not found then
    raise exception using errcode = '23503', message = 'Payment obligation does not exist';
  end if;

  if payment_status not in ('succeeded', 'partially_refunded') then
    raise exception using errcode = '23514', message = 'Only successful payments may be allocated';
  end if;

  if payment_currency <> obligation_currency then
    raise exception using errcode = '23514', message = 'Payment and obligation currencies must match';
  end if;

  if obligation_type in ('training','event') and payment_method = 'cash' then
    raise exception using errcode = '23514',
      message = 'Cash payments are not accepted for training or event bookings';
  end if;

  payment_retained := greatest(
    payment_amount - app_private.cbbs_payment_refunded_total(new.payment_transaction_id, null),
    0
  );

  select coalesce(sum(pa.allocated_amount), 0)
    into allocated_to_payment
  from public.payment_allocations pa
  where pa.payment_transaction_id = new.payment_transaction_id
    and pa.id <> new.id;

  select coalesce(sum(app_private.cbbs_allocation_net_amount(pa.id, null)), 0)
    into net_allocated_to_obligation
  from public.payment_allocations pa
  where pa.payment_obligation_id = new.payment_obligation_id
    and pa.id <> new.id;

  if allocated_to_payment + new.allocated_amount > payment_retained then
    raise exception using errcode = '23514', message = 'Allocation exceeds the remaining payment amount';
  end if;

  if net_allocated_to_obligation + new.allocated_amount > obligation_amount then
    raise exception using errcode = '23514', message = 'Allocation exceeds the remaining obligation balance';
  end if;

  return new;
end;
$$;
revoke all on function app_private.enforce_payment_allocation_limits() from public, anon, authenticated;

-- ============================================================================
-- 4. PART A: CHECKOUT RESERVATION, SESSION ATTACHMENT, & FAILURE RESOLUTION
-- ============================================================================

create or replace function public.cbbs_reserve_payment_checkout_attempt(
  p_obligation_id uuid,
  p_provider_name text,
  p_amount numeric,
  p_attempt_reference text,
  p_expires_at timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_ref text := nullif(btrim(coalesce(p_attempt_reference, '')), '');
  v_existing public.payment_checkout_attempts%rowtype;
  v_obligation public.payment_obligations%rowtype;
  v_net_paid numeric(12,2);
  v_outstanding numeric(12,2);
  v_tx_id uuid;
  v_attempt_id uuid;
begin
  if p_obligation_id is null then
    raise exception using errcode = '22023', message = 'Payment obligation ID is required';
  end if;
  if p_provider_name not in ('payfast', 'yoco') then
    raise exception using errcode = '22023', message = 'Unsupported payment provider';
  end if;
  if p_amount is null or p_amount <= 0 or round(p_amount, 2) <> p_amount then
    raise exception using errcode = '22023', message = 'Checkout amount must be a positive two-decimal amount';
  end if;
  if v_ref is null or length(v_ref) not between 4 and 200 then
    raise exception using errcode = '22023', message = 'A valid attempt reference is required';
  end if;

  -- Serialize idempotent retries on the same attempt reference.
  perform pg_advisory_xact_lock(hashtext('cbbs-checkout-attempt:' || v_ref));

  select * into v_existing
  from public.payment_checkout_attempts
  where attempt_reference = v_ref
  for update;

  if found then
    if v_existing.payment_obligation_id <> p_obligation_id
       or v_existing.provider_name <> p_provider_name
       or v_existing.amount <> p_amount then
      raise exception using errcode = '23514',
        message = 'Attempt reference already exists with conflicting obligation, provider or amount';
    end if;

    return jsonb_build_object(
      'checkout_attempt_id', v_existing.id,
      'payment_transaction_id', v_existing.payment_transaction_id,
      'attempt_reference', v_existing.attempt_reference,
      'provider_session_reference', v_existing.provider_session_reference,
      'status', v_existing.status,
      'amount', v_existing.amount,
      'currency', v_existing.currency,
      'idempotent_replay', true
    );
  end if;

  select * into v_obligation
  from public.payment_obligations
  where id = p_obligation_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'Payment obligation not found';
  end if;

  select coalesce(sum(app_private.cbbs_allocation_net_amount(pa.id, null)), 0)::numeric(12,2)
    into v_net_paid
  from public.payment_allocations pa
  where pa.payment_obligation_id = p_obligation_id;

  v_outstanding := greatest(v_obligation.required_amount - v_net_paid, 0);
  if p_amount > v_outstanding then
    raise exception using errcode = '23514', message = 'Checkout amount exceeds outstanding obligation balance';
  end if;

  insert into public.payment_transactions(
    method, provider_name, provider_transaction_reference, amount, currency, status
  ) values (
    p_provider_name::public.cbbs_payment_method,
    p_provider_name,
    v_ref,
    p_amount,
    'ZAR',
    'pending'
  )
  returning id into v_tx_id;

  insert into public.payment_checkout_attempts(
    payment_obligation_id,
    payment_transaction_id,
    provider_name,
    attempt_reference,
    provider_session_reference,
    amount,
    currency,
    status,
    expires_at
  ) values (
    p_obligation_id,
    v_tx_id,
    p_provider_name,
    v_ref,
    null,
    p_amount,
    'ZAR',
    'created',
    coalesce(p_expires_at, clock_timestamp() + interval '1 hour')
  )
  returning id into v_attempt_id;

  insert into public.audit_events(actor_user_id, action, entity_type, entity_id, details)
  values (
    null,
    'payment.checkout_reserved',
    'payment_checkout_attempt',
    v_attempt_id,
    jsonb_build_object(
      'obligation_id', p_obligation_id,
      'provider_name', p_provider_name,
      'amount', p_amount,
      'currency', 'ZAR',
      'attempt_reference', v_ref
    )
  );

  return jsonb_build_object(
    'checkout_attempt_id', v_attempt_id,
    'payment_transaction_id', v_tx_id,
    'attempt_reference', v_ref,
    'provider_session_reference', null,
    'status', 'created',
    'amount', p_amount,
    'currency', 'ZAR',
    'idempotent_replay', false
  );
end;
$$;

revoke all on function public.cbbs_reserve_payment_checkout_attempt(uuid, text, numeric, text, timestamptz)
  from public, anon, authenticated;
grant execute on function public.cbbs_reserve_payment_checkout_attempt(uuid, text, numeric, text, timestamptz)
  to service_role;

create or replace function public.cbbs_attach_payment_checkout_session(
  p_attempt_reference text,
  p_provider_session_reference text,
  p_expires_at timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_ref text := nullif(btrim(coalesce(p_attempt_reference, '')), '');
  v_session_ref text := nullif(btrim(coalesce(p_provider_session_reference, '')), '');
  v_attempt public.payment_checkout_attempts%rowtype;
begin
  if v_ref is null then
    raise exception using errcode = '22023', message = 'Attempt reference is required';
  end if;
  if v_session_ref is null or length(v_session_ref) > 200 then
    raise exception using errcode = '22023', message = 'A valid provider session reference is required';
  end if;

  select * into v_attempt
  from public.payment_checkout_attempts
  where attempt_reference = v_ref
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'Checkout reservation not found';
  end if;

  if v_attempt.provider_session_reference is not null then
    if v_attempt.provider_session_reference = v_session_ref then
      return jsonb_build_object(
        'checkout_attempt_id', v_attempt.id,
        'payment_transaction_id', v_attempt.payment_transaction_id,
        'attempt_reference', v_attempt.attempt_reference,
        'provider_session_reference', v_attempt.provider_session_reference,
        'status', v_attempt.status,
        'idempotent_replay', true
      );
    end if;

    raise exception using errcode = '23514',
      message = 'Checkout reservation already has a conflicting provider session reference';
  end if;

  if v_attempt.status in ('succeeded', 'failed', 'expired', 'cancelled') then
    raise exception using errcode = '23514',
      message = 'Cannot attach a session to a terminal checkout attempt';
  end if;

  update public.payment_checkout_attempts
  set provider_session_reference = v_session_ref,
      status = 'checkout_open',
      expires_at = coalesce(p_expires_at, expires_at)
  where id = v_attempt.id;

  if v_attempt.payment_transaction_id is not null then
    update public.payment_transactions
    set provider_transaction_reference = v_session_ref
    where id = v_attempt.payment_transaction_id
      and status = 'pending';
  end if;

  insert into public.audit_events(actor_user_id, action, entity_type, entity_id, details)
  values (
    null,
    'payment.checkout_session_attached',
    'payment_checkout_attempt',
    v_attempt.id,
    jsonb_build_object(
      'provider_name', v_attempt.provider_name,
      'attempt_reference', v_attempt.attempt_reference,
      'provider_session_reference', v_session_ref
    )
  );

  return jsonb_build_object(
    'checkout_attempt_id', v_attempt.id,
    'payment_transaction_id', v_attempt.payment_transaction_id,
    'attempt_reference', v_attempt.attempt_reference,
    'provider_session_reference', v_session_ref,
    'status', 'checkout_open',
    'idempotent_replay', false
  );
end;
$$;

revoke all on function public.cbbs_attach_payment_checkout_session(text, text, timestamptz)
  from public, anon, authenticated;
grant execute on function public.cbbs_attach_payment_checkout_session(text, text, timestamptz)
  to service_role;

create or replace function public.cbbs_fail_payment_checkout_reservation(
  p_attempt_reference text,
  p_failure_code text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_ref text := nullif(btrim(coalesce(p_attempt_reference, '')), '');
  v_code text := left(coalesce(nullif(btrim(p_failure_code), ''), 'provider_checkout_failed'), 100);
  v_attempt public.payment_checkout_attempts%rowtype;
  v_now timestamptz := clock_timestamp();
begin
  if v_ref is null then
    raise exception using errcode = '22023', message = 'Attempt reference is required';
  end if;

  select * into v_attempt
  from public.payment_checkout_attempts
  where attempt_reference = v_ref
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'Checkout reservation not found';
  end if;

  if v_attempt.status = 'failed' then
    return jsonb_build_object(
      'checkout_attempt_id', v_attempt.id,
      'status', 'failed',
      'idempotent_replay', true
    );
  end if;

  if v_attempt.provider_session_reference is not null or v_attempt.status <> 'created' then
    raise exception using errcode = '23514',
      message = 'Only unattached reservations in created state may be closed as failed';
  end if;

  update public.payment_checkout_attempts
  set status = 'failed',
      resolved_at = v_now
  where id = v_attempt.id;

  if v_attempt.payment_transaction_id is not null then
    update public.payment_transactions
    set status = 'failed',
        failure_reason_code = v_code
    where id = v_attempt.payment_transaction_id
      and status = 'pending';
  end if;

  insert into public.audit_events(actor_user_id, action, entity_type, entity_id, details)
  values (
    null,
    'payment.checkout_reservation_failed',
    'payment_checkout_attempt',
    v_attempt.id,
    jsonb_build_object(
      'provider_name', v_attempt.provider_name,
      'attempt_reference', v_attempt.attempt_reference,
      'failure_code', v_code
    )
  );

  return jsonb_build_object(
    'checkout_attempt_id', v_attempt.id,
    'status', 'failed',
    'idempotent_replay', false
  );
end;
$$;

revoke all on function public.cbbs_fail_payment_checkout_reservation(text, text)
  from public, anon, authenticated;
grant execute on function public.cbbs_fail_payment_checkout_reservation(text, text)
  to service_role;

-- ============================================================================
-- 5. PART B: REFUND EVENT INTAKE & RECONCILIATION RPC
-- ============================================================================

create or replace function public.cbbs_record_payment_refund_event(
  p_provider_name text,
  p_provider_event_key text,
  p_provider_refund_reference text,
  p_original_payment_reference text,
  p_event_type text,
  p_refund_amount numeric,
  p_currency char(3),
  p_reported_refundable_amount numeric default null,
  p_payload_sha256 text default null,
  p_provider_completed_at timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_existing_refund public.payment_refunds%rowtype;
  v_payment public.payment_transactions%rowtype;
  v_now timestamptz := clock_timestamp();
  v_completed_at timestamptz := coalesce(p_provider_completed_at, v_now);
  v_prior_refunded numeric(12,2);
  v_new_total_refunded numeric(12,2);
  v_expected_refundable numeric(12,2);
  v_refund_id uuid;
  v_refund_status text;
  v_reconcile_note text := null;
  v_new_payment_status public.cbbs_payment_status;
  v_post_deadline boolean := false;
begin
  if p_provider_name not in ('payfast', 'yoco') then
    raise exception using errcode = '22023', message = 'Unsupported payment provider';
  end if;
  if p_currency is distinct from 'ZAR' then
    raise exception using errcode = '22023', message = 'Only ZAR refunds are supported';
  end if;
  if p_refund_amount is null or p_refund_amount <= 0 or round(p_refund_amount, 2) <> p_refund_amount then
    raise exception using errcode = '22023', message = 'Refund amount must be a positive two-decimal amount';
  end if;
  if p_payload_sha256 is null or p_payload_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = '22023', message = 'Valid SHA-256 payload digest is required';
  end if;
  if p_event_type not in ('refund.succeeded', 'REFUNDED', 'refund.failed', 'REFUND_FAILED') then
    raise exception using errcode = '22023', message = 'Unsupported refund event type';
  end if;

  -- Idempotency check on (provider_name, provider_event_key)
  select * into v_existing_refund
  from public.payment_refunds
  where provider_name = p_provider_name
    and provider_event_key = p_provider_event_key;

  if found then
    return jsonb_build_object(
      'refund_id', v_existing_refund.id,
      'duplicate', true,
      'refund_status', v_existing_refund.status,
      'retained_amount', app_private.cbbs_payment_retained_amount(v_existing_refund.payment_transaction_id, null)
    );
  end if;

  -- Locate and lock the original payment transaction.
  select * into v_payment
  from public.payment_transactions
  where provider_name = p_provider_name
    and provider_transaction_reference = p_original_payment_reference
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'Original payment transaction not found';
  end if;

  if v_payment.status not in ('succeeded', 'partially_refunded', 'refunded') then
    raise exception using errcode = '23514', message = 'Refunds can only be recorded against settled payments';
  end if;

  v_prior_refunded := app_private.cbbs_payment_refunded_total(v_payment.id, null);

  if p_event_type in ('refund.failed', 'REFUND_FAILED') then
    insert into public.payment_refunds(
      payment_transaction_id, provider_name, provider_refund_reference,
      provider_event_key, amount, currency, status,
      reported_refundable_amount, provider_completed_at, payload_sha256,
      reconciliation_note
    ) values (
      v_payment.id, p_provider_name, p_provider_refund_reference,
      p_provider_event_key, p_refund_amount, 'ZAR', 'failed',
      p_reported_refundable_amount, v_completed_at, p_payload_sha256,
      'Provider reported failed refund; retained balance unchanged.'
    )
    returning id into v_refund_id;

    insert into public.audit_events(actor_user_id, action, entity_type, entity_id, details)
    values (
      null,
      'payment.refund_failed',
      'payment_refund',
      v_refund_id,
      jsonb_build_object(
        'payment_transaction_id', v_payment.id,
        'provider_name', p_provider_name,
        'refund_amount', p_refund_amount,
        'retained_amount', greatest(v_payment.amount - v_prior_refunded, 0)
      )
    );

    return jsonb_build_object(
      'refund_id', v_refund_id,
      'duplicate', false,
      'refund_status', 'failed',
      'payment_status', v_payment.status,
      'retained_amount', greatest(v_payment.amount - v_prior_refunded, 0)
    );
  end if;

  -- Successful refund: enforce cumulative limit against original payment amount.
  v_new_total_refunded := v_prior_refunded + p_refund_amount;
  if v_new_total_refunded > v_payment.amount then
    raise exception using errcode = '23514',
      message = 'Cumulative refunds cannot exceed the original payment amount';
  end if;

  v_expected_refundable := v_payment.amount - v_new_total_refunded;

  -- Verify provider-reported refundableAmount consistency when present.
  if p_reported_refundable_amount is not null
     and (
       p_reported_refundable_amount < 0
       or p_reported_refundable_amount > v_payment.amount
       or p_reported_refundable_amount <> v_expected_refundable
     ) then
    v_refund_status := 'pending_reconciliation';
    v_reconcile_note := format(
      'Reported refundable amount (%s) does not match expected remaining refundable amount (%s). Held for owner reconciliation.',
      p_reported_refundable_amount,
      v_expected_refundable
    );
  else
    v_refund_status := 'succeeded';
  end if;

  insert into public.payment_refunds(
    payment_transaction_id, provider_name, provider_refund_reference,
    provider_event_key, amount, currency, status,
    reported_refundable_amount, provider_completed_at, payload_sha256,
    reconciliation_note
  ) values (
    v_payment.id, p_provider_name, p_provider_refund_reference,
    p_provider_event_key, p_refund_amount, 'ZAR', v_refund_status,
    p_reported_refundable_amount, v_completed_at, p_payload_sha256,
    v_reconcile_note
  )
  returning id into v_refund_id;

  if v_refund_status = 'pending_reconciliation' then
    insert into public.notification_outbox(
      idempotency_key, event_type, recipient_name, channel, payload
    ) values (
      'refund-reconcile:' || v_refund_id::text,
      'owner.payment_refund_reconciliation_required',
      'CBBS owner',
      'internal',
      jsonb_build_object(
        'refund_id', v_refund_id,
        'payment_transaction_id', v_payment.id,
        'refund_amount', p_refund_amount,
        'reported_refundable_amount', p_reported_refundable_amount,
        'expected_refundable_amount', v_expected_refundable
      )
    )
    on conflict (idempotency_key) do nothing;

    insert into public.audit_events(actor_user_id, action, entity_type, entity_id, details)
    values (
      null,
      'payment.refund_reconciliation_required',
      'payment_refund',
      v_refund_id,
      jsonb_build_object(
        'payment_transaction_id', v_payment.id,
        'refund_amount', p_refund_amount,
        'reported_refundable_amount', p_reported_refundable_amount,
        'expected_refundable_amount', v_expected_refundable
      )
    );

    return jsonb_build_object(
      'refund_id', v_refund_id,
      'duplicate', false,
      'refund_status', 'pending_reconciliation',
      'payment_status', v_payment.status,
      'retained_amount', greatest(v_payment.amount - v_prior_refunded, 0)
    );
  end if;

  -- Update payment transaction status according to cumulative succeeded refunds.
  v_new_payment_status := case
    when v_new_total_refunded = v_payment.amount then 'refunded'::public.cbbs_payment_status
    else 'partially_refunded'::public.cbbs_payment_status
  end;

  update public.payment_transactions
  set status = v_new_payment_status
  where id = v_payment.id;

  -- Check if this refund occurred after a confirmed booking's payment deadline
  -- so the owner can review without silently cancelling the booking.
  select exists (
    select 1
    from public.payment_allocations pa
    join public.payment_obligations po on po.id = pa.payment_obligation_id
    left join public.training_enrolments te on te.id = po.training_enrolment_id
    left join public.event_bookings eb on eb.id = po.event_booking_id
    where pa.payment_transaction_id = v_payment.id
      and (
        (te.id is not null and te.status = 'confirmed'
          and te.payment_deadline_at is not null and v_completed_at > te.payment_deadline_at)
        or (eb.id is not null and eb.status = 'confirmed'
          and eb.payment_deadline_at is not null and v_completed_at > eb.payment_deadline_at)
      )
  ) into v_post_deadline;

  if v_post_deadline then
    insert into public.notification_outbox(
      idempotency_key, event_type, recipient_name, channel, payload
    ) values (
      'post-deadline-refund:' || v_refund_id::text,
      'owner.post_deadline_refund_review',
      'CBBS owner',
      'internal',
      jsonb_build_object(
        'refund_id', v_refund_id,
        'payment_transaction_id', v_payment.id,
        'refund_amount', p_refund_amount,
        'retained_amount', v_expected_refundable,
        'provider_completed_at', v_completed_at,
        'action_required', 'A refund occurred after the booking payment deadline. Confirmed booking was not auto-cancelled; review manually.'
      )
    )
    on conflict (idempotency_key) do nothing;
  end if;

  insert into public.audit_events(actor_user_id, action, entity_type, entity_id, details)
  values (
    null,
    'payment.refund_recorded',
    'payment_refund',
    v_refund_id,
    jsonb_build_object(
      'payment_transaction_id', v_payment.id,
      'provider_name', p_provider_name,
      'refund_amount', p_refund_amount,
      'cumulative_refunded', v_new_total_refunded,
      'retained_amount', v_expected_refundable,
      'payment_status', v_new_payment_status,
      'post_deadline_refund', v_post_deadline
    )
  );

  return jsonb_build_object(
    'refund_id', v_refund_id,
    'duplicate', false,
    'refund_status', 'succeeded',
    'payment_status', v_new_payment_status,
    'cumulative_refunded', v_new_total_refunded,
    'retained_amount', v_expected_refundable,
    'post_deadline_refund', v_post_deadline
  );
end;
$$;

revoke all on function public.cbbs_record_payment_refund_event(text, text, text, text, text, numeric, char, numeric, text, timestamptz)
  from public, anon, authenticated;
grant execute on function public.cbbs_record_payment_refund_event(text, text, text, text, text, numeric, char, numeric, text, timestamptz)
  to service_role;

-- Update cbbs_record_verified_payment_provider_event so refund events route to the refund ledger.
create or replace function public.cbbs_record_verified_payment_provider_event(
  p_provider_name text,
  p_provider_event_key text,
  p_provider_transaction_reference text,
  p_event_type text,
  p_payload_sha256 text,
  p_verified_amount numeric,
  p_verified_currency char(3),
  p_verified_completed_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_event_id uuid;
  v_reconcile_status text;
  v_now timestamptz := clock_timestamp();
  v_tx_id uuid;
begin
  if p_event_type in ('refund.succeeded', 'REFUNDED', 'refund.failed', 'REFUND_FAILED') then
    return public.cbbs_record_payment_refund_event(
      p_provider_name,
      p_provider_event_key,
      p_provider_event_key,
      p_provider_transaction_reference,
      p_event_type,
      p_verified_amount,
      p_verified_currency,
      null,
      p_payload_sha256,
      p_verified_completed_at
    );
  end if;

  if p_provider_name not in ('payfast', 'yoco') then
    raise exception using errcode = '22023', message = 'Unsupported payment provider';
  end if;
  if p_payload_sha256 is null or p_payload_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = '22023', message = 'Valid SHA-256 payload digest is required';
  end if;

  select id into v_event_id
  from public.payment_provider_events
  where provider_name = p_provider_name
    and provider_event_key = p_provider_event_key;

  if found then
    return jsonb_build_object(
      'event_id', v_event_id,
      'duplicate', true,
      'reconciliation_status', 'duplicate'
    );
  end if;

  select id into v_tx_id
  from public.payment_transactions
  where provider_name = p_provider_name
    and provider_transaction_reference = p_provider_transaction_reference
  limit 1;

  insert into public.payment_provider_events(
    provider_name, provider_event_key, provider_transaction_reference,
    event_type, payload_sha256, verification_status,
    signature_verified_at, provider_confirmed_at, verified_provider_completed_at,
    verified_provider_amount, verified_provider_currency, payment_transaction_id
  ) values (
    p_provider_name, p_provider_event_key, p_provider_transaction_reference,
    p_event_type, p_payload_sha256, 'verified',
    v_now, v_now, coalesce(p_verified_completed_at, v_now),
    p_verified_amount, coalesce(p_verified_currency, 'ZAR'), v_tx_id
  )
  returning id into v_event_id;

  if p_event_type in ('payment.succeeded', 'COMPLETE') then
    v_reconcile_status := public.reconcile_verified_payment_provider_event(v_event_id);

    if v_reconcile_status = 'processed' and v_tx_id is not null then
      update public.payment_checkout_attempts
      set status = 'succeeded',
          resolved_at = v_now,
          last_status_checked_at = v_now
      where payment_transaction_id = v_tx_id
        and status not in ('succeeded', 'failed', 'expired', 'cancelled');
    end if;
  elsif p_event_type in ('payment.failed', 'FAILED', 'CANCELLED') then
    if v_tx_id is not null then
      update public.payment_transactions
      set status = 'failed',
          failure_reason_code = left(p_event_type, 100)
      where id = v_tx_id
        and status = 'pending';

      update public.payment_checkout_attempts
      set status = case when p_event_type = 'CANCELLED' then 'cancelled' else 'failed' end,
          resolved_at = v_now,
          last_status_checked_at = v_now
      where payment_transaction_id = v_tx_id
        and status not in ('succeeded', 'failed', 'expired', 'cancelled');
    end if;

    update public.payment_provider_events
    set processing_status = 'processed',
        processed_at = v_now,
        processing_attempts = processing_attempts + 1
    where id = v_event_id;

    v_reconcile_status := 'processed';
  else
    update public.payment_provider_events
    set processing_status = 'ignored',
        processing_attempts = processing_attempts + 1
    where id = v_event_id;

    v_reconcile_status := 'ignored';
  end if;

  insert into public.audit_events(actor_user_id, action, entity_type, entity_id, details)
  values (
    null,
    'payment.provider_event_recorded',
    'payment_provider_event',
    v_event_id,
    jsonb_build_object(
      'provider_name', p_provider_name,
      'event_type', p_event_type,
      'reconciliation_status', v_reconcile_status
    )
  );

  return jsonb_build_object(
    'event_id', v_event_id,
    'duplicate', false,
    'reconciliation_status', v_reconcile_status
  );
end;
$$;

-- ============================================================================
-- 6. REFUND-AWARE OWNER ALLOCATION, MANUAL PAYMENT, DASHBOARD, & DEADLINES
-- ============================================================================

create or replace function public.cbbs_owner_allocate_verified_checkout(
  p_checkout_attempt_id uuid,
  p_allocated_amount numeric
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_attempt public.payment_checkout_attempts%rowtype;
  v_obligation public.payment_obligations%rowtype;
  v_payment public.payment_transactions%rowtype;
  v_deadline timestamptz;
  v_allocation_id uuid;
  v_parent_kind text;
  v_parent_id uuid;
  v_retained numeric(12,2);
  v_remaining numeric(12,2);
begin
  if not app_private.is_owner() then
    raise exception using errcode='42501', message='Owner access required';
  end if;
  if p_checkout_attempt_id is null or p_allocated_amount is null or p_allocated_amount <= 0
     or round(p_allocated_amount,2) <> p_allocated_amount then
    raise exception using errcode='22023', message='A valid checkout attempt and positive two-decimal allocation amount are required';
  end if;

  select * into v_attempt
  from public.payment_checkout_attempts
  where id=p_checkout_attempt_id;
  if not found then
    raise exception using errcode='P0002', message='Checkout attempt not found';
  end if;

  select * into v_obligation
  from public.payment_obligations
  where id=v_attempt.payment_obligation_id;
  if not found then
    raise exception using errcode='23503', message='Checkout obligation not found';
  end if;

  if v_obligation.training_enrolment_id is not null then
    v_parent_kind := 'training';
    v_parent_id := v_obligation.training_enrolment_id;
    select te.payment_deadline_at into v_deadline
    from public.training_enrolments te
    where te.id=v_parent_id and te.status='confirmed'
    for update;
  else
    v_parent_kind := 'event';
    v_parent_id := v_obligation.event_booking_id;
    select eb.payment_deadline_at into v_deadline
    from public.event_bookings eb
    where eb.id=v_parent_id and eb.status='confirmed'
    for update;
  end if;
  if not found then
    raise exception using errcode='23514', message='Booking is no longer confirmed; do not allocate through this workflow';
  end if;

  select * into v_attempt
  from public.payment_checkout_attempts
  where id=p_checkout_attempt_id
  for update;

  if v_attempt.status not in ('verification_required','awaiting_provider','checkout_open') then
    raise exception using errcode='23514', message='Checkout attempt is not awaiting owner verification';
  end if;
  if v_attempt.payment_transaction_id is null then
    raise exception using errcode='23514', message='Checkout attempt has no linked payment transaction';
  end if;

  select * into v_payment
  from public.payment_transactions
  where id=v_attempt.payment_transaction_id
  for update;
  if not found or v_payment.status not in ('succeeded', 'partially_refunded') then
    raise exception using errcode='23514', message='Only independently verified successful provider transactions can be allocated';
  end if;
  if v_payment.provider_name is distinct from v_attempt.provider_name
     or v_payment.method::text is distinct from v_attempt.provider_name
     or v_payment.amount <> v_attempt.amount
     or v_payment.currency <> v_attempt.currency then
    raise exception using errcode='23514', message='Provider, method, amount or currency does not match the checkout attempt';
  end if;
  if v_payment.provider_completed_at is null
     or v_deadline is null
     or v_payment.provider_completed_at > v_deadline
     or v_attempt.initiated_at > v_deadline then
    raise exception using errcode='23514', message='The provider has not established payment completion by the original deadline';
  end if;

  v_retained := app_private.cbbs_payment_retained_amount(v_payment.id, null);
  if p_allocated_amount > v_retained then
    raise exception using errcode='23514', message='Allocation exceeds the retained checkout payment amount after refunds';
  end if;

  select greatest(
    v_obligation.required_amount - coalesce(sum(app_private.cbbs_allocation_net_amount(pa.id, null)), 0),
    0
  )
    into v_remaining
  from public.payment_allocations pa
  where pa.payment_obligation_id=v_obligation.id;

  if p_allocated_amount > v_remaining then
    raise exception using errcode='23514', message='Allocation exceeds the outstanding obligation balance';
  end if;

  insert into public.payment_allocations(payment_transaction_id,payment_obligation_id,allocated_amount,created_by)
  values(v_payment.id,v_obligation.id,p_allocated_amount,auth.uid())
  returning id into v_allocation_id;

  update public.payment_checkout_attempts
  set status='succeeded',
      verification_required_at=null,
      resolved_at=clock_timestamp()
  where id=v_attempt.id;

  insert into public.audit_events(actor_user_id,action,entity_type,entity_id,details)
  values(
    auth.uid(),
    'payment.checkout_verified_and_allocated',
    'payment_checkout_attempt',
    v_attempt.id,
    jsonb_build_object(
      'provider_name',v_attempt.provider_name,
      'provider_transaction_reference',v_payment.provider_transaction_reference,
      'payment_transaction_id',v_payment.id,
      'payment_obligation_id',v_obligation.id,
      'allocation_id',v_allocation_id,
      'allocated_amount',p_allocated_amount,
      'retained_payment_amount',v_retained,
      'currency',v_payment.currency,
      'provider_completed_at',v_payment.provider_completed_at,
      'payment_deadline_at',v_deadline,
      'booking_type',v_parent_kind,
      'booking_id',v_parent_id
    )
  );
  return v_allocation_id;
end;
$$;

-- Update manual payment recording to check net retained obligation paid total.
create or replace function public.cbbs_owner_record_manual_payment(
  p_obligation_id uuid,
  p_method text,
  p_amount numeric,
  p_reference text default null,
  p_note text default null
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_obligation public.payment_obligations%rowtype;
  v_net_allocated numeric(12,2);
  v_tx_id uuid;
begin
  if not app_private.is_owner() then
    raise exception using errcode = '42501', message = 'Owner authorization required';
  end if;

  if p_method not in ('cash', 'eft', 'other_manual') then
    raise exception using errcode = '22023', message = 'Manual payment method must be cash, eft, or other_manual';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception using errcode = '22023', message = 'Payment amount must be greater than zero';
  end if;

  select * into v_obligation
  from public.payment_obligations
  where id = p_obligation_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'Payment obligation not found';
  end if;

  if p_method = 'cash' and v_obligation.obligation_type <> 'appointment' then
    raise exception using errcode = '23514', message = 'Cash payments are restricted to beauty appointments';
  end if;

  select coalesce(sum(app_private.cbbs_allocation_net_amount(pa.id, null)), 0)::numeric(12,2)
    into v_net_allocated
  from public.payment_allocations pa
  where pa.payment_obligation_id = p_obligation_id;

  if v_net_allocated + p_amount > v_obligation.required_amount then
    raise exception using errcode = '23514', message = 'Payment exceeds the outstanding obligation balance';
  end if;

  insert into public.payment_transactions(
    method, provider_name, provider_transaction_reference, amount, currency,
    status, received_at, verified_at, verified_by, metadata
  ) values (
    p_method::public.cbbs_payment_method,
    null,
    nullif(btrim(coalesce(p_reference, '')), ''),
    p_amount,
    'ZAR',
    'succeeded',
    clock_timestamp(),
    clock_timestamp(),
    auth.uid(),
    case
      when nullif(btrim(coalesce(p_note, '')), '') is not null
        then jsonb_build_object('note', left(btrim(p_note), 300))
      else '{}'::jsonb
    end
  )
  returning id into v_tx_id;

  insert into public.payment_allocations(
    payment_transaction_id, payment_obligation_id, allocated_amount, created_by
  ) values (
    v_tx_id, p_obligation_id, p_amount, auth.uid()
  );

  insert into public.audit_events(actor_user_id, action, entity_type, entity_id, details)
  values (
    auth.uid(),
    'payment.manual_recorded',
    'payment_transaction',
    v_tx_id,
    jsonb_build_object(
      'obligation_id', p_obligation_id,
      'method', p_method,
      'amount', p_amount,
      'currency', 'ZAR'
    )
  );

  return v_tx_id;
end;
$$;

-- Update owner payment summary RPC with gross paid, refunded, net retained, and refund ledger list.
create or replace function public.cbbs_owner_list_payments(p_limit integer default 50)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200);
  v_obligations jsonb;
  v_transactions jsonb;
  v_refunds jsonb;
begin
  if not app_private.is_owner() then
    raise exception using errcode = '42501', message = 'Owner authorization required';
  end if;

  select coalesce(jsonb_agg(row_data order by created_at desc), '[]'::jsonb)
  into v_obligations
  from (
    select
      jsonb_build_object(
        'id', po.id,
        'obligation_type', po.obligation_type,
        'appointment_id', po.appointment_id,
        'training_enrolment_id', po.training_enrolment_id,
        'event_booking_id', po.event_booking_id,
        'description', po.description,
        'required_amount', po.required_amount,
        'gross_paid_amount', coalesce(alloc.gross_allocated, 0),
        'refunded_amount', greatest(coalesce(alloc.gross_allocated, 0) - coalesce(alloc.net_allocated, 0), 0),
        'paid_amount', coalesce(alloc.net_allocated, 0),
        'outstanding_amount', greatest(po.required_amount - coalesce(alloc.net_allocated, 0), 0),
        'currency', po.currency,
        'due_at', po.due_at,
        'created_at', po.created_at
      ) as row_data,
      po.created_at
    from public.payment_obligations po
    left join lateral (
      select
        coalesce(sum(pa.allocated_amount), 0)::numeric(12,2) as gross_allocated,
        coalesce(sum(app_private.cbbs_allocation_net_amount(pa.id, null)), 0)::numeric(12,2) as net_allocated
      from public.payment_allocations pa
      join public.payment_transactions pt on pt.id = pa.payment_transaction_id
      where pa.payment_obligation_id = po.id
        and pt.status in ('succeeded', 'partially_refunded', 'refunded')
    ) alloc on true
    order by po.created_at desc
    limit v_limit
  ) q;

  select coalesce(jsonb_agg(row_data order by created_at desc), '[]'::jsonb)
  into v_transactions
  from (
    select
      jsonb_build_object(
        'id', pt.id,
        'method', pt.method,
        'provider_name', pt.provider_name,
        'provider_transaction_reference', pt.provider_transaction_reference,
        'amount', pt.amount,
        'refunded_amount', app_private.cbbs_payment_refunded_total(pt.id, null),
        'retained_amount', app_private.cbbs_payment_retained_amount(pt.id, null),
        'currency', pt.currency,
        'status', pt.status,
        'provider_completed_at', pt.provider_completed_at,
        'verified_at', pt.verified_at,
        'created_at', pt.created_at
      ) as row_data,
      pt.created_at
    from public.payment_transactions pt
    order by pt.created_at desc
    limit v_limit
  ) t;

  select coalesce(jsonb_agg(row_data order by created_at desc), '[]'::jsonb)
  into v_refunds
  from (
    select
      jsonb_build_object(
        'id', pr.id,
        'payment_transaction_id', pr.payment_transaction_id,
        'provider_name', pr.provider_name,
        'provider_refund_reference', pr.provider_refund_reference,
        'amount', pr.amount,
        'currency', pr.currency,
        'status', pr.status,
        'provider_completed_at', pr.provider_completed_at,
        'reconciliation_note', pr.reconciliation_note,
        'created_at', pr.created_at
      ) as row_data,
      pr.created_at
    from public.payment_refunds pr
    order by pr.created_at desc
    limit v_limit
  ) r;

  return jsonb_build_object(
    'obligations', v_obligations,
    'transactions', v_transactions,
    'refunds', v_refunds
  );
end;
$$;

-- Update deadline worker:
-- Refunds completed on or before payment_deadline_at reduce v_paid_by_deadline.
-- Refunds completed AFTER payment_deadline_at do NOT retroactively invalidate timely payment.
create or replace function public.process_expired_payment_deadlines(p_batch_size integer default 100)
returns integer
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_cancelled integer := 0;
  v_item record;
  v_customer public.customers%rowtype;
  v_obligation_count integer;
  v_total_due numeric(12,2);
  v_paid_by_deadline numeric(12,2);
begin
  if p_batch_size < 1 or p_batch_size > 500 then
    raise exception using errcode = '22023', message = 'Batch size must be between 1 and 500';
  end if;

  -- Training enrolments
  for v_item in
    select te.id, te.customer_id, te.payment_deadline_at, te.session_id
    from public.training_enrolments te
    where te.status = 'confirmed'
      and te.payment_deadline_at is not null
      and te.payment_deadline_at <= v_now
    order by te.payment_deadline_at, te.id
    limit p_batch_size
    for update of te skip locked
  loop
    select count(*), coalesce(sum(po.required_amount), 0)
      into v_obligation_count, v_total_due
    from public.payment_obligations po
    where po.training_enrolment_id = v_item.id;

    if v_obligation_count = 0 then
      insert into public.notification_outbox
        (idempotency_key, event_type, recipient_name, channel, payload)
      values (
        'deadline-missing-obligation:training:' || v_item.id::text,
        'training.payment_obligation_missing',
        'CBBS owner',
        'internal',
        jsonb_build_object(
          'training_enrolment_id', v_item.id,
          'customer_id', v_item.customer_id,
          'payment_deadline_at', v_item.payment_deadline_at,
          'action_required', 'Review the confirmed enrolment; no payment obligation exists.'
        )
      )
      on conflict (idempotency_key) do nothing;
      continue;
    end if;

    select coalesce(sum(app_private.cbbs_allocation_net_amount(pa.id, v_item.payment_deadline_at)), 0)
      into v_paid_by_deadline
    from public.payment_allocations pa
    join public.payment_obligations po on po.id = pa.payment_obligation_id
    join public.payment_transactions pt on pt.id = pa.payment_transaction_id
    where po.training_enrolment_id = v_item.id
      and pt.status in ('succeeded', 'partially_refunded', 'refunded')
      and (
        (pt.method = 'eft' and pt.verified_at is not null
          and pt.verified_at <= v_item.payment_deadline_at)
        or (pt.method in ('payfast','yoco') and pt.provider_completed_at is not null
          and pt.provider_completed_at <= v_item.payment_deadline_at)
        or (pt.method = 'other_manual' and pt.verified_at is not null
          and pt.verified_at <= v_item.payment_deadline_at)
      );

    if v_paid_by_deadline >= v_total_due then
      continue;
    end if;

    if app_private.cbbs_hold_unresolved_checkout_attempts(
      v_item.id, null, v_item.payment_deadline_at
    ) then
      continue;
    end if;

    update public.training_enrolments
    set status = 'cancelled',
        cancelled_at = v_now,
        cancellation_reason = 'payment_deadline_expired'
    where id = v_item.id
      and status = 'confirmed';

    if not found then
      continue;
    end if;

    update public.calendar_allocations
    set status = 'released',
        released_at = v_now,
        release_reason = 'payment_deadline_expired'
    where training_enrolment_id = v_item.id
      and status = 'reserved';

    select * into v_customer
    from public.customers
    where id = v_item.customer_id;

    if v_customer.email_transactional_enabled and nullif(btrim(coalesce(v_customer.email,'')), '') is not null then
      insert into public.notification_outbox
        (idempotency_key, event_type, recipient_name, recipient_email, channel, payload)
      values (
        'deadline-cancel:training:' || v_item.id::text || ':customer-email',
        'training.payment_deadline_cancelled',
        v_customer.full_name,
        v_customer.email,
        'email',
        jsonb_build_object(
          'training_enrolment_id', v_item.id,
          'payment_deadline_at', v_item.payment_deadline_at,
          'cancelled_at', v_now,
          'reason', 'The required balance was not verified as paid by the final payment deadline.'
        )
      )
      on conflict (idempotency_key) do nothing;
    end if;

    if v_customer.whatsapp_transactional_consent_at is not null
       and nullif(btrim(coalesce(v_customer.phone,'')), '') is not null then
      insert into public.notification_outbox
        (idempotency_key, event_type, recipient_name, recipient_phone, channel, payload)
      values (
        'deadline-cancel:training:' || v_item.id::text || ':customer-whatsapp',
        'training.payment_deadline_cancelled',
        v_customer.full_name,
        v_customer.phone,
        'whatsapp',
        jsonb_build_object(
          'training_enrolment_id', v_item.id,
          'payment_deadline_at', v_item.payment_deadline_at,
          'cancelled_at', v_now,
          'reason', 'The required balance was not verified as paid by the final payment deadline.'
        )
      )
      on conflict (idempotency_key) do nothing;
    end if;

    insert into public.notification_outbox
      (idempotency_key, event_type, recipient_name, channel, payload)
    values (
      'deadline-cancel:training:' || v_item.id::text || ':owner',
      'training.payment_deadline_cancelled',
      'CBBS owner',
      'internal',
      jsonb_build_object(
        'training_enrolment_id', v_item.id,
        'customer_id', v_item.customer_id,
        'payment_deadline_at', v_item.payment_deadline_at,
        'cancelled_at', v_now,
        'required_amount', v_total_due,
        'paid_by_deadline', v_paid_by_deadline,
        'released_calendar_allocations', true
      )
    )
    on conflict (idempotency_key) do nothing;

    v_cancelled := v_cancelled + 1;
  end loop;

  -- Event bookings
  for v_item in
    select eb.id, eb.customer_id, eb.payment_deadline_at
    from public.event_bookings eb
    where eb.status = 'confirmed'
      and eb.payment_deadline_at is not null
      and eb.payment_deadline_at <= v_now
    order by eb.payment_deadline_at, eb.id
    limit p_batch_size
    for update of eb skip locked
  loop
    select count(*), coalesce(sum(po.required_amount), 0)
      into v_obligation_count, v_total_due
    from public.payment_obligations po
    where po.event_booking_id = v_item.id;

    if v_obligation_count = 0 then
      insert into public.notification_outbox
        (idempotency_key, event_type, recipient_name, channel, payload)
      values (
        'deadline-missing-obligation:event:' || v_item.id::text,
        'event.payment_obligation_missing',
        'CBBS owner',
        'internal',
        jsonb_build_object(
          'event_booking_id', v_item.id,
          'customer_id', v_item.customer_id,
          'payment_deadline_at', v_item.payment_deadline_at,
          'action_required', 'Review the confirmed event booking; no payment obligation exists.'
        )
      )
      on conflict (idempotency_key) do nothing;
      continue;
    end if;

    select coalesce(sum(app_private.cbbs_allocation_net_amount(pa.id, v_item.payment_deadline_at)), 0)
      into v_paid_by_deadline
    from public.payment_allocations pa
    join public.payment_obligations po on po.id = pa.payment_obligation_id
    join public.payment_transactions pt on pt.id = pa.payment_transaction_id
    where po.event_booking_id = v_item.id
      and pt.status in ('succeeded', 'partially_refunded', 'refunded')
      and (
        (pt.method = 'eft' and pt.verified_at is not null
          and pt.verified_at <= v_item.payment_deadline_at)
        or (pt.method in ('payfast','yoco') and pt.provider_completed_at is not null
          and pt.provider_completed_at <= v_item.payment_deadline_at)
        or (pt.method = 'other_manual' and pt.verified_at is not null
          and pt.verified_at <= v_item.payment_deadline_at)
      );

    if v_paid_by_deadline >= v_total_due then
      continue;
    end if;

    if app_private.cbbs_hold_unresolved_checkout_attempts(
      null, v_item.id, v_item.payment_deadline_at
    ) then
      continue;
    end if;

    update public.event_bookings
    set status = 'cancelled',
        cancelled_at = v_now,
        cancellation_reason = 'payment_deadline_expired'
    where id = v_item.id
      and status = 'confirmed';

    if not found then
      continue;
    end if;

    update public.calendar_allocations
    set status = 'released',
        released_at = v_now,
        release_reason = 'payment_deadline_expired'
    where event_booking_id = v_item.id
      and status = 'reserved';

    select * into v_customer
    from public.customers
    where id = v_item.customer_id;

    if v_customer.email_transactional_enabled and nullif(btrim(coalesce(v_customer.email,'')), '') is not null then
      insert into public.notification_outbox
        (idempotency_key, event_type, recipient_name, recipient_email, channel, payload)
      values (
        'deadline-cancel:event:' || v_item.id::text || ':customer-email',
        'event.payment_deadline_cancelled',
        v_customer.full_name,
        v_customer.email,
        'email',
        jsonb_build_object(
          'event_booking_id', v_item.id,
          'payment_deadline_at', v_item.payment_deadline_at,
          'cancelled_at', v_now,
          'reason', 'The required balance was not verified as paid by the final payment deadline.'
        )
      )
      on conflict (idempotency_key) do nothing;
    end if;

    if v_customer.whatsapp_transactional_consent_at is not null
       and nullif(btrim(coalesce(v_customer.phone,'')), '') is not null then
      insert into public.notification_outbox
        (idempotency_key, event_type, recipient_name, recipient_phone, channel, payload)
      values (
        'deadline-cancel:event:' || v_item.id::text || ':customer-whatsapp',
        'event.payment_deadline_cancelled',
        v_customer.full_name,
        v_customer.phone,
        'whatsapp',
        jsonb_build_object(
          'event_booking_id', v_item.id,
          'payment_deadline_at', v_item.payment_deadline_at,
          'cancelled_at', v_now,
          'reason', 'The required balance was not verified as paid by the final payment deadline.'
        )
      )
      on conflict (idempotency_key) do nothing;
    end if;

    insert into public.notification_outbox
      (idempotency_key, event_type, recipient_name, channel, payload)
    values (
      'deadline-cancel:event:' || v_item.id::text || ':owner',
      'event.payment_deadline_cancelled',
      'CBBS owner',
      'internal',
      jsonb_build_object(
        'event_booking_id', v_item.id,
        'customer_id', v_item.customer_id,
        'payment_deadline_at', v_item.payment_deadline_at,
        'cancelled_at', v_now,
        'required_amount', v_total_due,
        'paid_by_deadline', v_paid_by_deadline,
        'released_calendar_allocations', true
      )
    )
    on conflict (idempotency_key) do nothing;

    v_cancelled := v_cancelled + 1;
  end loop;

  return v_cancelled;
end;
$$;

commit;
