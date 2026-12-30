-- CBBS Phase 2g: freeze payment evidence and obligation identity after allocation.
-- This is a forward-only hardening migration. It does not alter hosted databases.

begin;

create or replace function app_private.protect_allocated_payment_transaction()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
begin
  if exists (
    select 1
    from public.payment_allocations pa
    where pa.payment_transaction_id = old.id
  ) then
    if row(
      new.method,
      new.provider_name,
      new.provider_transaction_reference,
      new.amount,
      new.currency,
      new.status,
      new.provider_completed_at,
      new.received_at,
      new.verified_at,
      new.verified_by,
      new.failure_reason_code,
      new.metadata,
      new.created_at
    ) is distinct from row(
      old.method,
      old.provider_name,
      old.provider_transaction_reference,
      old.amount,
      old.currency,
      old.status,
      old.provider_completed_at,
      old.received_at,
      old.verified_at,
      old.verified_by,
      old.failure_reason_code,
      old.metadata,
      old.created_at
    ) then
      raise exception using errcode = '23514',
        message = 'Allocated payment evidence is immutable; use a separately reviewed reversal and correction workflow';
    end if;
  end if;

  return new;
end;
$$;
revoke all on function app_private.protect_allocated_payment_transaction() from public, anon, authenticated;

drop trigger if exists trg_payment_transactions_protect_allocations on public.payment_transactions;
create trigger trg_payment_transactions_protect_allocations
  before update on public.payment_transactions
  for each row execute function app_private.protect_allocated_payment_transaction();

create or replace function app_private.protect_allocated_payment_obligation()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
begin
  if exists (
    select 1
    from public.payment_allocations pa
    where pa.payment_obligation_id = old.id
  ) then
    if row(
      new.appointment_id,
      new.training_enrolment_id,
      new.event_booking_id,
      new.obligation_type,
      new.description,
      new.required_amount,
      new.currency,
      new.due_at,
      new.created_at,
      new.created_by
    ) is distinct from row(
      old.appointment_id,
      old.training_enrolment_id,
      old.event_booking_id,
      old.obligation_type,
      old.description,
      old.required_amount,
      old.currency,
      old.due_at,
      old.created_at,
      old.created_by
    ) then
      raise exception using errcode = '23514',
        message = 'Allocated payment obligation identity and terms are immutable; use a separately reviewed reversal and correction workflow';
    end if;
  end if;

  return new;
end;
$$;
revoke all on function app_private.protect_allocated_payment_obligation() from public, anon, authenticated;

drop trigger if exists trg_payment_obligations_protect_allocations on public.payment_obligations;
create trigger trg_payment_obligations_protect_allocations
  before update on public.payment_obligations
  for each row execute function app_private.protect_allocated_payment_obligation();

commit;
