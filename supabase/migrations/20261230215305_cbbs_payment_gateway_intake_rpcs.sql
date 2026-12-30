-- CBBS: server-side PayFast and Yoco checkout attempt creation and verified provider event intake RPCs.
-- Service-role only; browser/API roles cannot call these directly.

begin;

create or replace function public.cbbs_create_payment_checkout_attempt(
  p_obligation_id uuid,
  p_provider_name text,
  p_amount numeric,
  p_attempt_reference text,
  p_provider_session_reference text default null,
  p_expires_at timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_obligation public.payment_obligations%rowtype;
  v_allocated numeric;
  v_outstanding numeric;
  v_tx_id uuid;
  v_attempt_id uuid;
begin
  if p_provider_name not in ('payfast', 'yoco') then
    raise exception using errcode = '22023', message = 'Unsupported payment provider';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception using errcode = '22023', message = 'Checkout amount must be greater than zero';
  end if;
  if p_attempt_reference is null or length(btrim(p_attempt_reference)) not between 4 and 200 then
    raise exception using errcode = '22023', message = 'A valid attempt reference is required';
  end if;

  select * into v_obligation
  from public.payment_obligations
  where id = p_obligation_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'Payment obligation not found';
  end if;

  select coalesce(sum(pa.allocated_amount), 0)
  into v_allocated
  from public.payment_allocations pa
  join public.payment_transactions pt on pt.id = pa.payment_transaction_id
  where pa.payment_obligation_id = p_obligation_id
    and pt.status = 'succeeded';

  v_outstanding := greatest(v_obligation.required_amount - v_allocated, 0);
  if p_amount > v_outstanding then
    raise exception using errcode = '23514', message = 'Checkout amount exceeds outstanding obligation balance';
  end if;

  insert into public.payment_transactions(
    method, provider_name, provider_transaction_reference, amount, currency, status
  ) values (
    p_provider_name::public.cbbs_payment_method,
    p_provider_name,
    coalesce(nullif(btrim(p_provider_session_reference), ''), btrim(p_attempt_reference)),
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
    btrim(p_attempt_reference),
    nullif(btrim(coalesce(p_provider_session_reference, '')), ''),
    p_amount,
    'ZAR',
    'checkout_open',
    coalesce(p_expires_at, clock_timestamp() + interval '1 hour')
  )
  returning id into v_attempt_id;

  insert into public.audit_events(actor_user_id, action, entity_type, entity_id, details)
  values (
    null,
    'payment.checkout_created',
    'payment_checkout_attempt',
    v_attempt_id,
    jsonb_build_object(
      'obligation_id', p_obligation_id,
      'provider_name', p_provider_name,
      'amount', p_amount,
      'currency', 'ZAR',
      'attempt_reference', btrim(p_attempt_reference)
    )
  );

  return jsonb_build_object(
    'checkout_attempt_id', v_attempt_id,
    'payment_transaction_id', v_tx_id,
    'attempt_reference', btrim(p_attempt_reference),
    'amount', p_amount,
    'currency', 'ZAR'
  );
end;
$$;

revoke all on function public.cbbs_create_payment_checkout_attempt(uuid, text, numeric, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.cbbs_create_payment_checkout_attempt(uuid, text, numeric, text, text, timestamptz) to service_role;

-- Service-role RPC: idempotently ingest a signature-verified, provider-confirmed PayFast or Yoco event
-- and reconcile it into payment_transactions / payment_checkout_attempts.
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
    provider_name,
    provider_event_key,
    provider_transaction_reference,
    event_type,
    payload_sha256,
    verification_status,
    signature_verified_at,
    provider_confirmed_at,
    verified_provider_completed_at,
    verified_provider_amount,
    verified_provider_currency,
    payment_transaction_id
  ) values (
    p_provider_name,
    p_provider_event_key,
    p_provider_transaction_reference,
    p_event_type,
    p_payload_sha256,
    'verified',
    v_now,
    v_now,
    coalesce(p_verified_completed_at, v_now),
    p_verified_amount,
    coalesce(p_verified_currency, 'ZAR'),
    v_tx_id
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
  elsif p_event_type in ('refund.succeeded', 'REFUNDED') then
    if v_tx_id is not null then
      update public.payment_transactions
      set status = 'refunded'
      where id = v_tx_id
        and status = 'succeeded';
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

revoke all on function public.cbbs_record_verified_payment_provider_event(text, text, text, text, text, numeric, char, timestamptz) from public, anon, authenticated;
grant execute on function public.cbbs_record_verified_payment_provider_event(text, text, text, text, text, numeric, char, timestamptz) to service_role;

commit;
