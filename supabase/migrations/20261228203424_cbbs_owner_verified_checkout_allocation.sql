-- CBBS: audited owner allocation for independently verified hosted checkout payments.
-- This is not a provider verifier: it only allocates transactions already marked
-- succeeded by the trusted provider reconciliation path.
begin;

create or replace function public.cbbs_owner_allocate_verified_checkout(
  p_checkout_attempt_id uuid,
  p_allocated_amount numeric
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_attempt public.payment_checkout_attempts%rowtype;
  v_obligation public.payment_obligations%rowtype;
  v_payment public.payment_transactions%rowtype;
  v_deadline timestamptz;
  v_allocation_id uuid;
  v_parent_kind text;
  v_parent_id uuid;
  v_remaining numeric(12,2);
begin
  if not app_private.is_owner() then
    raise exception using errcode='42501', message='Owner access required';
  end if;
  if p_checkout_attempt_id is null or p_allocated_amount is null or p_allocated_amount <= 0
     or round(p_allocated_amount,2) <> p_allocated_amount then
    raise exception using errcode='22023', message='A valid checkout attempt and positive two-decimal allocation amount are required';
  end if;

  -- Read the immutable obligation link, then lock the parent first. This matches
  -- the deadline worker's parent-row lock order and prevents cancellation racing
  -- with an owner allocation.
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
    raise exception using errcode='23514', message='Booking is no longer confirmed; do not allocate through this workflow';
  end if;

  select * into v_attempt
  from public.payment_checkout_attempts
  where id=p_checkout_attempt_id
  for update;

  if v_attempt.status not in ('verification_required','awaiting_provider','checkout_open') then
    raise exception using errcode='23514', message='Checkout attempt is not awaiting owner verification';
  end if;
  if v_attempt.payment_transaction_id is null then
    raise exception using errcode='23514', message='Checkout attempt has no linked payment transaction';
  end if;

  select * into v_payment
  from public.payment_transactions
  where id=v_attempt.payment_transaction_id
  for update;
  if not found or v_payment.status <> 'succeeded' then
    raise exception using errcode='23514', message='Only independently verified successful provider transactions can be allocated';
  end if;
  if v_payment.provider_name is distinct from v_attempt.provider_name
     or v_payment.method::text is distinct from v_attempt.provider_name
     or v_payment.amount <> v_attempt.amount
     or v_payment.currency <> v_attempt.currency then
    raise exception using errcode='23514', message='Provider, method, amount or currency does not match the checkout attempt';
  end if;
  if v_payment.provider_completed_at is null
     or v_deadline is null
     or v_payment.provider_completed_at > v_deadline
     or v_attempt.initiated_at > v_deadline then
    raise exception using errcode='23514', message='The provider has not established payment completion by the original deadline';
  end if;
  if p_allocated_amount > v_payment.amount then
    raise exception using errcode='23514', message='Allocation exceeds the checkout payment amount';
  end if;

  select greatest(v_obligation.required_amount - coalesce(sum(pa.allocated_amount),0),0)
    into v_remaining
  from public.payment_allocations pa
  where pa.payment_obligation_id=v_obligation.id;

  if p_allocated_amount > v_remaining then
    raise exception using errcode='23514', message='Allocation exceeds the outstanding obligation balance';
  end if;

  insert into public.payment_allocations(payment_transaction_id,payment_obligation_id,allocated_amount,created_by)
  values(v_payment.id,v_obligation.id,p_allocated_amount,auth.uid())
  returning id into v_allocation_id;

  update public.payment_checkout_attempts
  set status='succeeded',
      verification_required_at=null,
      resolved_at=clock_timestamp()
  where id=v_attempt.id;

  insert into public.audit_events(actor_user_id,action,entity_type,entity_id,details)
  values(
    auth.uid(),
    'payment.checkout_verified_and_allocated',
    'payment_checkout_attempt',
    v_attempt.id,
    jsonb_build_object(
      'provider_name',v_attempt.provider_name,
      'provider_transaction_reference',v_payment.provider_transaction_reference,
      'payment_transaction_id',v_payment.id,
      'payment_obligation_id',v_obligation.id,
      'allocation_id',v_allocation_id,
      'allocated_amount',p_allocated_amount,
      'currency',v_payment.currency,
      'provider_completed_at',v_payment.provider_completed_at,
      'payment_deadline_at',v_deadline,
      'booking_type',v_parent_kind,
      'booking_id',v_parent_id
    )
  );
  return v_allocation_id;
end;
$$;

revoke all on function public.cbbs_owner_allocate_verified_checkout(uuid,numeric) from public,anon;
grant execute on function public.cbbs_owner_allocate_verified_checkout(uuid,numeric) to authenticated;

comment on function public.cbbs_owner_allocate_verified_checkout(uuid,numeric) is
  'Owner-only audited allocation of an already provider-verified successful checkout. Does not verify provider signatures, change provider status, extend deadlines, or permit late payment to satisfy the deadline.';

commit;
