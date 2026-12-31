-- Run after all migrations as postgres in the disposable PostgreSQL 17 CI database.
-- Exercises inbox idempotency, verification gates, processing-state consistency and API isolation.

do $$
declare
  event_id uuid;
  payment_id uuid;
  rejected boolean;
begin
  insert into public.payment_transactions
    (method, provider_name, provider_transaction_reference, amount, currency, status)
  values ('payfast', 'payfast', 'CI-PF-INBOX-001', 125.00, 'ZAR', 'pending')
  returning id into payment_id;

  insert into public.payment_provider_events (
    provider_name, provider_event_key, provider_transaction_reference,
    event_type, payload_sha256
  ) values (
    'payfast', 'ci-payfast-event-001', 'CI-PF-INBOX-001',
    'payment.completed', repeat('a', 64)
  ) returning id into event_id;

  -- A duplicate delivery must not create a second inbox record.
  rejected := false;
  begin
    insert into public.payment_provider_events (
      provider_name, provider_event_key, provider_transaction_reference,
      event_type, payload_sha256
    ) values (
      'payfast', 'ci-payfast-event-001', 'CI-PF-INBOX-001',
      'payment.completed', repeat('a', 64)
    );
  exception when unique_violation then
    rejected := true;
  end;
  if not rejected then
    raise exception 'Duplicate provider event key was not rejected';
  end if;

  -- A completion timestamp cannot be recorded as trusted before verification.
  rejected := false;
  begin
    update public.payment_provider_events
    set verified_provider_completed_at = now()
    where id = event_id;
  exception when check_violation then
    rejected := true;
  end;
  if not rejected then
    raise exception 'Unverified provider completion timestamp was accepted';
  end if;

  -- Verified state requires a signature-verification timestamp.
  rejected := false;
  begin
    update public.payment_provider_events
    set verification_status = 'verified'
    where id = event_id;
  exception when check_violation then
    rejected := true;
  end;
  if not rejected then
    raise exception 'Verified event without signature verification timestamp was accepted';
  end if;

  update public.payment_provider_events
  set verification_status = 'verified',
      signature_verified_at = now(),
      provider_confirmed_at = now(),
      verified_provider_completed_at = now(),
      verified_provider_amount = 125.00,
      verified_provider_currency = 'ZAR',
      payment_transaction_id = payment_id
  where id = event_id;

  -- A processed event must have a processed_at timestamp.
  rejected := false;
  begin
    update public.payment_provider_events
    set processing_status = 'processed'
    where id = event_id;
  exception when check_violation then
    rejected := true;
  end;
  if not rejected then
    raise exception 'Processed event without processed_at timestamp was accepted';
  end if;

  update public.payment_provider_events
  set processing_status = 'processed', processed_at = now()
  where id = event_id;

  if not exists (
    select 1 from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname = 'payment_provider_events'
      and c.relrowsecurity
  ) then
    raise exception 'Provider event inbox does not have RLS enabled';
  end if;

  if has_table_privilege('anon', 'public.payment_provider_events', 'select')
     or has_table_privilege('authenticated', 'public.payment_provider_events', 'insert')
     or has_table_privilege('authenticated', 'public.payment_provider_events', 'update') then
    raise exception 'Browser/API role unexpectedly has provider event inbox access';
  end if;
end;
$$;

select 'CBBS provider event inbox tests passed' as result;
