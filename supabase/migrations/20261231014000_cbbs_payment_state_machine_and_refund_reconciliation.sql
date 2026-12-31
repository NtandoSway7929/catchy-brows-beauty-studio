-- CBBS: Reconcile verified webhook -> owner allocation / late-checkout state machine,
-- prevent duplicate/concurrent checkout over-reservations, and complete the
-- provider-verified pending refund reconciliation workflow.
-- Forward-only migration. Do not edit or rename any existing migration file.

begin;

-- ============================================================================
-- 1. EXPAND REFUND LEDGER STATUSES & RECONCILIATION AUDIT METADATA
-- ============================================================================

alter table public.payment_refunds
  drop constraint if exists payment_refunds_status_check;

alter table public.payment_refunds
  add constraint payment_refunds_status_check
    check (status in ('succeeded', 'failed', 'pending_reconciliation', 'rejected', 'unresolved'));

alter table public.payment_refunds
  add column if not exists provider_verified_at timestamptz,
  add column if not exists provider_verified_status text
    check (provider_verified_status is null or length(provider_verified_status) <= 100),
  add column if not exists reconciled_by uuid references auth.users(id) on delete set null,
  add column if not exists reconciled_at timestamptz;

-- ============================================================================
-- 2. PART 1: RECONCILE VERIFIED WEBHOOK -> OWNER ALLOCATION & LATE RESOLUTION
-- ============================================================================

-- When a signature-verified, provider-confirmed payment.succeeded / COMPLETE webhook
-- arrives, mark payment_transactions.status = 'succeeded' (via reconcile_verified_payment_provider_event)
-- and transition the linked checkout attempt to 'verification_required' (NOT terminal 'succeeded')
-- so the owner AAL2 allocation or late-payment resolution workflow can cleanly complete it.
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
      -- Move the attempt into verification_required so owner allocation or late-checkout
      -- resolution can run with full AAL2 + deadline checks without being blocked.
      update public.payment_checkout_attempts
      set status = 'verification_required',
          verification_required_at = coalesce(verification_required_at, v_now),
          last_status_checked_at = v_now
      where payment_transaction_id = v_tx_id
        and status in ('created', 'checkout_open', 'awaiting_provider', 'verification_required');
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
          verification_required_at = null,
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

-- Allow owner allocation on verification_required/awaiting_provider/checkout_open OR
-- an already-succeeded checkout attempt that still has unallocated retained funds
-- (and has not been closed as late), while preserving all AAL2, deadline, and provider checks.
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
  v_already_allocated_from_payment numeric(12,2);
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

  if v_attempt.status not in ('verification_required','awaiting_provider','checkout_open','succeeded') then
    raise exception using errcode='23514', message='Checkout attempt is not eligible for owner verification and allocation';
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
  select coalesce(sum(pa.allocated_amount), 0)
    into v_already_allocated_from_payment
  from public.payment_allocations pa
  where pa.payment_transaction_id = v_payment.id;

  if v_already_allocated_from_payment + p_allocated_amount > v_retained then
    raise exception using errcode='23514', message='Allocation exceeds the remaining retained checkout payment amount';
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
      resolved_at=coalesce(resolved_at, clock_timestamp())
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

-- ============================================================================
-- 3. PART 2: PREVENT DUPLICATE / CONCURRENT CHECKOUT OVER-RESERVATIONS
-- ============================================================================

-- Calculates total committed amount against an obligation WITHOUT double-counting:
-- 1. Net retained allocations (already adjusted for succeeded refunds).
-- 2. Unallocated commitments on other active checkout reservations
--    (created/checkout_open/awaiting_provider not expired, or verification_required)
--    AND provider-successful but not-yet-allocated payments.
-- Failed, expired, cancelled, and fully refunded attempts do NOT reserve funds.
create or replace function app_private.cbbs_obligation_committed_amount(
  p_obligation_id uuid,
  p_exclude_attempt_reference text default null
)
returns numeric(12,2)
language plpgsql
stable
set search_path = pg_catalog
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_net_allocated numeric(12,2) := 0;
  v_unallocated_commitments numeric(12,2) := 0;
begin
  select coalesce(sum(app_private.cbbs_allocation_net_amount(pa.id, null)), 0)::numeric(12,2)
    into v_net_allocated
  from public.payment_allocations pa
  where pa.payment_obligation_id = p_obligation_id;

  select coalesce(sum(
    case
      -- Provider-confirmed successful/partially-refunded transaction: reserve only its unallocated retained portion.
      when pt.id is not null and pt.status in ('succeeded', 'partially_refunded') then
        greatest(
          app_private.cbbs_payment_retained_amount(pt.id, null)
            - coalesce((
                select sum(pa2.allocated_amount)
                from public.payment_allocations pa2
                where pa2.payment_transaction_id = pt.id
              ), 0),
          0
        )
      -- Active unresolved reservation (including verification_required or non-expired created/checkout_open/awaiting_provider).
      when pca.status = 'verification_required'
        or (
          pca.status in ('created', 'checkout_open', 'awaiting_provider')
          and (pca.expires_at is null or pca.expires_at > v_now)
          and (pt.id is null or pt.status in ('pending', 'pending_review'))
        )
      then pca.amount
      else 0
    end
  ), 0)::numeric(12,2)
    into v_unallocated_commitments
  from public.payment_checkout_attempts pca
  left join public.payment_transactions pt on pt.id = pca.payment_transaction_id
  where pca.payment_obligation_id = p_obligation_id
    and (p_exclude_attempt_reference is null or pca.attempt_reference <> p_exclude_attempt_reference)
    and pca.status not in ('failed', 'expired', 'cancelled');

  return (v_net_allocated + v_unallocated_commitments)::numeric(12,2);
end;
$$;
revoke all on function app_private.cbbs_obligation_committed_amount(uuid, text)
  from public, anon, authenticated;

-- Updated reservation RPC with obligation row lock, full commitment check, and
-- pending-refund reconciliation hold enforcement.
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
  v_has_pending_refund boolean := false;
  v_committed numeric(12,2);
  v_available numeric(12,2);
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

  -- Lock the obligation row first so all concurrent reservations against the same
  -- obligation serialize deterministically without deadlocks.
  select * into v_obligation
  from public.payment_obligations
  where id = p_obligation_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'Payment obligation not found';
  end if;

  -- Check for same-reference idempotent retry (or conflict).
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

  -- Place obligation on a safe reconciliation hold when any linked payment has a
  -- pending or unresolved refund whose effect on available balance is not yet verified.
  select exists (
    select 1
    from public.payment_refunds pr
    where pr.status in ('pending_reconciliation', 'unresolved')
      and (
        exists (
          select 1 from public.payment_allocations pa
          where pa.payment_obligation_id = p_obligation_id
            and pa.payment_transaction_id = pr.payment_transaction_id
        )
        or exists (
          select 1 from public.payment_checkout_attempts pca
          where pca.payment_obligation_id = p_obligation_id
            and pca.payment_transaction_id = pr.payment_transaction_id
        )
      )
  ) into v_has_pending_refund;

  if v_has_pending_refund then
    raise exception using errcode = '23514',
      message = 'Obligation is on reconciliation hold pending refund verification; new checkout reservations are blocked';
  end if;

  v_committed := app_private.cbbs_obligation_committed_amount(p_obligation_id, null);
  v_available := greatest(v_obligation.required_amount - v_committed, 0);

  if p_amount > v_available then
    raise exception using errcode = '23514',
      message = 'Checkout amount exceeds available obligation balance after active reservations and allocations';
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
      'attempt_reference', v_ref,
      'committed_before', v_committed,
      'available_before', v_available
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

-- ============================================================================
-- 4. PART 3: OWNER PENDING REFUND INSPECTION & PROVIDER-VERIFIED RECONCILIATION
-- ============================================================================

-- Owner AAL2 RPC: inspect pending/unresolved refund records and reconciliation reasons.
create or replace function public.cbbs_owner_list_pending_refunds(p_limit integer default 50)
returns table (
  refund_id uuid,
  payment_transaction_id uuid,
  provider_name text,
  provider_refund_reference text,
  original_payment_reference text,
  original_payment_amount numeric,
  cumulative_succeeded_refunds numeric,
  refund_amount numeric,
  reported_refundable_amount numeric,
  currency char(3),
  status text,
  reconciliation_note text,
  provider_verified_status text,
  provider_verified_at timestamptz,
  provider_completed_at timestamptz,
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
    pr.id as refund_id,
    pr.payment_transaction_id,
    pr.provider_name,
    pr.provider_refund_reference,
    pt.provider_transaction_reference as original_payment_reference,
    pt.amount as original_payment_amount,
    app_private.cbbs_payment_refunded_total(pt.id, null) as cumulative_succeeded_refunds,
    pr.amount as refund_amount,
    pr.reported_refundable_amount,
    pr.currency,
    pr.status,
    pr.reconciliation_note,
    pr.provider_verified_status,
    pr.provider_verified_at,
    pr.provider_completed_at,
    pr.created_at
  from public.payment_refunds pr
  join public.payment_transactions pt on pt.id = pr.payment_transaction_id
  where pr.status in ('pending_reconciliation', 'unresolved')
  order by pr.created_at desc
  limit v_limit;
end;
$$;

revoke all on function public.cbbs_owner_list_pending_refunds(integer) from public, anon, authenticated;
grant execute on function public.cbbs_owner_list_pending_refunds(integer) to authenticated;

-- Service-role RPC: read refund + original payment details for server-side provider verification.
create or replace function public.cbbs_get_refund_for_reconciliation(p_refund_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_refund public.payment_refunds%rowtype;
  v_payment public.payment_transactions%rowtype;
begin
  if p_refund_id is null then
    raise exception using errcode = '22023', message = 'Refund ID is required';
  end if;

  select * into v_refund from public.payment_refunds where id = p_refund_id;
  if not found then
    raise exception using errcode = 'P0002', message = 'Refund record not found';
  end if;

  select * into v_payment from public.payment_transactions where id = v_refund.payment_transaction_id;

  return jsonb_build_object(
    'refund_id', v_refund.id,
    'payment_transaction_id', v_refund.payment_transaction_id,
    'provider_name', v_refund.provider_name,
    'provider_refund_reference', v_refund.provider_refund_reference,
    'original_payment_reference', v_payment.provider_transaction_reference,
    'original_payment_amount', v_payment.amount,
    'cumulative_succeeded_refunds', app_private.cbbs_payment_refunded_total(v_payment.id, null),
    'refund_amount', v_refund.amount,
    'currency', v_refund.currency,
    'status', v_refund.status,
    'reported_refundable_amount', v_refund.reported_refundable_amount
  );
end;
$$;

revoke all on function public.cbbs_get_refund_for_reconciliation(uuid) from public, anon, authenticated;
grant execute on function public.cbbs_get_refund_for_reconciliation(uuid) to service_role;

-- Service-role RPC: apply an independently provider-verified refund reconciliation outcome.
-- Never allows editing refund amount, provider reference, or original payment amount.
-- Only transitions a refund to 'succeeded' when independent provider evidence matches.
create or replace function public.cbbs_apply_provider_refund_reconciliation(
  p_refund_id uuid,
  p_actor_user_id uuid,
  p_provider_outcome text,
  p_provider_refund_status text default null,
  p_verified_refund_amount numeric default null,
  p_verified_refundable_amount numeric default null,
  p_provider_completed_at timestamptz default null,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_refund public.payment_refunds%rowtype;
  v_payment public.payment_transactions%rowtype;
  v_now timestamptz := clock_timestamp();
  v_prior_refunded numeric(12,2);
  v_new_total_refunded numeric(12,2);
  v_expected_refundable numeric(12,2);
  v_new_payment_status public.cbbs_payment_status;
begin
  if p_refund_id is null or p_actor_user_id is null then
    raise exception using errcode = '22023', message = 'Refund ID and owner actor ID are required';
  end if;

  if not exists (
    select 1 from public.user_roles ur
    where ur.user_id = p_actor_user_id and ur.role = 'owner'
  ) then
    raise exception using errcode = '42501', message = 'Owner authorization required for refund reconciliation';
  end if;

  if p_provider_outcome not in ('verified_succeeded', 'verified_failed', 'rejected', 'unresolved') then
    raise exception using errcode = '22023', message = 'Invalid reconciliation outcome';
  end if;

  select * into v_refund
  from public.payment_refunds
  where id = p_refund_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'Refund record not found';
  end if;

  if v_refund.status not in ('pending_reconciliation', 'unresolved') then
    raise exception using errcode = '23514', message = 'Refund is already resolved and cannot be reconciled again';
  end if;

  select * into v_payment
  from public.payment_transactions
  where id = v_refund.payment_transaction_id
  for update;

  v_prior_refunded := app_private.cbbs_payment_refunded_total(v_payment.id, null);

  if p_provider_outcome = 'verified_succeeded' then
    if p_verified_refund_amount is null or p_verified_refund_amount <> v_refund.amount then
      raise exception using errcode = '23514',
        message = 'Provider-verified refund amount does not match recorded refund amount';
    end if;

    v_new_total_refunded := v_prior_refunded + v_refund.amount;
    if v_new_total_refunded > v_payment.amount then
      raise exception using errcode = '23514',
        message = 'Cumulative refunds cannot exceed the original payment amount';
    end if;

    v_expected_refundable := v_payment.amount - v_new_total_refunded;
    if p_verified_refundable_amount is null or p_verified_refundable_amount <> v_expected_refundable then
      raise exception using errcode = '23514',
        message = 'Provider-verified remaining refundable balance does not match expected ledger balance';
    end if;

    update public.payment_refunds
    set status = 'succeeded',
        reported_refundable_amount = p_verified_refundable_amount,
        provider_verified_status = left(coalesce(nullif(btrim(p_provider_refund_status), ''), 'succeeded'), 100),
        provider_verified_at = v_now,
        provider_completed_at = coalesce(p_provider_completed_at, provider_completed_at, v_now),
        reconciled_by = p_actor_user_id,
        reconciled_at = v_now,
        reconciliation_note = left(coalesce(nullif(btrim(p_note), ''), 'Verified against payment provider API.'), 500)
    where id = v_refund.id;

    v_new_payment_status := case
      when v_new_total_refunded = v_payment.amount then 'refunded'::public.cbbs_payment_status
      else 'partially_refunded'::public.cbbs_payment_status
    end;

    update public.payment_transactions
    set status = v_new_payment_status
    where id = v_payment.id;

    insert into public.audit_events(actor_user_id, action, entity_type, entity_id, details)
    values (
      p_actor_user_id,
      'payment.refund_reconciled_succeeded',
      'payment_refund',
      v_refund.id,
      jsonb_build_object(
        'payment_transaction_id', v_payment.id,
        'provider_name', v_refund.provider_name,
        'refund_amount', v_refund.amount,
        'retained_amount', v_expected_refundable,
        'payment_status', v_new_payment_status
      )
    );

    return jsonb_build_object(
      'refund_id', v_refund.id,
      'refund_status', 'succeeded',
      'payment_status', v_new_payment_status,
      'retained_amount', v_expected_refundable
    );
  end if;

  if p_provider_outcome = 'verified_failed' then
    update public.payment_refunds
    set status = 'failed',
        provider_verified_status = left(coalesce(nullif(btrim(p_provider_refund_status), ''), 'failed'), 100),
        provider_verified_at = v_now,
        reconciled_by = p_actor_user_id,
        reconciled_at = v_now,
        reconciliation_note = left(coalesce(nullif(btrim(p_note), ''), 'Provider confirmed refund failed.'), 500)
    where id = v_refund.id;

    insert into public.audit_events(actor_user_id, action, entity_type, entity_id, details)
    values (
      p_actor_user_id,
      'payment.refund_reconciled_failed',
      'payment_refund',
      v_refund.id,
      jsonb_build_object('payment_transaction_id', v_payment.id, 'retained_amount', greatest(v_payment.amount - v_prior_refunded, 0))
    );

    return jsonb_build_object(
      'refund_id', v_refund.id,
      'refund_status', 'failed',
      'payment_status', v_payment.status,
      'retained_amount', greatest(v_payment.amount - v_prior_refunded, 0)
    );
  end if;

  if p_provider_outcome = 'rejected' then
    update public.payment_refunds
    set status = 'rejected',
        provider_verified_status = left(coalesce(nullif(btrim(p_provider_refund_status), ''), 'rejected'), 100),
        provider_verified_at = v_now,
        reconciled_by = p_actor_user_id,
        reconciled_at = v_now,
        reconciliation_note = left(coalesce(nullif(btrim(p_note), ''), 'Provider evidence rejected refund reconciliation.'), 500)
    where id = v_refund.id;

    insert into public.audit_events(actor_user_id, action, entity_type, entity_id, details)
    values (
      p_actor_user_id,
      'payment.refund_reconciled_rejected',
      'payment_refund',
      v_refund.id,
      jsonb_build_object('payment_transaction_id', v_payment.id, 'retained_amount', greatest(v_payment.amount - v_prior_refunded, 0))
    );

    return jsonb_build_object(
      'refund_id', v_refund.id,
      'refund_status', 'rejected',
      'payment_status', v_payment.status,
      'retained_amount', greatest(v_payment.amount - v_prior_refunded, 0)
    );
  end if;

  -- Unresolved (e.g., provider API or credentials unavailable): preserve hold, never fabricate success.
  update public.payment_refunds
  set status = 'unresolved',
      provider_verified_status = left(coalesce(nullif(btrim(p_provider_refund_status), ''), 'unresolved'), 100),
      reconciled_by = p_actor_user_id,
      reconciled_at = v_now,
      reconciliation_note = left(coalesce(nullif(btrim(p_note), ''), 'Provider verification unavailable; refund remains unresolved.'), 500)
  where id = v_refund.id;

  insert into public.audit_events(actor_user_id, action, entity_type, entity_id, details)
  values (
    p_actor_user_id,
    'payment.refund_reconciliation_unresolved',
    'payment_refund',
    v_refund.id,
    jsonb_build_object(
      'payment_transaction_id', v_payment.id,
      'note', left(coalesce(nullif(btrim(p_note), ''), 'Provider verification unavailable'), 300)
    )
  );

  return jsonb_build_object(
    'refund_id', v_refund.id,
    'refund_status', 'unresolved',
    'payment_status', v_payment.status,
    'retained_amount', greatest(v_payment.amount - v_prior_refunded, 0)
  );
end;
$$;

revoke all on function public.cbbs_apply_provider_refund_reconciliation(uuid, uuid, text, text, numeric, numeric, timestamptz, text)
  from public, anon, authenticated;
grant execute on function public.cbbs_apply_provider_refund_reconciliation(uuid, uuid, text, text, numeric, numeric, timestamptz, text)
  to service_role;

commit;
