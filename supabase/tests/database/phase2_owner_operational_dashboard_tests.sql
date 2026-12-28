-- Owner operational dashboard: aggregate-only output and owner authorization.
begin;

do $cbbs_owner_operational_dashboard_tests$
declare
  v_owner_id uuid := '52000000-0000-4000-8000-000000000001';
  v_non_owner_id uuid := '52000000-0000-4000-8000-000000000002';
  v_appointment_customer_id uuid := '52000000-0000-4000-8000-000000000010';
  v_reschedule_customer_id uuid := '52000000-0000-4000-8000-000000000011';
  v_old_customer_id uuid := '52000000-0000-4000-8000-000000000012';
  v_recent_customer_count_before bigint;
  v_appointment_id uuid;
  v_confirmed_appointment_id uuid;
  v_summary record;
begin
  insert into auth.users(id, email, email_confirmed_at) values
    (v_owner_id, 'dashboard-owner@example.invalid', clock_timestamp()),
    (v_non_owner_id, 'dashboard-non-owner@example.invalid', clock_timestamp());
  insert into public.user_roles(user_id, role) values (v_owner_id, 'owner');

  select count(*) into v_recent_customer_count_before
  from public.customers
  where created_at >= now() - interval '7 days'
    and created_at <= now();

  insert into public.customers(id, full_name, email, created_at)
  values (
    v_old_customer_id, 'Older Dashboard Customer',
    'older-dashboard@example.invalid', now() - interval '8 days'
  );

  insert into public.customers(id, full_name, email) values
    (v_appointment_customer_id, 'Appointment Dashboard Customer', 'appointment-dashboard@example.invalid'),
    (v_reschedule_customer_id, 'Reschedule Dashboard Customer', 'reschedule-dashboard@example.invalid');

  insert into public.appointments(customer_id, status, requested_start_at, requested_end_at)
  values (
    v_appointment_customer_id, 'requested',
    now() + interval '4 days', now() + interval '4 days 1 hour'
  ) returning id into v_appointment_id;

  insert into public.appointments(customer_id, status, requested_start_at, requested_end_at)
  values (
    v_reschedule_customer_id, 'confirmed',
    now() + interval '8 days', now() + interval '8 days 1 hour'
  ) returning id into v_confirmed_appointment_id;

  insert into public.appointment_reschedule_requests(
    appointment_id, customer_id, proposed_start_at, proposed_end_at, customer_message
  ) values (
    v_confirmed_appointment_id, v_reschedule_customer_id,
    now() + interval '9 days', now() + interval '9 days 1 hour',
    'Dashboard aggregate test request'
  );

  insert into public.notification_outbox(
    idempotency_key, event_type, recipient_name, channel, payload, purpose
  ) values
    (
      'dashboard-test-appointment-alert', 'appointment.requested',
      'CBBS owner', 'internal', '{}'::jsonb, 'transactional'
    ),
    (
      'dashboard-test-payment-alert', 'payment.checkout_late_success_requires_owner_review',
      'CBBS owner', 'internal', '{}'::jsonb, 'transactional'
    ),
    (
      'dashboard-test-read-payment-alert', 'training.payment_deadline_verification_required',
      'CBBS owner', 'internal', '{}'::jsonb, 'transactional'
    ),
    (
      'dashboard-test-customer-email', 'payment.receipt',
      'Dashboard customer', 'email', '{}'::jsonb, 'transactional'
    );

  update public.notification_outbox
  set owner_read_at = clock_timestamp()
  where idempotency_key = 'dashboard-test-read-payment-alert';

  perform set_config('request.jwt.claim.sub', v_owner_id::text, true);
  set local role authenticated;

  select * into v_summary
  from public.cbbs_owner_operational_dashboard_summary();

  if v_summary.pending_appointment_requests <> 1 then
    raise exception 'Expected one pending appointment request, got %',
      v_summary.pending_appointment_requests;
  end if;
  if v_summary.pending_reschedule_requests <> 1 then
    raise exception 'Expected one pending reschedule request, got %',
      v_summary.pending_reschedule_requests;
  end if;
  if v_summary.customer_records_added_last_7_days <> v_recent_customer_count_before + 2 then
    raise exception 'Expected two new recent customer records above the baseline of %, got %',
      v_recent_customer_count_before, v_summary.customer_records_added_last_7_days;
  end if;
  if v_summary.unread_payment_alerts <> 1 then
    raise exception 'Expected one unread internal payment alert, got %',
      v_summary.unread_payment_alerts;
  end if;
  if v_summary.unread_owner_alerts <> 2 then
    raise exception 'Expected two unread internal owner alerts, got %',
      v_summary.unread_owner_alerts;
  end if;

  if pg_get_function_result(
       'public.cbbs_owner_operational_dashboard_summary()'::regprocedure
     ) like any (array['%email%', '%phone%', '%payload%', '%customer_name%', '%payment_transaction%']) then
    raise exception 'Dashboard summary result schema exposes customer or payment details';
  end if;

  reset role;
  perform set_config('request.jwt.claim.sub', v_non_owner_id::text, true);
  set local role authenticated;
  begin
    perform * from public.cbbs_owner_operational_dashboard_summary();
    raise exception 'Non-owner unexpectedly accessed the operational dashboard summary';
  exception when insufficient_privilege then null;
  end;

  reset role;
end;
$cbbs_owner_operational_dashboard_tests$;

rollback;
