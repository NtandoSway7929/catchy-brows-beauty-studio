-- CBBS: owner resolution for provider-confirmed payments completed after deadline.
-- Late receipts are recorded but never allocated to satisfy the original deadline.
begin;

create or replace function public.cbbs_owner_resolve_late_checkout(
  p_checkout_attempt_id uuid
)
returns void
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_attempt public.payment_checkout_attempts%rowtype;
  v_obligation public.payment_obligations%rowtype;
  v_payment public.payment_transactions%rowtype;
  v_deadline timestamptz;
  v_parent_kind text;
  v_parent_id uuid;
begin
  if not app_private.is_owner() then
    raise exception using errcode='42501', message='Owner access required';
  end if;
  if p_checkout_attempt_id is null then
    raise exception using errcode='22023', message='Checkout attempt is required';
  end if;

  select * into v_attempt
  from public.payment_checkout_attempts
  where id=p_checkout_attempt_id;
  if not found then
    raise exception using errcode='P0002', message='Checkout attempt not found';
  end if;

  select * into v_obligation
  from public.payment_obligations
  where id=v_attempt.payment_obligation_id;
  if not found then
    raise exception using errcode='23503', message='Checkout obligation not found';
  end if;

  if v_obligation.training_enrolment_id is not null then
    v_parent_kind := 'training';
    v_parent_id := v_obligation.training_enrolment_id;
    select te.payment_deadline_at into v_deadline
    from public.training_enrolments te
    where te.id=v_parent_id and te.status='confirmed'
    for update;
  else
    v_parent_kind := 'event';
    v_parent_id := v_obligation.event_booking_id;
    select eb.payment_deadline_at into v_deadline
    from public.event_bookings eb
    where eb.id=v_parent_id and eb.status='confirmed'
    for update;
  end if;
  if not found then
    raise exception using errcode='23514', message='Booking is no longer confirmed; resolve its cancellation or refund separately';
  end if;

  select * into v_attempt
  from public.payment_checkout_attempts
  where id=p_checkout_attempt_id
  for update;

  if v_attempt.status <> 'verification_required' then
    raise exception using errcode='23514', message='Only an unresolved checkout can be resolved as late';
  end if;
  if v_attempt.initiated_at > v_deadline then
    raise exception using errcode='23514', message='Checkout was initiated after the original payment deadline';
  end if;

  if v_attempt.payment_transaction_id is null then
    raise exception using errcode='23514', message='A linked provider transaction is required';
  end if;
  select * into v_payment
  from public.payment_transactions
  where id=v_attempt.payment_transaction_id
  for update;
  if not found or v_payment.status <> 'succeeded' then
    raise exception using errcode='23514', message='Provider transaction must already be independently verified as successful';
  end if;
  if v_payment.provider_name is distinct from v_attempt.provider_name
     or v_payment.method::text is distinct from v_attempt.provider_name
     or v_payment.amount <> v_attempt.amount
     or v_payment.currency <> v_attempt.currency then
    raise exception using errcode='23514', message='Provider, method, amount or currency does not match the checkout attempt';
  end if;
  if v_payment.provider_completed_at is null or v_payment.provider_completed_at <= v_deadline then
    raise exception using errcode='23514', message='This resolution path is only for provider-confirmed completion after the original deadline';
  end if;

  update public.payment_checkout_attempts
  set status='succeeded',
      verification_required_at=null,
      resolved_at=clock_timestamp()
  where id=v_attempt.id;

  insert into public.audit_events(actor_user_id,action,entity_type,entity_id,details)
  values(
    auth.uid(),
    'payment.checkout_late_success_resolved',
    'payment_checkout_attempt',
    v_attempt.id,
    jsonb_build_object(
      'provider_name',v_attempt.provider_name,
      'provider_transaction_reference',v_payment.provider_transaction_reference,
      'payment_transaction_id',v_payment.id,
      'payment_obligation_id',v_obligation.id,
      'provider_completed_at',v_payment.provider_completed_at,
      'payment_deadline_at',v_deadline,
      'booking_type',v_parent_kind,
      'booking_id',v_parent_id,
      'allocated',false,
      'deadline_extended',false,
      'action_required','Review the late receipt and handle any refund or separate owner-approved arrangement. It does not satisfy the original deadline.'
    )
  );

  insert into public.notification_outbox
    (idempotency_key,event_type,recipient_name,channel,payload)
  values(
    'late-checkout-owner-review:' || v_attempt.id::text,
    'payment.checkout_late_success_requires_owner_review',
    'CBBS owner',
    'internal',
    jsonb_build_object(
      'checkout_attempt_id',v_attempt.id,
      'payment_transaction_id',v_payment.id,
      'provider_completed_at',v_payment.provider_completed_at,
      'payment_deadline_at',v_deadline,
      'booking_type',v_parent_kind,
      'booking_id',v_parent_id,
      'allocated',false,
      'action_required','Review late receipt. The original deadline remains enforceable; do not treat this payment as timely.'
    )
  )
  on conflict (idempotency_key) do nothing;
end;
$$;

revoke all on function public.cbbs_owner_resolve_late_checkout(uuid) from public,anon;
grant execute on function public.cbbs_owner_resolve_late_checkout(uuid) to authenticated;

comment on function public.cbbs_owner_resolve_late_checkout(uuid) is
  'Owner-only audited resolution of a provider-verified successful checkout completed after the original deadline. Closes the verification hold without allocating the payment or extending the deadline.';

commit;
