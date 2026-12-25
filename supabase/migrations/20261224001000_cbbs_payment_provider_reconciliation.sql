-- CBBS: reconcile authenticated provider events into the payment ledger.
-- Provider adapters must authenticate signatures and independently verify provider
-- transaction status, amount, currency and completion time before marking an event verified.

begin;

alter table public.payment_provider_events
  add column verified_provider_amount numeric(12,2),
  add column verified_provider_currency char(3);

alter table public.payment_provider_events
  add constraint payment_provider_event_verified_amount_valid
    check (verified_provider_amount is null or verified_provider_amount > 0),
  add constraint payment_provider_event_verified_currency_valid
    check (verified_provider_currency is null or verified_provider_currency = 'ZAR'),
  add constraint payment_provider_event_verified_financial_evidence
    check (
      verification_status <> 'verified'
      or (
        verified_provider_amount is not null
        and verified_provider_currency is not null
        and verified_provider_completed_at is not null
        and provider_confirmed_at is not null
      )
    );

comment on column public.payment_provider_events.verified_provider_amount is
  'Amount independently confirmed against the provider transaction after signature authentication.';
comment on column public.payment_provider_events.verified_provider_currency is
  'Currency independently confirmed against the provider transaction; CBBS currently accepts ZAR only.';

create or replace function public.reconcile_verified_payment_provider_event(p_event_id uuid)
returns text
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_event public.payment_provider_events%rowtype;
  v_payment public.payment_transactions%rowtype;
  v_now timestamptz := clock_timestamp();
begin
  select * into v_event
  from public.payment_provider_events
  where id = p_event_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'Provider event not found';
  end if;

  if v_event.processing_status = 'processed' then
    return 'processed';
  end if;

  if v_event.processing_status in ('rejected', 'ignored') then
    return v_event.processing_status;
  end if;

  if v_event.verification_status <> 'verified'
     or v_event.signature_verified_at is null
     or v_event.provider_confirmed_at is null
     or v_event.verified_provider_completed_at is null
     or v_event.verified_provider_amount is null
     or v_event.verified_provider_currency is null then
    update public.payment_provider_events
    set processing_status = 'rejected',
        processing_attempts = processing_attempts + 1,
        last_error_code = 'provider_evidence_incomplete'
    where id = p_event_id;
    return 'rejected';
  end if;

  select * into v_payment
  from public.payment_transactions
  where provider_name = v_event.provider_name
    and provider_transaction_reference = v_event.provider_transaction_reference
  for update;

  if not found then
    update public.payment_provider_events
    set processing_status = 'retry',
        processing_attempts = processing_attempts + 1,
        next_attempt_at = v_now + interval '5 minutes',
        last_error_code = 'payment_transaction_not_found'
    where id = p_event_id;
    return 'retry';
  end if;

  if (v_event.payment_transaction_id is not null
      and v_event.payment_transaction_id <> v_payment.id)
     or v_payment.method::text <> v_event.provider_name
     or v_payment.amount <> v_event.verified_provider_amount
     or v_payment.currency <> v_event.verified_provider_currency then
    update public.payment_provider_events
    set processing_status = 'rejected',
        processing_attempts = processing_attempts + 1,
        last_error_code = 'payment_identity_or_amount_mismatch'
    where id = p_event_id;
    return 'rejected';
  end if;

  if v_payment.status = 'succeeded' then
    if v_payment.provider_completed_at is distinct from v_event.verified_provider_completed_at then
      update public.payment_provider_events
      set processing_status = 'rejected',
          processing_attempts = processing_attempts + 1,
          last_error_code = 'conflicting_completion_timestamp'
      where id = p_event_id;
      return 'rejected';
    end if;
  elsif v_payment.status = 'pending' then
    update public.payment_transactions
    set status = 'succeeded',
        provider_completed_at = v_event.verified_provider_completed_at
    where id = v_payment.id;
  else
    update public.payment_provider_events
    set processing_status = 'rejected',
        processing_attempts = processing_attempts + 1,
        last_error_code = 'payment_not_in_reconcilable_state'
    where id = p_event_id;
    return 'rejected';
  end if;

  update public.payment_provider_events
  set payment_transaction_id = v_payment.id,
      processing_status = 'processed',
      processing_attempts = processing_attempts + 1,
      processed_at = v_now,
      next_attempt_at = v_now,
      last_error_code = null
  where id = p_event_id;

  return 'processed';
end;
$$;

revoke all on function public.reconcile_verified_payment_provider_event(uuid)
  from public, anon, authenticated;
grant execute on function public.reconcile_verified_payment_provider_event(uuid)
  to service_role;

comment on function public.reconcile_verified_payment_provider_event(uuid) is
  'Service-role-only reconciliation of a fully verified PayFast/Yoco event to its unique pending payment transaction. Does not allocate funds to obligations.';

commit;
