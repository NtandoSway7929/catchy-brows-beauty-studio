-- Owner checkout allocation: only authenticated owners can allocate trusted,
-- successful provider transactions completed by the original booking deadline.
do $$
declare
  v_owner uuid := '92000000-0000-4000-8000-000000000001';
  v_non_owner uuid := '92000000-0000-4000-8000-000000000002';
  v_customer uuid;
  v_programme uuid;
  v_session uuid;
  v_training uuid;
  v_training_obligation uuid;
  v_training_payment uuid;
  v_training_attempt uuid;
  v_enquiry uuid;
  v_quote uuid;
  v_event uuid;
  v_event_obligation uuid;
  v_event_payment uuid;
  v_event_attempt uuid;
  v_late_payment uuid;
  v_late_attempt uuid;
  v_allocation uuid;
  v_deadline timestamptz := clock_timestamp() - interval '30 minutes';
  v_start timestamptz := ((current_date + 30)::timestamp at time zone 'Africa/Johannesburg');
begin
  insert into auth.users(id,email) values
    (v_owner,'checkout-owner@example.invalid'),
    (v_non_owner,'checkout-non-owner@example.invalid');
  insert into public.user_roles(user_id,role) values(v_owner,'owner');
  insert into public.customers(full_name,email)
  values('Checkout Allocation Customer','checkout-allocation@example.invalid')
  returning id into v_customer;

  insert into public.training_programmes(slug,name)
  values('ci-owner-checkout-allocation','CI owner checkout allocation')
  returning id into v_programme;
  insert into public.training_sessions(programme_id,scheduled_date,starts_at,ends_at,capacity)
  values(v_programme,current_date+30,v_start,v_start+interval '4 hours',10)
  returning id into v_session;
  insert into public.training_enrolments(session_id,customer_id,status,payment_deadline_at)
  values(v_session,v_customer,'confirmed',v_deadline)
  returning id into v_training;
  insert into public.payment_obligations(training_enrolment_id,obligation_type,description,required_amount)
  values(v_training,'training','Training balance',250)
  returning id into v_training_obligation;
  insert into public.payment_transactions(method,provider_name,provider_transaction_reference,amount,currency,status,provider_completed_at)
  values('payfast','payfast','CI-OWNER-PF-ALLOC-001',250,'ZAR','succeeded',v_deadline-interval '5 minutes')
  returning id into v_training_payment;
  insert into public.payment_checkout_attempts(payment_obligation_id,payment_transaction_id,provider_name,attempt_reference,amount,currency,status,initiated_at,verification_required_at)
  values(v_training_obligation,v_training_payment,'payfast','CI-OWNER-PF-ATTEMPT-001',250,'ZAR','verification_required',v_deadline-interval '1 hour',clock_timestamp())
  returning id into v_training_attempt;

  insert into public.event_enquiries(customer_id,event_type,event_date,group_size)
  values(v_customer,'CI owner checkout allocation event',current_date+40,1)
  returning id into v_enquiry;
  insert into public.event_quotes(enquiry_id,quote_reference,total_amount,deposit_percentage,status)
  values(v_enquiry,'CI-OWNER-YOCO-QUOTE-001',400,30,'accepted')
  returning id into v_quote;
  insert into public.event_bookings(quote_id,customer_id,event_date,starts_at,ends_at,group_size,payment_deadline_at)
  values(v_quote,v_customer,current_date+40,v_start+interval '10 days',v_start+interval '10 days 4 hours',1,v_deadline)
  returning id into v_event;
  insert into public.payment_obligations(event_booking_id,obligation_type,description,required_amount)
  values(v_event,'event','Event balance',400)
  returning id into v_event_obligation;
  insert into public.payment_transactions(method,provider_name,provider_transaction_reference,amount,currency,status,provider_completed_at)
  values('yoco','yoco','CI-OWNER-YOCO-ALLOC-001',400,'ZAR','succeeded',v_deadline-interval '3 minutes')
  returning id into v_event_payment;
  insert into public.payment_checkout_attempts(payment_obligation_id,payment_transaction_id,provider_name,attempt_reference,amount,currency,status,initiated_at,verification_required_at)
  values(v_event_obligation,v_event_payment,'yoco','CI-OWNER-YOCO-ATTEMPT-001',400,'ZAR','verification_required',v_deadline-interval '1 hour',clock_timestamp())
  returning id into v_event_attempt;

  -- A successful transaction completed after the deadline must never be accepted.
  insert into public.payment_transactions(method,provider_name,provider_transaction_reference,amount,currency,status,provider_completed_at)
  values('payfast','payfast','CI-OWNER-PF-LATE-001',250,'ZAR','succeeded',v_deadline+interval '1 minute')
  returning id into v_late_payment;
  insert into public.payment_checkout_attempts(payment_obligation_id,payment_transaction_id,provider_name,attempt_reference,amount,currency,status,initiated_at,verification_required_at)
  values(v_training_obligation,v_late_payment,'payfast','CI-OWNER-PF-LATE-ATTEMPT',250,'ZAR','verification_required',v_deadline-interval '1 hour',clock_timestamp())
  returning id into v_late_attempt;

  -- Temporarily grant these currently unrouted owner RPCs only inside this
  -- disposable test transaction. The privilege-boundary test separately
  -- confirms production API roles do not retain these direct grants.
  execute 'grant execute on function public.cbbs_owner_allocate_verified_checkout(uuid,numeric) to authenticated';
  execute 'grant execute on function public.cbbs_owner_resolve_late_checkout(uuid) to authenticated';
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',v_non_owner::text,true);
  begin
    perform public.cbbs_owner_allocate_verified_checkout(v_training_attempt,250);
    raise exception 'Non-owner unexpectedly allocated a checkout payment';
  exception when sqlstate '42501' then null;
  end;

  begin
    perform public.cbbs_owner_resolve_late_checkout(v_late_attempt);
    raise exception 'Non-owner unexpectedly resolved a late checkout';
  exception when sqlstate '42501' then null;
  end;

  perform set_config('request.jwt.claim.sub',v_owner::text,true);
  v_allocation := public.cbbs_owner_allocate_verified_checkout(v_training_attempt,250);
  v_allocation := public.cbbs_owner_allocate_verified_checkout(v_event_attempt,400);

  begin
    perform public.cbbs_owner_allocate_verified_checkout(v_late_attempt,250);
    raise exception 'Late provider payment was incorrectly accepted as timely';
  exception when check_violation then null;
  end;
  perform public.cbbs_owner_resolve_late_checkout(v_late_attempt);
  reset role;
  execute 'revoke execute on function public.cbbs_owner_allocate_verified_checkout(uuid,numeric) from authenticated';
  execute 'revoke execute on function public.cbbs_owner_resolve_late_checkout(uuid) from authenticated';
  if has_function_privilege('authenticated','public.cbbs_owner_allocate_verified_checkout(uuid,numeric)','EXECUTE')
     or has_function_privilege('authenticated','public.cbbs_owner_resolve_late_checkout(uuid)','EXECUTE') then
    raise exception 'Checkout workflow tests did not restore restricted direct-execution boundaries';
  end if;

  -- Verify persisted outcomes as the migration/test administrator. Browser
  -- roles intentionally have no direct access to checkout-attempt records.
  if not exists(select 1 from public.payment_allocations where payment_obligation_id=v_training_obligation and allocated_amount=250)
     or not exists(select 1 from public.payment_allocations where payment_obligation_id=v_event_obligation and allocated_amount=400) then
    raise exception 'Training or event checkout allocation was not recorded';
  end if;
  if not exists(select 1 from public.payment_checkout_attempts where id=v_training_attempt and status='succeeded' and resolved_at is not null and verification_required_at is null)
     or not exists(select 1 from public.payment_checkout_attempts where id=v_event_attempt and status='succeeded' and resolved_at is not null and verification_required_at is null) then
    raise exception 'Training or event checkout attempt was not resolved';
  end if;
  if (select status from public.payment_checkout_attempts where id=v_late_attempt) <> 'succeeded'
     or (select resolved_at from public.payment_checkout_attempts where id=v_late_attempt) is null
     or (select verification_required_at from public.payment_checkout_attempts where id=v_late_attempt) is not null then
    raise exception 'Late successful provider attempt was not closed by the owner resolution path';
  end if;
  if exists(select 1 from public.payment_allocations where payment_transaction_id=v_late_payment) then
    raise exception 'Late provider payment must never be allocated to satisfy the original deadline';
  end if;
  if (select count(*) from public.audit_events where action='payment.checkout_late_success_resolved' and entity_id=v_late_attempt) <> 1
     or (select count(*) from public.notification_outbox where idempotency_key='late-checkout-owner-review:' || v_late_attempt::text) <> 1 then
    raise exception 'Late checkout resolution audit or owner alert is missing';
  end if;
  if (select count(*) from public.audit_events
      where action='payment.checkout_verified_and_allocated'
        and entity_type='payment_checkout_attempt'
        and entity_id in (v_training_attempt,v_event_attempt)) <> 2 then
    raise exception 'Owner checkout allocation audit records are missing';
  end if;
end;
$$;
select 'CBBS owner verified checkout allocation tests passed' as result;
