-- CBBS PostgreSQL 17 tests for checkout reservation-first RPCs and refund ledger accounting.
begin;

do $$
declare
  v_customer_id uuid;
  v_prog_id uuid;
  v_session_id uuid;
  v_enrol_pre_id uuid;
  v_enrol_post_id uuid;
  v_ob_a uuid;
  v_ob_b uuid;
  v_ob_pre uuid;
  v_ob_post uuid;
  v_res jsonb;
  v_res_replay jsonb;
  v_attach jsonb;
  v_tx_id uuid;
  v_tx_multi uuid;
  v_tx_pre uuid;
  v_tx_post uuid;
  v_alloc_old uuid;
  v_alloc_new uuid;
  v_rf jsonb;
  v_status text;
  v_retained numeric(12,2);
  v_net_old numeric(12,2);
  v_net_new numeric(12,2);
  v_cancelled integer;
  v_enrol_status text;
  v_sha text := repeat('a', 64);
begin
  -- Verify RLS and zero browser privileges on payment_refunds
  if not (select relrowsecurity from pg_class where oid = 'public.payment_refunds'::regclass) then
    raise exception 'RLS must be enabled on payment_refunds';
  end if;
  if has_table_privilege('anon', 'public.payment_refunds', 'SELECT')
     or has_table_privilege('authenticated', 'public.payment_refunds', 'SELECT') then
    raise exception 'Browser roles must not have direct access to payment_refunds';
  end if;

  -- Seed customer, training programme, session, and obligations
  insert into public.customers(full_name, email)
  values ('Refund Test Customer', 'refund-test@example.invalid')
  returning id into v_customer_id;

  insert into public.training_programmes(slug, name, fee_amount, is_published, is_active)
  values ('refund-test-prog', 'Refund Test Programme', 1000.00, true, true)
  returning id into v_prog_id;

  insert into public.training_sessions(programme_id, session_name, scheduled_date, capacity, fee_amount, status)
  values (v_prog_id, 'Session 1', current_date + 30, 5, 1000.00, 'scheduled')
  returning id into v_session_id;

  insert into public.training_enrolments(session_id, customer_id, status, payment_deadline_at)
  values (v_session_id, v_customer_id, 'confirmed', clock_timestamp() - interval '2 hours')
  returning id into v_enrol_pre_id;

  insert into public.training_enrolments(session_id, customer_id, status, payment_deadline_at)
  values (v_session_id, v_customer_id, 'confirmed', clock_timestamp() - interval '2 hours')
  returning id into v_enrol_post_id;

  insert into public.payment_obligations(training_enrolment_id, obligation_type, description, required_amount)
  values (v_enrol_pre_id, 'training', 'Obligation A', 1000.00) returning id into v_ob_a;

  insert into public.payment_obligations(training_enrolment_id, obligation_type, description, required_amount)
  values (v_enrol_post_id, 'training', 'Obligation B', 1000.00) returning id into v_ob_b;

  -- ==========================================================================
  -- PART A: CHECKOUT RESERVATION & ATTACHMENT TESTS
  -- ==========================================================================

  -- 1. Reserve checkout attempt (provider_session_reference initially NULL, status = 'created')
  v_res := public.cbbs_reserve_payment_checkout_attempt(
    v_ob_a, 'yoco', 1000.00, 'cbbs-yoco-res-1'
  );
  if v_res->>'status' <> 'created' or (v_res->>'provider_session_reference') is not null then
    raise exception 'Reservation must start in created state with null session reference: %', v_res;
  end if;

  -- 2. Duplicate reservation with identical params is idempotent (no second tx)
  v_res_replay := public.cbbs_reserve_payment_checkout_attempt(
    v_ob_a, 'yoco', 1000.00, 'cbbs-yoco-res-1'
  );
  if v_res_replay->>'idempotent_replay' <> 'true'
     or v_res_replay->>'payment_transaction_id' <> v_res->>'payment_transaction_id' then
    raise exception 'Duplicate reservation must return existing transaction idempotently';
  end if;

  -- 3. Conflicting attempt_reference (different amount) must be rejected
  begin
    perform public.cbbs_reserve_payment_checkout_attempt(
      v_ob_a, 'yoco', 500.00, 'cbbs-yoco-res-1'
    );
    raise exception 'Expected conflict error for reused attempt_reference';
  exception when check_violation then
    null;
  end;

  -- 4. Attach provider session idempotently; reject conflicting session reference
  v_attach := public.cbbs_attach_payment_checkout_session('cbbs-yoco-res-1', 'ch_yoco_live_1000');
  if v_attach->>'status' <> 'checkout_open'
     or v_attach->>'provider_session_reference' <> 'ch_yoco_live_1000' then
    raise exception 'Session attachment failed: %', v_attach;
  end if;

  v_attach := public.cbbs_attach_payment_checkout_session('cbbs-yoco-res-1', 'ch_yoco_live_1000');
  if v_attach->>'idempotent_replay' <> 'true' then
    raise exception 'Session attachment replay must be idempotent';
  end if;

  begin
    perform public.cbbs_attach_payment_checkout_session('cbbs-yoco-res-1', 'ch_yoco_DIFFERENT');
    raise exception 'Expected conflict error on different provider_session_reference';
  exception when check_violation then
    null;
  end;

  -- 5. Definitive failure closes an unattached reservation cleanly (use v_ob_b since v_ob_a is already fully reserved)
  perform public.cbbs_reserve_payment_checkout_attempt(v_ob_b, 'yoco', 200.00, 'cbbs-yoco-fail-1');
  perform public.cbbs_fail_payment_checkout_reservation('cbbs-yoco-fail-1', 'yoco_checkout_rejected');
  select status into v_status from public.payment_checkout_attempts where attempt_reference = 'cbbs-yoco-fail-1';
  if v_status <> 'failed' then
    raise exception 'Failed reservation must be in failed state, got %', v_status;
  end if;

  -- ==========================================================================
  -- PART B: REFUND LEDGER, PARTIAL/FULL REFUNDS, & IMMUTABILITY TESTS
  -- ==========================================================================

  v_tx_id := (v_res->>'payment_transaction_id')::uuid;
  update public.payment_transactions
  set status = 'succeeded', provider_completed_at = clock_timestamp() - interval '5 hours'
  where id = v_tx_id;

  -- Allocate full R1,000 to Obligation A
  insert into public.payment_allocations(payment_transaction_id, payment_obligation_id, allocated_amount)
  values (v_tx_id, v_ob_a, 1000.00);

  -- Direct unbacked tampering on allocated payment status must STILL fail
  begin
    update public.payment_transactions set status = 'refunded' where id = v_tx_id;
    raise exception 'Unbacked status mutation on allocated payment should fail';
  exception when check_violation then
    null;
  end;

  -- 1. R200 partial refund against R1,000 leaves R800 retained and status = 'partially_refunded'
  v_rf := public.cbbs_record_payment_refund_event(
    'yoco', 'evt_rf_200', 'rf_200', 'ch_yoco_live_1000',
    'refund.succeeded', 200.00, 'ZAR', 800.00, v_sha, clock_timestamp() - interval '3 hours'
  );
  if v_rf->>'payment_status' <> 'partially_refunded' or (v_rf->>'retained_amount')::numeric <> 800.00 then
    raise exception 'Expected partially_refunded with 800.00 retained, got %', v_rf;
  end if;

  -- 2. Duplicate successful refund event is idempotent
  v_rf := public.cbbs_record_payment_refund_event(
    'yoco', 'evt_rf_200', 'rf_200', 'ch_yoco_live_1000',
    'refund.succeeded', 200.00, 'ZAR', 800.00, v_sha, clock_timestamp() - interval '3 hours'
  );
  if v_rf->>'duplicate' <> 'true' or (v_rf->>'retained_amount')::numeric <> 800.00 then
    raise exception 'Duplicate refund must be idempotent: %', v_rf;
  end if;

  -- 3. Failed refund recorded but does NOT reduce retained amount
  v_rf := public.cbbs_record_payment_refund_event(
    'yoco', 'evt_rf_fail', 'rf_fail', 'ch_yoco_live_1000',
    'refund.failed', 300.00, 'ZAR', 800.00, v_sha, clock_timestamp() - interval '3 hours'
  );
  if v_rf->>'refund_status' <> 'failed' or (v_rf->>'retained_amount')::numeric <> 800.00 then
    raise exception 'Failed refund must not reduce retained balance: %', v_rf;
  end if;

  -- 4. Inconsistent refundableAmount held for reconciliation without reducing retained balance
  v_rf := public.cbbs_record_payment_refund_event(
    'yoco', 'evt_rf_inconsistent', 'rf_inc', 'ch_yoco_live_1000',
    'refund.succeeded', 100.00, 'ZAR', 999.00, v_sha, clock_timestamp() - interval '3 hours'
  );
  if v_rf->>'refund_status' <> 'pending_reconciliation' or (v_rf->>'retained_amount')::numeric <> 800.00 then
    raise exception 'Inconsistent refundableAmount must be held for reconciliation: %', v_rf;
  end if;

  -- 5. Second partial refund (R300) -> cumulative R500 refunded, R500 retained
  v_rf := public.cbbs_record_payment_refund_event(
    'yoco', 'evt_rf_300', 'rf_300', 'ch_yoco_live_1000',
    'refund.succeeded', 300.00, 'ZAR', 500.00, v_sha, clock_timestamp() - interval '3 hours'
  );
  if v_rf->>'payment_status' <> 'partially_refunded' or (v_rf->>'retained_amount')::numeric <> 500.00 then
    raise exception 'Second partial refund mismatch: %', v_rf;
  end if;

  -- 6. Refund exceeding original payment rejected (500 + 600 > 1000)
  begin
    perform public.cbbs_record_payment_refund_event(
      'yoco', 'evt_rf_over', 'rf_over', 'ch_yoco_live_1000',
      'refund.succeeded', 600.00, 'ZAR', 0.00, v_sha, clock_timestamp()
    );
    raise exception 'Over-refund should have been rejected';
  exception when check_violation then
    null;
  end;

  -- 7. Final R500 refund -> fully refunded (R0 retained, original amount preserved at R1000)
  v_rf := public.cbbs_record_payment_refund_event(
    'yoco', 'evt_rf_500', 'rf_500', 'ch_yoco_live_1000',
    'refund.succeeded', 500.00, 'ZAR', 0.00, v_sha, clock_timestamp() - interval '3 hours'
  );
  if v_rf->>'payment_status' <> 'refunded' or (v_rf->>'retained_amount')::numeric <> 0.00 then
    raise exception 'Full refund should leave 0 retained and refunded status: %', v_rf;
  end if;

  -- ==========================================================================
  -- PART C: MULTI-OBLIGATION DETERMINISTIC LIFO REFUND DISTRIBUTION
  -- ==========================================================================
  insert into public.payment_transactions(
    method, provider_name, provider_transaction_reference, amount, currency, status, provider_completed_at
  ) values (
    'yoco', 'yoco', 'ch_multi_1000', 1000.00, 'ZAR', 'succeeded', clock_timestamp() - interval '6 hours'
  ) returning id into v_tx_multi;

  insert into public.payment_allocations(payment_transaction_id, payment_obligation_id, allocated_amount, created_at)
  values (v_tx_multi, v_ob_a, 600.00, clock_timestamp() - interval '5 hours')
  returning id into v_alloc_old;

  insert into public.payment_allocations(payment_transaction_id, payment_obligation_id, allocated_amount, created_at)
  values (v_tx_multi, v_ob_b, 400.00, clock_timestamp() - interval '4 hours')
  returning id into v_alloc_new;

  -- R500 refund reduces newer allocation (R400 -> R0) and older allocation (R600 -> R500)
  perform public.cbbs_record_payment_refund_event(
    'yoco', 'evt_multi_500', 'rf_multi_500', 'ch_multi_1000',
    'refund.succeeded', 500.00, 'ZAR', 500.00, v_sha, clock_timestamp() - interval '3 hours'
  );

  v_net_old := app_private.cbbs_allocation_net_amount(v_alloc_old, null);
  v_net_new := app_private.cbbs_allocation_net_amount(v_alloc_new, null);
  if v_net_old <> 500.00 or v_net_new <> 0.00 then
    raise exception 'Expected deterministic LIFO net amounts (500.00, 0.00), got (%, %)', v_net_old, v_net_new;
  end if;

  -- ==========================================================================
  -- PART D: HISTORICAL DEADLINE VS POST-DEADLINE REFUND TREATMENT
  -- ==========================================================================
  -- Enrolment 1 (v_enrol_pre_id, deadline = now - 2h): paid R1000 before deadline, refunded R1000 BEFORE deadline (now - 3h) -> MUST cancel!
  -- Enrolment 2 (v_enrol_post_id, deadline = now - 2h): paid R1000 before deadline, refunded R1000 AFTER deadline (now - 1h) -> MUST remain confirmed!
  insert into public.payment_obligations(training_enrolment_id, obligation_type, description, required_amount)
  values (v_enrol_pre_id, 'training', 'Pre-deadline test', 1000.00) returning id into v_ob_pre;

  insert into public.payment_obligations(training_enrolment_id, obligation_type, description, required_amount)
  values (v_enrol_post_id, 'training', 'Post-deadline test', 1000.00) returning id into v_ob_post;

  -- Clean out earlier test obligations on v_enrol_post_id/v_enrol_pre_id? Instead use fresh enrolments!
  insert into public.training_enrolments(session_id, customer_id, status, payment_deadline_at)
  values (v_session_id, v_customer_id, 'confirmed', clock_timestamp() - interval '2 hours')
  returning id into v_enrol_pre_id;

  insert into public.training_enrolments(session_id, customer_id, status, payment_deadline_at)
  values (v_session_id, v_customer_id, 'confirmed', clock_timestamp() - interval '2 hours')
  returning id into v_enrol_post_id;

  insert into public.payment_obligations(training_enrolment_id, obligation_type, description, required_amount)
  values (v_enrol_pre_id, 'training', 'Fresh Pre-deadline', 1000.00) returning id into v_ob_pre;

  insert into public.payment_obligations(training_enrolment_id, obligation_type, description, required_amount)
  values (v_enrol_post_id, 'training', 'Fresh Post-deadline', 1000.00) returning id into v_ob_post;

  insert into public.payment_transactions(
    method, provider_name, provider_transaction_reference, amount, currency, status, provider_completed_at
  ) values (
    'yoco', 'yoco', 'ch_deadline_pre', 1000.00, 'ZAR', 'succeeded', clock_timestamp() - interval '5 hours'
  ) returning id into v_tx_pre;

  insert into public.payment_transactions(
    method, provider_name, provider_transaction_reference, amount, currency, status, provider_completed_at
  ) values (
    'yoco', 'yoco', 'ch_deadline_post', 1000.00, 'ZAR', 'succeeded', clock_timestamp() - interval '5 hours'
  ) returning id into v_tx_post;

  insert into public.payment_allocations(payment_transaction_id, payment_obligation_id, allocated_amount)
  values (v_tx_pre, v_ob_pre, 1000.00), (v_tx_post, v_ob_post, 1000.00);

  -- Refund pre-deadline enrolment BEFORE deadline (now - 3h)
  perform public.cbbs_record_payment_refund_event(
    'yoco', 'evt_dl_pre', 'rf_dl_pre', 'ch_deadline_pre',
    'refund.succeeded', 200.00, 'ZAR', 800.00, v_sha, clock_timestamp() - interval '3 hours'
  );

  -- Refund post-deadline enrolment AFTER deadline (now - 30m)
  v_rf := public.cbbs_record_payment_refund_event(
    'yoco', 'evt_dl_post', 'rf_dl_post', 'ch_deadline_post',
    'refund.succeeded', 1000.00, 'ZAR', 0.00, v_sha, clock_timestamp() - interval '30 minutes'
  );
  if v_rf->>'post_deadline_refund' <> 'true' then
    raise exception 'Post-deadline refund flag should be true: %', v_rf;
  end if;

  v_cancelled := public.process_expired_payment_deadlines(100);

  select status into v_enrol_status from public.training_enrolments where id = v_enrol_pre_id;
  if v_enrol_status <> 'cancelled' then
    raise exception 'Pre-deadline refund reducing balance below required must cancel booking; got %', v_enrol_status;
  end if;

  select status into v_enrol_status from public.training_enrolments where id = v_enrol_post_id;
  if v_enrol_status <> 'confirmed' then
    raise exception 'Post-deadline refund must NOT auto-cancel already-confirmed booking; got %', v_enrol_status;
  end if;
end $$;

rollback;
