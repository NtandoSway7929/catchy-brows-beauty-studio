-- CBBS Phase 2b: financial allocation integrity.
-- Enforces immutable allocations and prevents over-allocation under concurrency.
-- This migration is tested in disposable PostgreSQL CI; it is not applied to Supabase.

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
  allocated_to_payment numeric(12,2);
  allocated_to_obligation numeric(12,2);
begin
  -- Lock in a consistent order. Competing allocations against the same
  -- payment or obligation serialize before their aggregate checks.
  select pt.amount, pt.currency, pt.status, pt.method
    into payment_amount, payment_currency, payment_status, payment_method
  from public.payment_transactions pt
  where pt.id = new.payment_transaction_id
  for update;

  if not found then
    raise exception using errcode = '23503', message = 'Payment transaction does not exist';
  end if;

  select po.required_amount, po.currency, po.obligation_type
    into obligation_amount, obligation_currency, obligation_type
  from public.payment_obligations po
  where po.id = new.payment_obligation_id
  for update;

  if not found then
    raise exception using errcode = '23503', message = 'Payment obligation does not exist';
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

create or replace function app_private.prevent_payment_allocation_mutation()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
begin
  raise exception using errcode = '23514',
    message = 'Payment allocations are immutable; use a separately reviewed reversal workflow';
end;
$$;
revoke all on function app_private.prevent_payment_allocation_mutation() from public, anon, authenticated;

create trigger trg_payment_allocations_validate
  before insert on public.payment_allocations
  for each row execute function app_private.enforce_payment_allocation_limits();

create trigger trg_payment_allocations_immutable
  before update or delete on public.payment_allocations
  for each row execute function app_private.prevent_payment_allocation_mutation();

create or replace function app_private.protect_allocated_payment_transaction()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
declare
  allocated_total numeric(12,2);
begin
  select coalesce(sum(pa.allocated_amount), 0)
    into allocated_total
  from public.payment_allocations pa
  where pa.payment_transaction_id = old.id;

  if allocated_total > 0 then
    if new.amount < allocated_total then
      raise exception using errcode = '23514',
        message = 'Payment amount cannot be reduced below its allocated total';
    end if;

    if new.currency <> old.currency then
      raise exception using errcode = '23514',
        message = 'Payment currency cannot change after allocation';
    end if;

    if new.status <> 'succeeded' then
      raise exception using errcode = '23514',
        message = 'Allocated payments cannot be failed or refunded without a reversal workflow';
    end if;
  end if;

  return new;
end;
$$;
revoke all on function app_private.protect_allocated_payment_transaction() from public, anon, authenticated;

create trigger trg_payment_transactions_protect_allocations
  before update of amount, currency, status on public.payment_transactions
  for each row execute function app_private.protect_allocated_payment_transaction();

create or replace function app_private.protect_allocated_payment_obligation()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
declare
  allocated_total numeric(12,2);
begin
  select coalesce(sum(pa.allocated_amount), 0)
    into allocated_total
  from public.payment_allocations pa
  where pa.payment_obligation_id = old.id;

  if allocated_total > 0 then
    if new.required_amount < allocated_total then
      raise exception using errcode = '23514',
        message = 'Obligation amount cannot be reduced below its allocated total';
    end if;

    if new.currency <> old.currency then
      raise exception using errcode = '23514',
        message = 'Obligation currency cannot change after allocation';
    end if;
  end if;

  return new;
end;
$$;
revoke all on function app_private.protect_allocated_payment_obligation() from public, anon, authenticated;

create trigger trg_payment_obligations_protect_allocations
  before update of required_amount, currency on public.payment_obligations
  for each row execute function app_private.protect_allocated_payment_obligation();

commit;
