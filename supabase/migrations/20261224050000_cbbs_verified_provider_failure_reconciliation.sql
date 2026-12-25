-- CBBS: reconcile independently verified provider failures and close their checkout attempts.
-- Provider adapters remain responsible for signature authentication and status verification.
begin;

alter table public.payment_provider_events
  add column verified_provider_status text not null default 'succeeded'
    check (verified_provider_status in ('succeeded','failed'));

alter table public.payment_provider_events
  drop constraint payment_provider_event_verified_financial_evidence;

alter table public.payment_provider_events
  add constraint payment_provider_event_verified_financial_evidence
  check (
    verification_status <> 'verified'
    or (
      verified_provider_amount is not null
      and verified_provider_amount > 0
      and verified_provider_currency = 'ZAR'
      and provider_confirmed_at is not null
      and (
        (verified_provider_status = 'succeeded' and verified_provider_completed_at is not null)
        or
        (verified_provider_status = 'failed' and verified_provider_completed_at is null)
      )
    )
  );

comment on column public.payment_provider_events.verified_provider_status is
  'Transaction outcome independently confirmed by the provider adapter after authenticating the notification.';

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
     or v_event.verified_provider_amount is null
     or v_event.verified_provider_currency is null
     or v_event.verified_provider_status not in ('succeeded','failed')
     or (v_event.verified_provider_status = 'succeeded' and v_event.verified_provider_completed_at is null)
     or (v_event.verified_provider_status = 'failed' and v_event.verified_provider_completed_at is not null) then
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

  if (v_event.payment_transaction_id is not null and v_event.payment_transaction_id <> v_payment.id)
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

  if v_event.verified_provider_status = 'succeeded' then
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
          provider_completed_at = v_event.verified_provider_completed_at,
          failure_reason_code = null
      where id = v_payment.id;
    else
      update public.payment_provider_events
      set processing_status = 'rejected',
          processing_attempts = processing_attempts + 1,
          last_error_code = 'payment_not_in_reconcilable_state'
      where id = p_event_id;
      return 'rejected';
    end if;
  else
    if v_payment.status <> 'pending' then
      update public.payment_provider_events
      set processing_status = 'rejected',
          processing_attempts = processing_attempts + 1,
          last_error_code = 'payment_not_in_reconcilable_state'
      where id = p_event_id;
      return 'rejected';
    end if;

    update public.payment_transactions
    set status = 'failed',
        failure_reason_code = 'provider_confirmed_failure'
    where id = v_payment.id;

    update public.payment_checkout_attempts
    set status = 'failed',
        verification_required_at = null,
        resolved_at = v_now
    where payment_transaction_id = v_payment.id
      and status in ('created','checkout_open','awaiting_provider','verification_required');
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

comment on function public.reconcile_verified_payment_provider_event(uuid) is
  'Service-role-only reconciliation of fully verified PayFast/Yoco success or failure events. Success timestamps are preserved; verified failures close linked checkout attempts. Does not allocate funds or cancel bookings.';

commit;
