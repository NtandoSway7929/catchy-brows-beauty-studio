-- CBBS Phase 2h: serialize training/event payment allocation with deadline cancellation.
-- Both paths lock the same parent booking row before inspecting or changing the ledger.
-- Forward-only; disposable CI only until explicit production approval.

begin;

create or replace function app_private.enforce_payment_allocation_limits()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
declare
  payment_amount numeric(12,2);
  payment_currency char(3);
  payment_status public.cbbs_payment_status;
  payment_method public.cbbs_payment_method;
  obligation_amount numeric(12,2);
  obligation_currency char(3);
  obligation_type text;
  obligation_training_id uuid;
  obligation_event_id uuid;
  parent_status text;
  allocated_to_payment numeric(12,2);
  allocated_to_obligation numeric(12,2);
begin
  -- Preserve the existing payment -> obligation lock order.
  select pt.amount, pt.currency, pt.status, pt.method
    into payment_amount, payment_currency, payment_status, payment_method
  from public.payment_transactions pt
  where pt.id = new.payment_transaction_id
  for update;

  if not found then
    raise exception using errcode = '23503', message = 'Payment transaction does not exist';
  end if;

  select po.required_amount, po.currency, po.obligation_type,
         po.training_enrolment_id, po.event_booking_id
    into obligation_amount, obligation_currency, obligation_type,
         obligation_training_id, obligation_event_id
  from public.payment_obligations po
  where po.id = new.payment_obligation_id
  for update;

  if not found then
    raise exception using errcode = '23503', message = 'Payment obligation does not exist';
  end if;

  -- The deadline worker locks the same parent row before checking allocated
  -- payments. Lock it here before inserting so either allocation or expiry
  -- wins serialization, never an uncoordinated read/write race.
  if obligation_training_id is not null then
    select te.status::text into parent_status
    from public.training_enrolments te
    where te.id = obligation_training_id
    for update;

    if not found then
      raise exception using errcode = '23503', message = 'Training enrolment does not exist';
    end if;
    if parent_status <> 'confirmed' then
      raise exception using errcode = '23514', message = 'Payment cannot be allocated to a training enrolment that is not confirmed';
    end if;
  elsif obligation_event_id is not null then
    select eb.status::text into parent_status
    from public.event_bookings eb
    where eb.id = obligation_event_id
    for update;

    if not found then
      raise exception using errcode = '23503', message = 'Event booking does not exist';
    end if;
    if parent_status <> 'confirmed' then
      raise exception using errcode = '23514', message = 'Payment cannot be allocated to an event booking that is not confirmed';
    end if;
  end if;

  if payment_status <> 'succeeded' then
    raise exception using errcode = '23514', message = 'Only successful payments may be allocated';
  end if;

  if payment_currency <> obligation_currency then
    raise exception using errcode = '23514', message = 'Payment and obligation currencies must match';
  end if;

  if obligation_type in ('training','event') and payment_method = 'cash' then
    raise exception using errcode = '23514',
      message = 'Cash payments are not accepted for training or event bookings';
  end if;

  select coalesce(sum(pa.allocated_amount), 0)
    into allocated_to_payment
  from public.payment_allocations pa
  where pa.payment_transaction_id = new.payment_transaction_id
    and pa.id <> new.id;

  select coalesce(sum(pa.allocated_amount), 0)
    into allocated_to_obligation
  from public.payment_allocations pa
  where pa.payment_obligation_id = new.payment_obligation_id
    and pa.id <> new.id;

  if allocated_to_payment + new.allocated_amount > payment_amount then
    raise exception using errcode = '23514', message = 'Allocation exceeds the remaining payment amount';
  end if;

  if allocated_to_obligation + new.allocated_amount > obligation_amount then
    raise exception using errcode = '23514', message = 'Allocation exceeds the remaining obligation balance';
  end if;

  return new;
end;
$$;

revoke all on function app_private.enforce_payment_allocation_limits() from public, anon, authenticated;

commit;
