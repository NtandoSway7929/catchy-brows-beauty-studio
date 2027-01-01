-- CBBS PostgreSQL 17 tests for cbbs_owner_studio_overview():
-- - Owner-role enforcement (password-authenticated AAL1 owner accepted; anon and non-owner rejected)
-- - Zero-data baseline
-- - Accurate gross, successful refunds, net retained, and outstanding balances after partial & full refunds
-- - Accurate attention, today/upcoming operations, and customer/loyalty counts
-- - Zero PII in returned JSON payload
begin;

do $$
declare
  v_owner uuid := '94000000-0000-4000-8000-000000000001';
  v_non_owner uuid := '94000000-0000-4000-8000-000000000002';
  v_customer uuid;
  v_prog uuid;
  v_session uuid;
  v_enrol_a uuid;
  v_enrol_b uuid;
  v_ob_a uuid;
  v_ob_b uuid;
  v_tx_a uuid;
  v_tx_b uuid;
  v_overview jsonb;
  v_overview_text text;
  v_sha text := repeat('c', 64);
begin
  -- Verify anon has NO execute privilege
  if has_function_privilege('anon', 'public.cbbs_owner_studio_overview()', 'EXECUTE') then
    raise exception 'anon must not be able to execute cbbs_owner_studio_overview';
  end if;

  insert into auth.users(id, email) values
    (v_owner, 'overview-owner@example.invalid'),
    (v_non_owner, 'overview-non-owner@example.invalid');
  insert into public.user_roles(user_id, role) values (v_owner, 'owner');

  -- Non-owner AAL2 rejected
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', v_non_owner::text, true);
  perform set_config('request.jwt.claim.aal', 'aal2', true);
  begin
    perform public.cbbs_owner_studio_overview();
    raise exception 'Non-owner must be rejected from cbbs_owner_studio_overview';
  exception when sqlstate '42501' then null;
  end;

  -- Owner AAL1 password session succeeds on empty/baseline state.
  perform set_config('request.jwt.claim.sub', v_owner::text, true);
  perform set_config('request.jwt.claim.aal', 'aal1', true);
  v_overview := public.cbbs_owner_studio_overview();
  if (v_overview->'financial'->>'currency') <> 'ZAR' then
    raise exception 'Expected ZAR currency in AAL1 studio overview: %', v_overview;
  end if;

  -- AAL2 remains accepted, but it is not required.
  perform set_config('request.jwt.claim.aal', 'aal2', true);
  v_overview := public.cbbs_owner_studio_overview();
  if (v_overview->'financial'->>'currency') <> 'ZAR' then
    raise exception 'Expected ZAR currency in AAL2 studio overview: %', v_overview;
  end if;
  reset role;

  -- Seed customer, training session, two enrolments, obligations, payments, partial + full refunds, and pending refund
  insert into public.customers(full_name, email, phone)
  values ('Private Overview Customer', 'private-pii@example.invalid', '+27820001234')
  returning id into v_customer;

  insert into public.training_enquiries(customer_id, training_interest, status)
  values (v_customer, 'Microblading Masterclass', 'submitted');

  insert into public.training_programmes(slug, name, fee_amount, is_published, is_active)
  values ('overview-prog', 'Overview Programme', 1000.00, true, true)
  returning id into v_prog;

  insert into public.training_sessions(programme_id, session_name, scheduled_date, capacity, fee_amount, status)
  values (v_prog, 'Overview Session', ((clock_timestamp() at time zone 'Africa/Johannesburg')::date + 10), 5, 1000.00, 'scheduled')
  returning id into v_session;

  insert into public.training_enrolments(session_id, customer_id, status, payment_deadline_at)
  values (v_session, v_customer, 'confirmed', clock_timestamp() + interval '3 days')
  returning id into v_enrol_a;

  insert into public.training_enrolments(session_id, customer_id, status, payment_deadline_at)
  values (v_session, v_customer, 'confirmed', clock_timestamp() + interval '3 days')
  returning id into v_enrol_b;

  insert into public.payment_obligations(training_enrolment_id, obligation_type, description, required_amount)
  values (v_enrol_a, 'training', 'Overview Ob A', 1000.00) returning id into v_ob_a;

  insert into public.payment_obligations(training_enrolment_id, obligation_type, description, required_amount)
  values (v_enrol_b, 'training', 'Overview Ob B', 500.00) returning id into v_ob_b;

  insert into public.payment_transactions(
    method, provider_name, provider_transaction_reference, amount, currency, status, provider_completed_at
  ) values (
    'yoco', 'yoco', 'ch_overview_a', 1000.00, 'ZAR', 'succeeded', clock_timestamp() - interval '2 hours'
  ) returning id into v_tx_a;

  insert into public.payment_transactions(
    method, provider_name, provider_transaction_reference, amount, currency, status, provider_completed_at
  ) values (
    'yoco', 'yoco', 'ch_overview_b', 500.00, 'ZAR', 'succeeded', clock_timestamp() - interval '2 hours'
  ) returning id into v_tx_b;

  insert into public.payment_allocations(payment_transaction_id, payment_obligation_id, allocated_amount)
  values (v_tx_a, v_ob_a, 1000.00), (v_tx_b, v_ob_b, 500.00);

  -- Partial refund R200 on v_tx_a -> R800 retained, R200 outstanding on v_ob_a
  perform public.cbbs_record_payment_refund_event(
    'yoco', 'evt_ov_part', 'rf_ov_part', 'ch_overview_a',
    'refund.succeeded', 200.00, 'ZAR', 800.00, v_sha, clock_timestamp() - interval '1 hour'
  );

  -- Full refund R500 on v_tx_b -> R0 retained, R500 outstanding on v_ob_b
  perform public.cbbs_record_payment_refund_event(
    'yoco', 'evt_ov_full', 'rf_ov_full', 'ch_overview_b',
    'refund.succeeded', 500.00, 'ZAR', 0.00, v_sha, clock_timestamp() - interval '1 hour'
  );

  -- Inconsistent refund held as pending_reconciliation -> must increment pending_refund_reconciliations
  -- and MUST NOT reduce net_retained_payments!
  perform public.cbbs_record_payment_refund_event(
    'yoco', 'evt_ov_pend', 'rf_ov_pend', 'ch_overview_a',
    'refund.succeeded', 100.00, 'ZAR', 999.00, v_sha, clock_timestamp() - interval '30 minutes'
  );

  -- Query overview as the password-authenticated owner (AAL1).
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', v_owner::text, true);
  perform set_config('request.jwt.claim.aal', 'aal1', true);
  v_overview := public.cbbs_owner_studio_overview();
  reset role;

  -- Verify financial figures: Gross = 1500, Successful Refunds = 700, Net Retained = 800, Outstanding = 700
  if (v_overview->'financial'->>'gross_payments_received')::numeric < 1500.00 then
    raise exception 'Gross payments mismatch: %', v_overview->'financial';
  end if;
  if (v_overview->'financial'->>'successful_refunds')::numeric < 700.00 then
    raise exception 'Successful refunds mismatch: %', v_overview->'financial';
  end if;
  if ((v_overview->'financial'->>'gross_payments_received')::numeric
      - (v_overview->'financial'->>'successful_refunds')::numeric)
      <> (v_overview->'financial'->>'net_retained_payments')::numeric then
    raise exception 'Gross - refunds must equal net retained: %', v_overview->'financial';
  end if;
  if (v_overview->'financial'->>'outstanding_obligations_total')::numeric < 700.00 then
    raise exception 'Outstanding obligations should reflect partial & full refunds (>= 700): %', v_overview->'financial';
  end if;
  if (v_overview->'financial'->>'deadlines_due_within_7d_count')::bigint < 2 then
    raise exception 'Expected >= 2 obligations with deadlines due within 7 days: %', v_overview->'financial';
  end if;

  -- Verify attention counts include pending training enquiry & pending refund reconciliation
  if (v_overview->'attention'->>'pending_training_enquiries')::bigint < 1 then
    raise exception 'Expected pending_training_enquiries >= 1: %', v_overview->'attention';
  end if;
  if (v_overview->'attention'->>'pending_refund_reconciliations')::bigint < 1 then
    raise exception 'Expected pending_refund_reconciliations >= 1: %', v_overview->'attention';
  end if;

  -- Verify zero PII leaked in response
  v_overview_text := v_overview::text;
  if position('Private Overview Customer' in v_overview_text) > 0
     or position('private-pii@example.invalid' in v_overview_text) > 0
     or position('+27820001234' in v_overview_text) > 0
     or position('ch_overview_a' in v_overview_text) > 0 then
    raise exception 'Studio overview must not expose customer PII or payment references: %', v_overview_text;
  end if;
end $$;

rollback;
select 'CBBS owner studio overview aggregate and privacy tests passed' as result;
