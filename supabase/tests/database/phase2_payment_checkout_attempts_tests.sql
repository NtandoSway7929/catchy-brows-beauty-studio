-- Run after all CBBS migrations in the disposable PostgreSQL test database.
-- Verifies checkout-attempt traceability, state consistency and API-role isolation.

do $$
declare
  customer_id uuid;
  programme_id uuid;
  session_id uuid;
  enrolment_id uuid;
  obligation_id uuid;
  payment_id uuid;
  attempt_id uuid;
  rejected boolean := false;
begin
  insert into public.customers (full_name, email, phone)
  values ('CI Checkout Attempt Customer', 'checkout-attempt@example.invalid', '+27820000001')
  returning id into customer_id;

  insert into public.training_programmes (slug, name)
  values ('ci-checkout-attempt', 'CI checkout attempt')
  returning id into programme_id;

  insert into public.training_sessions
    (programme_id, scheduled_date, starts_at, ends_at, capacity)
  values (
    programme_id, current_date + 50,
    ((current_date + 50)::timestamp at time zone 'Africa/Johannesburg'),
    (((current_date + 50)::timestamp + interval '4 hours') at time zone 'Africa/Johannesburg'),
    10
  ) returning id into session_id;

  insert into public.training_enrolments (session_id, customer_id, status, payment_deadline_at)
  values (session_id, customer_id, 'confirmed', now() + interval '40 days')
  returning id into enrolment_id;

  insert into public.payment_obligations
    (training_enrolment_id, obligation_type, description, required_amount)
  values (enrolment_id, 'training', 'Checkout attempt obligation', 250)
  returning id into obligation_id;

  insert into public.payment_transactions
    (method, provider_name, provider_transaction_reference, amount, currency, status)
  values ('payfast', 'payfast', 'CI-CHECKOUT-ATTEMPT-001', 250, 'ZAR', 'pending')
  returning id into payment_id;

  insert into public.payment_checkout_attempts
    (payment_obligation_id, payment_transaction_id, provider_name, attempt_reference,
     provider_session_reference, amount, currency, status)
  values (obligation_id, payment_id, 'payfast', 'CI-CHECKOUT-ATTEMPT-001',
          'CI-PF-SESSION-001', 250, 'ZAR', 'awaiting_provider')
  returning id into attempt_id;

  if not exists (
    select 1 from public.payment_checkout_attempts
    where id = attempt_id and payment_obligation_id = obligation_id
      and payment_transaction_id = payment_id and amount = 250
  ) then
    raise exception 'Checkout attempt was not linked to its obligation and transaction';
  end if;

  update public.payment_checkout_attempts
  set status = 'verification_required',
      verification_required_at = clock_timestamp()
  where id = attempt_id;

  if not exists (
    select 1 from public.payment_checkout_attempts
    where id = attempt_id and status = 'verification_required'
      and verification_required_at is not null
  ) then
    raise exception 'Unresolved checkout attempt did not enter verification-required state';
  end if;

  update public.payment_checkout_attempts
  set status = 'succeeded', verification_required_at = null, resolved_at = clock_timestamp()
  where id = attempt_id;

  if not exists (
    select 1 from public.payment_checkout_attempts
    where id = attempt_id and status = 'succeeded' and resolved_at is not null
  ) then
    raise exception 'Resolved checkout attempt state was not persisted';
  end if;

  begin
    insert into public.payment_checkout_attempts
      (payment_obligation_id, provider_name, attempt_reference, amount, status)
    values (obligation_id, 'yoco', 'CI-CHECKOUT-INVALID-STATE', 250, 'succeeded');
    rejected := false;
  exception when check_violation then
    rejected := true;
  end;
  if not rejected then
    raise exception 'Terminal checkout state without resolved_at was accepted';
  end if;

  if not (
    (select relrowsecurity from pg_class where oid = 'public.payment_checkout_attempts'::regclass)
  ) then
    raise exception 'Checkout attempts table must have RLS enabled';
  end if;

  if has_table_privilege('anon', 'public.payment_checkout_attempts', 'select')
     or has_table_privilege('authenticated', 'public.payment_checkout_attempts', 'select')
     or has_table_privilege('anon', 'public.payment_checkout_attempts', 'insert')
     or has_table_privilege('authenticated', 'public.payment_checkout_attempts', 'insert') then
    raise exception 'Browser roles must not access checkout attempt records directly';
  end if;
end;
$$;

select 'CBBS checkout-attempt traceability tests passed' as result;
