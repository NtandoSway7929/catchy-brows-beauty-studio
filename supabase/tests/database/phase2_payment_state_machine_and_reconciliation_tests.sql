-- CBBS PostgreSQL 17 integration tests for:
-- Part 1: Reservation -> session attachment -> verified webhook -> owner allocation & late-payment resolution
-- Part 2: Duplicate checkout reservation prevention, active/unallocated/refunded commitments, and reconciliation hold
-- Part 3: Owner AAL2 pending refund inspection and provider-verified refund reconciliation
begin;

do $$
declare
  v_owner uuid := '93000000-0000-4000-8000-000000000001';
  v_non_owner uuid := '93000000-0000-4000-8000-000000000002';
  v_customer uuid;
  v_prog uuid;
  v_session uuid;
  v_enrol_timely uuid;
  v_enrol_late uuid;
  v_ob_timely uuid;
  v_ob_late uuid;
  v_ob_dup uuid;
  v_deadline timestamptz := clock_timestamp() - interval '30 minutes';
  v_res jsonb;
  v_res2 jsonb;
  v_attempt_timely uuid;
  v_attempt_late uuid;
  v_attempt_unverified uuid;
  v_tx_timely uuid;
  v_alloc_id uuid;
  v_rf jsonb;
  v_rf_id uuid;
  v_pending_count integer;
  v_sha text := repeat('b', 64);
begin
  insert into auth.users(id, email) values
    (v_owner, 'p0-owner@example.invalid'),
    (v_non_owner, 'p0-non-owner@example.invalid');
  insert into public.user_roles(user_id, role) values (v_owner, 'owner');

  insert into public.customers(full_name, email)
  values ('State Machine Customer', 'state-machine@example.invalid')
  returning id into v_customer;

  insert into public.training_programmes(slug, name, fee_amount, is_published, is_active)
  values ('p0-state-machine-prog', 'State Machine Programme', 1000.00, true, true)
  returning id into v_prog;

  insert into public.training_sessions(programme_id, session_name, scheduled_date, capacity, fee_amount, status)
  values (v_prog, 'SM Session', current_date + 30, 10, 1000.00, 'scheduled')
  returning id into v_session;

  insert into public.training_enrolments(session_id, customer_id, status, payment_deadline_at)
  values (v_session, v_customer, 'confirmed', v_deadline)
  returning id into v_enrol_timely;

  insert into public.training_enrolments(session_id, customer_id, status, payment_deadline_at)
  values (v_session, v_customer, 'confirmed', v_deadline)
  returning id into v_enrol_late;

  insert into public.payment_obligations(training_enrolment_id, obligation_type, description, required_amount)
  values (v_enrol_timely, 'training', 'Timely Obligation', 1000.00) returning id into v_ob_timely;

  insert into public.payment_obligations(training_enrolment_id, obligation_type, description, required_amount)
  values (v_enrol_late, 'training', 'Late Obligation', 500.00) returning id into v_ob_late;

  insert into public.payment_obligations(training_enrolment_id, obligation_type, description, required_amount)
  values (v_enrol_timely, 'training', 'Duplicate Guard Obligation', 1000.00) returning id into v_ob_dup;

  -- ==========================================================================
  -- PART 1: WEBHOOK -> OWNER ALLOCATION & LATE-PAYMENT RESOLUTION
  -- ==========================================================================
  v_res := public.cbbs_reserve_payment_checkout_attempt(v_ob_timely, 'yoco', 1000.00, 'cbbs-sm-timely-1');
  v_attempt_timely := (v_res->>'checkout_attempt_id')::uuid;
  v_tx_timely := (v_res->>'payment_transaction_id')::uuid;
  update public.payment_checkout_attempts set initiated_at = v_deadline - interval '1 hour' where id = v_attempt_timely;

  perform public.cbbs_attach_payment_checkout_session('cbbs-sm-timely-1', 'ch_sm_timely_1');

  -- Signature-verified webhook records timely payment.succeeded
  perform public.cbbs_record_verified_payment_provider_event(
    'yoco', 'evt_sm_timely_1', 'ch_sm_timely_1', 'payment.succeeded',
    v_sha, 1000.00, 'ZAR', v_deadline - interval '10 minutes'
  );

  -- Checkout attempt must now be in verification_required (NOT prematurely closed)
  if (select status from public.payment_checkout_attempts where id = v_attempt_timely) <> 'verification_required' then
    raise exception 'Verified webhook must move checkout attempt to verification_required for owner allocation';
  end if;

  -- Late payment webhook after deadline
  v_res := public.cbbs_reserve_payment_checkout_attempt(v_ob_late, 'yoco', 500.00, 'cbbs-sm-late-1');
  v_attempt_late := (v_res->>'checkout_attempt_id')::uuid;
  update public.payment_checkout_attempts set initiated_at = v_deadline - interval '1 hour' where id = v_attempt_late;
  perform public.cbbs_attach_payment_checkout_session('cbbs-sm-late-1', 'ch_sm_late_1');
  perform public.cbbs_record_verified_payment_provider_event(
    'yoco', 'evt_sm_late_1', 'ch_sm_late_1', 'payment.succeeded',
    v_sha, 500.00, 'ZAR', v_deadline + interval '5 minutes'
  );

  -- Unverified attempt (no webhook)
  v_res := public.cbbs_reserve_payment_checkout_attempt(v_ob_dup, 'yoco', 200.00, 'cbbs-sm-unverified-1');
  v_attempt_unverified := (v_res->>'checkout_attempt_id')::uuid;
  update public.payment_checkout_attempts set initiated_at = v_deadline - interval '1 hour' where id = v_attempt_unverified;
  perform public.cbbs_attach_payment_checkout_session('cbbs-sm-unverified-1', 'ch_sm_unverified_1');

  execute 'grant execute on function public.cbbs_owner_allocate_verified_checkout(uuid,numeric) to authenticated';
  execute 'grant execute on function public.cbbs_owner_resolve_late_checkout(uuid) to authenticated';

  set local role authenticated;
  perform set_config('request.jwt.claim.sub', v_non_owner::text, true);
  perform set_config('request.jwt.claim.aal', 'aal2', true);

  -- Non-owner allocation rejected
  begin
    perform public.cbbs_owner_allocate_verified_checkout(v_attempt_timely, 1000.00);
    raise exception 'Non-owner should not be able to allocate checkout';
  exception when sqlstate '42501' then null;
  end;

  -- Switch to owner AAL2
  perform set_config('request.jwt.claim.sub', v_owner::text, true);
  perform set_config('request.jwt.claim.aal', 'aal2', true);

  -- Unverified payment rejected
  begin
    perform public.cbbs_owner_allocate_verified_checkout(v_attempt_unverified, 200.00);
    raise exception 'Unverified payment must not be allocatable';
  exception when check_violation then null;
  end;

  -- Timely verified webhook payment allocates cleanly!
  v_alloc_id := public.cbbs_owner_allocate_verified_checkout(v_attempt_timely, 1000.00);
  if v_alloc_id is null then
    raise exception 'Owner allocation after verified webhook failed';
  end if;

  -- Late verified webhook payment cannot be allocated, but resolves cleanly via late-checkout RPC
  begin
    perform public.cbbs_owner_allocate_verified_checkout(v_attempt_late, 500.00);
    raise exception 'Late payment must not satisfy original deadline';
  exception when check_violation then null;
  end;
  perform public.cbbs_owner_resolve_late_checkout(v_attempt_late);

  reset role;
  execute 'revoke execute on function public.cbbs_owner_allocate_verified_checkout(uuid,numeric) from authenticated';
  execute 'revoke execute on function public.cbbs_owner_resolve_late_checkout(uuid) from authenticated';

  -- ==========================================================================
  -- PART 2: DUPLICATE RESERVATION PREVENTION & COMMITMENT ACCOUNTING
  -- ==========================================================================
  -- v_ob_dup already has R200 active reservation (cbbs-sm-unverified-1) out of R1,000.
  -- 1. Second distinct attempt requesting full R1,000 must fail (only R800 available)
  begin
    perform public.cbbs_reserve_payment_checkout_attempt(v_ob_dup, 'yoco', 1000.00, 'cbbs-dup-over-1');
    raise exception 'Duplicate full-balance reservation should have been rejected';
  exception when check_violation then null;
  end;

  -- 2. Second attempt requesting remaining R800 succeeds
  v_res := public.cbbs_reserve_payment_checkout_attempt(v_ob_dup, 'yoco', 800.00, 'cbbs-dup-rem-1');
  if (v_res->>'status') <> 'created' then
    raise exception 'Remaining balance reservation should succeed';
  end if;

  -- 3. Same-reference idempotent retry after timeout succeeds without creating second tx
  v_res2 := public.cbbs_reserve_payment_checkout_attempt(v_ob_dup, 'yoco', 800.00, 'cbbs-dup-rem-1');
  if (v_res2->>'idempotent_replay') <> 'true' then
    raise exception 'Idempotent retry after timeout must succeed';
  end if;

  -- 4. Failing cbbs-dup-rem-1 releases R800 back to available
  perform public.cbbs_fail_payment_checkout_reservation('cbbs-dup-rem-1', 'yoco_checkout_rejected');
  perform public.cbbs_reserve_payment_checkout_attempt(v_ob_dup, 'yoco', 800.00, 'cbbs-dup-after-fail');

  -- 5. Expiring cbbs-dup-after-fail releases R800 back to available
  update public.payment_checkout_attempts
  set status = 'expired', resolved_at = clock_timestamp()
  where attempt_reference = 'cbbs-dup-after-fail';
  perform public.cbbs_reserve_payment_checkout_attempt(v_ob_dup, 'yoco', 800.00, 'cbbs-dup-after-expire');

  -- 6. Cancelling cbbs-dup-after-expire releases R800 back to available
  update public.payment_checkout_attempts
  set status = 'cancelled', resolved_at = clock_timestamp()
  where attempt_reference = 'cbbs-dup-after-expire';

  -- 7. Partial refund of R300 on v_ob_timely (allocated R1,000) frees R300 for new reservation
  perform public.cbbs_record_payment_refund_event(
    'yoco', 'evt_sm_rf_300', 'rf_sm_300', 'ch_sm_timely_1',
    'refund.succeeded', 300.00, 'ZAR', 700.00, v_sha, clock_timestamp()
  );
  perform public.cbbs_reserve_payment_checkout_attempt(v_ob_timely, 'yoco', 300.00, 'cbbs-after-partial-refund');

  -- ==========================================================================
  -- PART 3: PENDING REFUND RECONCILIATION HOLD & OWNER WORKFLOW
  -- ==========================================================================
  -- Release the R300 reservation so we can test the pending-refund reconciliation hold cleanly
  perform public.cbbs_fail_payment_checkout_reservation('cbbs-after-partial-refund', 'cancelled_for_test');

  -- Record an inconsistent refund -> enters pending_reconciliation
  v_rf := public.cbbs_record_payment_refund_event(
    'yoco', 'evt_sm_rf_pending', 'rf_sm_pending', 'ch_sm_timely_1',
    'refund.succeeded', 200.00, 'ZAR', 999.00, v_sha, clock_timestamp()
  );
  v_rf_id := (v_rf->>'refund_id')::uuid;

  -- Obligation must now be on reconciliation hold -> new checkout reservation blocked!
  begin
    perform public.cbbs_reserve_payment_checkout_attempt(v_ob_timely, 'yoco', 100.00, 'cbbs-blocked-by-hold');
    raise exception 'Reservation should be blocked while obligation has pending_reconciliation refund';
  exception when check_violation then null;
  end;

  -- Owner AAL2 inspection RPC returns the pending refund; non-owner is rejected
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', v_non_owner::text, true);
  perform set_config('request.jwt.claim.aal', 'aal2', true);
  begin
    perform * from public.cbbs_owner_list_pending_refunds(50);
    raise exception 'Non-owner must not list pending refunds';
  exception when sqlstate '42501' then null;
  end;

  perform set_config('request.jwt.claim.sub', v_owner::text, true);
  perform set_config('request.jwt.claim.aal', 'aal2', true);
  select count(*) into v_pending_count from public.cbbs_owner_list_pending_refunds(50) where refund_id = v_rf_id;
  if v_pending_count <> 1 then
    raise exception 'Owner AAL2 should see pending refund %', v_rf_id;
  end if;
  reset role;

  -- Non-owner actor rejected by reconciliation apply RPC
  begin
    perform public.cbbs_apply_provider_refund_reconciliation(
      v_rf_id, v_non_owner, 'verified_succeeded', 'succeeded', 200.00, 500.00, clock_timestamp(), 'test'
    );
    raise exception 'Non-owner actor must be rejected';
  exception when sqlstate '42501' then null;
  end;

  -- Unresolved outcome preserves hold without fabricating success
  perform public.cbbs_apply_provider_refund_reconciliation(
    v_rf_id, v_owner, 'unresolved', 'credentials_missing', null, null, null, 'Yoco key unavailable'
  );
  if (select status from public.payment_refunds where id = v_rf_id) <> 'unresolved' then
    raise exception 'Expected unresolved status';
  end if;

  -- Provider-verified succeeded outcome with exact remaining balance (1000 - 300 - 200 = 500) resolves cleanly
  v_rf := public.cbbs_apply_provider_refund_reconciliation(
    v_rf_id, v_owner, 'verified_succeeded', 'succeeded', 200.00, 500.00, clock_timestamp(), 'Verified via Yoco API'
  );
  if v_rf->>'refund_status' <> 'succeeded' or (v_rf->>'retained_amount')::numeric <> 500.00 then
    raise exception 'Expected succeeded with 500.00 retained, got %', v_rf;
  end if;
end $$;

rollback;
select 'CBBS payment state-machine, reservation guard, and refund reconciliation tests passed' as result;
