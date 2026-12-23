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

  -- A verified provider failure must close its linked checkout hold without allocation.
  declare
    failure_customer uuid;
    failure_programme uuid;
    failure_session uuid;
    failure_enrolment uuid;
    failure_obligation uuid;
    failure_payment uuid;
    failure_attempt uuid;
    failure_event uuid;
  begin
    insert into public.customers(full_name,email)
    values('CI Provider Failure Customer','ci-provider-failure@example.invalid')
    returning id into failure_customer;

    insert into public.training_programmes(slug,name)
    values('ci-provider-failure-recon','CI provider failure reconciliation')
    returning id into failure_programme;

    insert into public.training_sessions(programme_id,scheduled_date,starts_at,ends_at,capacity)
    values(failure_programme,current_date+35,
      ((current_date+35)::timestamp at time zone 'Africa/Johannesburg'),
      (((current_date+35)::timestamp+interval '4 hours') at time zone 'Africa/Johannesburg'),5)
    returning id into failure_session;

    insert into public.training_enrolments(session_id,customer_id,status,payment_deadline_at)
    values(failure_session,failure_customer,'confirmed',now()-interval '1 hour')
    returning id into failure_enrolment;

    insert into public.payment_obligations(training_enrolment_id,obligation_type,description,required_amount)
    values(failure_enrolment,'training','Provider failure test',90)
    returning id into failure_obligation;

    insert into public.payment_transactions(method,provider_name,provider_transaction_reference,amount,currency,status)
    values('yoco','yoco','CI-YOCO-VERIFIED-FAIL-001',90,'ZAR','pending')
    returning id into failure_payment;

    insert into public.payment_checkout_attempts(
      payment_obligation_id,payment_transaction_id,provider_name,attempt_reference,
      amount,currency,status,initiated_at,verification_required_at
    ) values (
      failure_obligation,failure_payment,'yoco','CI-YOCO-VERIFIED-FAIL-ATTEMPT',
      90,'ZAR','verification_required',now()-interval '2 hours',now()-interval '1 hour'
    ) returning id into failure_attempt;

    insert into public.payment_provider_events(
      provider_name,provider_event_key,provider_transaction_reference,event_type,
      payload_sha256,verification_status,signature_verified_at,provider_confirmed_at,
      verified_provider_amount,verified_provider_currency,verified_provider_status
    ) values (
      'yoco','ci-yoco-verified-failure-001','CI-YOCO-VERIFIED-FAIL-001',
      'payment.failed',repeat('e',64),'verified',now(),now(),
      90,'ZAR','failed'
    ) returning id into failure_event;

    result := public.reconcile_verified_payment_provider_event(failure_event);
    if result <> 'processed'
       or (select status from public.payment_transactions where id=failure_payment) <> 'failed'
       or (select status from public.payment_checkout_attempts where id=failure_attempt) <> 'failed'
       or (select resolved_at from public.payment_checkout_attempts where id=failure_attempt) is null
       or (select verification_required_at from public.payment_checkout_attempts where id=failure_attempt) is not null then
      raise exception 'Verified provider failure did not safely close its checkout attempt';
    end if;
  end;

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
