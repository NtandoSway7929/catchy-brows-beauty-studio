-- Reconciliation tests run after all migrations in disposable PostgreSQL 17.
-- Covers success, repeat delivery, mismatches and delayed transaction creation.

do $$
declare
  event_id uuid;
  payment_id uuid;
  mismatch_event_id uuid;
  missing_event_id uuid;
  result text;
  completed_at timestamptz := '2026-12-23 10:15:00+02'::timestamptz;
begin
  insert into public.payment_transactions
    (method, provider_name, provider_transaction_reference, amount, currency, status)
  values ('payfast', 'payfast', 'CI-PF-RECON-001', 125.00, 'ZAR', 'pending')
  returning id into payment_id;

  insert into public.payment_provider_events (
    provider_name, provider_event_key, provider_transaction_reference,
    event_type, payload_sha256, verification_status, signature_verified_at,
    provider_confirmed_at, verified_provider_completed_at,
    verified_provider_amount, verified_provider_currency
  ) values (
    'payfast', 'ci-payfast-recon-001', 'CI-PF-RECON-001',
    'payment.completed', repeat('b', 64), 'verified', now(),
    now(), completed_at, 125.00, 'ZAR'
  ) returning id into event_id;

  result := public.reconcile_verified_payment_provider_event(event_id);
  if result <> 'processed' then
    raise exception 'Expected successful reconciliation, got %', result;
  end if;

  if not exists (
    select 1 from public.payment_transactions
    where id = payment_id and status = 'succeeded'
      and provider_completed_at = completed_at
  ) then
    raise exception 'Verified provider completion was not written to the payment ledger';
  end if;

  if not exists (
    select 1 from public.payment_provider_events
    where id = event_id and processing_status = 'processed'
      and payment_transaction_id = payment_id and processed_at is not null
  ) then
    raise exception 'Reconciled event was not linked and marked processed';
  end if;

  result := public.reconcile_verified_payment_provider_event(event_id);
  if result <> 'processed' then
    raise exception 'Repeat reconciliation was not idempotent: %', result;
  end if;

  -- A verified amount mismatch must never mark the payment as successful.
  insert into public.payment_transactions
    (method, provider_name, provider_transaction_reference, amount, currency, status)
  values ('yoco', 'yoco', 'CI-YOCO-RECON-MISMATCH', 250.00, 'ZAR', 'pending')
  returning id into payment_id;

  insert into public.payment_provider_events (
    provider_name, provider_event_key, provider_transaction_reference,
    event_type, payload_sha256, verification_status, signature_verified_at,
    provider_confirmed_at, verified_provider_completed_at,
    verified_provider_amount, verified_provider_currency
  ) values (
    'yoco', 'ci-yoco-recon-mismatch', 'CI-YOCO-RECON-MISMATCH',
    'payment.succeeded', repeat('c', 64), 'verified', now(),
    now(), completed_at, 249.00, 'ZAR'
  ) returning id into mismatch_event_id;

  result := public.reconcile_verified_payment_provider_event(mismatch_event_id);
  if result <> 'rejected'
     or (select status from public.payment_transactions where id = payment_id) <> 'pending' then
    raise exception 'Amount mismatch was not rejected safely';
  end if;

  -- An authenticated event may arrive before its local payment record; retry later.
  insert into public.payment_provider_events (
    provider_name, provider_event_key, provider_transaction_reference,
    event_type, payload_sha256, verification_status, signature_verified_at,
    provider_confirmed_at, verified_provider_completed_at,
    verified_provider_amount, verified_provider_currency
  ) values (
    'payfast', 'ci-payfast-recon-missing', 'CI-PF-RECON-NOT-YET-CREATED',
    'payment.completed', repeat('d', 64), 'verified', now(),
    now(), completed_at, 75.00, 'ZAR'
  ) returning id into missing_event_id;

  result := public.reconcile_verified_payment_provider_event(missing_event_id);
  if result <> 'retry'
     or not exists (
       select 1 from public.payment_provider_events
       where id = missing_event_id and processing_status = 'retry'
         and last_error_code = 'payment_transaction_not_found'
     ) then
    raise exception 'Missing payment transaction was not queued for retry';
  end if;

  if has_function_privilege('anon',
       'public.reconcile_verified_payment_provider_event(uuid)', 'execute')
     or has_function_privilege('authenticated',
       'public.reconcile_verified_payment_provider_event(uuid)', 'execute')
     or not has_function_privilege('service_role',
       'public.reconcile_verified_payment_provider_event(uuid)', 'execute') then
    raise exception 'Provider reconciliation RPC privilege boundary is incorrect';
  end if;
end;
$$;

select 'CBBS provider event reconciliation tests passed' as result;
