-- CBBS: hold bookings with unresolved, deadline-eligible hosted checkout attempts.
begin;

-- CBBS: prevent false deadline cancellations while a timely checkout is unresolved.
-- Returns true when the booking must remain confirmed for provider/owner verification.
create or replace function app_private.cbbs_hold_unresolved_checkout_attempts(
  p_training_enrolment_id uuid,
  p_event_booking_id uuid,
  p_payment_deadline_at timestamptz
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_has_unresolved boolean;
  v_parent_kind text;
  v_parent_id uuid;
begin
  if num_nonnulls(p_training_enrolment_id, p_event_booking_id) <> 1 then
    raise exception using errcode = '22023', message = 'Exactly one booking parent is required';
  end if;
  if p_payment_deadline_at is null then
    return false;
  end if;

  v_parent_kind := case when p_training_enrolment_id is not null then 'training' else 'event' end;
  v_parent_id := coalesce(p_training_enrolment_id, p_event_booking_id);

  -- Mark open attempts that were initiated no later than the deadline for
  -- explicit verification. A provider response arriving late may still prove
  -- an on-time completion; browser redirects are not payment evidence.
  update public.payment_checkout_attempts pca
  set status = 'verification_required',
      verification_required_at = coalesce(pca.verification_required_at, clock_timestamp())
  where pca.payment_obligation_id in (
    select po.id from public.payment_obligations po
    where (p_training_enrolment_id is not null and po.training_enrolment_id = p_training_enrolment_id)
       or (p_event_booking_id is not null and po.event_booking_id = p_event_booking_id)
  )
    and pca.initiated_at <= p_payment_deadline_at
    and pca.status in ('created','checkout_open','awaiting_provider');

  select exists (
    select 1
    from public.payment_checkout_attempts pca
    join public.payment_obligations po on po.id = pca.payment_obligation_id
    where (
      (p_training_enrolment_id is not null and po.training_enrolment_id = p_training_enrolment_id)
      or (p_event_booking_id is not null and po.event_booking_id = p_event_booking_id)
    )
      and pca.initiated_at <= p_payment_deadline_at
      and (
        pca.status = 'verification_required'
        or (
          pca.status = 'succeeded'
          and pca.payment_transaction_id is not null
          and exists (
            select 1 from public.payment_transactions pt
            where pt.id = pca.payment_transaction_id
              and pt.status = 'succeeded'
              and pt.provider_completed_at is not null
              and pt.provider_completed_at <= p_payment_deadline_at
          )
          and not exists (
            select 1 from public.payment_allocations pa
            where pa.payment_transaction_id = pca.payment_transaction_id
              and pa.payment_obligation_id = pca.payment_obligation_id
          )
        )
      )
  ) into v_has_unresolved;

  if v_has_unresolved then
    insert into public.notification_outbox
      (idempotency_key, event_type, recipient_name, channel, payload)
    values (
      'deadline-verification-hold:' || v_parent_kind || ':' || v_parent_id::text,
      case when v_parent_kind = 'training'
        then 'training.payment_deadline_verification_required'
        else 'event.payment_deadline_verification_required' end,
      'CBBS owner',
      'internal',
      jsonb_build_object(
        case when v_parent_kind = 'training' then 'training_enrolment_id' else 'event_booking_id' end,
        v_parent_id,
        'payment_deadline_at', p_payment_deadline_at,
        'action_required', 'Verify the provider transaction. Keep the booking and calendar allocation reserved until the attempt is resolved.',
        'customer_notification_sent', false
      )
    )
    on conflict (idempotency_key) do nothing;
  end if;

  return v_has_unresolved;
end;
$$;

revoke all on function app_private.cbbs_hold_unresolved_checkout_attempts(uuid, uuid, timestamptz)
  from public, anon, authenticated;

-- CBBS Phase 2c: seven-day payment deadline cancellation worker.
-- The worker is service-role/cron only. It queues notifications but does not send them.
-- No schedule is installed by this migration.

begin;

create or replace function app_private.cbbs_final_payment_deadline(p_scheduled_date date)
returns timestamptz
language sql
stable
set search_path = pg_catalog
as $$
  select (((p_scheduled_date - 7 + 1)::timestamp) at time zone 'Africa/Johannesburg')
    - interval '1 second';
$$;
revoke all on function app_private.cbbs_final_payment_deadline(date) from public, anon, authenticated;

create or replace function public.process_expired_payment_deadlines(p_batch_size integer default 100)
returns integer
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_cancelled integer := 0;
  v_item record;
  v_customer public.customers%rowtype;
  v_obligation_count integer;
  v_total_due numeric(12,2);
  v_paid_by_deadline numeric(12,2);
begin
  if p_batch_size < 1 or p_batch_size > 500 then
    raise exception using errcode = '22023', message = 'Batch size must be between 1 and 500';
  end if;

  -- Training: lock each confirmed enrolment so concurrent workers cannot
  -- cancel it twice or race with a payment allocation/owner status change.
  for v_item in
    select te.id, te.customer_id, te.payment_deadline_at, te.session_id
    from public.training_enrolments te
    where te.status = 'confirmed'
      and te.payment_deadline_at is not null
      and te.payment_deadline_at <= v_now
    order by te.payment_deadline_at, te.id
    limit p_batch_size
    for update of te skip locked
  loop
    select count(*), coalesce(sum(po.required_amount), 0)
      into v_obligation_count, v_total_due
    from public.payment_obligations po
    where po.training_enrolment_id = v_item.id;

    if v_obligation_count = 0 then
      insert into public.notification_outbox
        (idempotency_key, event_type, recipient_name, channel, payload)
      values (
        'deadline-missing-obligation:training:' || v_item.id::text,
        'training.payment_obligation_missing',
        'CBBS owner',
        'internal',
        jsonb_build_object(
          'training_enrolment_id', v_item.id,
          'customer_id', v_item.customer_id,
          'payment_deadline_at', v_item.payment_deadline_at,
          'action_required', 'Review the confirmed enrolment; no payment obligation exists.'
        )
      )
      on conflict (idempotency_key) do nothing;
      continue;
    end if;

    select coalesce(sum(pa.allocated_amount), 0)
      into v_paid_by_deadline
    from public.payment_allocations pa
    join public.payment_obligations po on po.id = pa.payment_obligation_id
    join public.payment_transactions pt on pt.id = pa.payment_transaction_id
    where po.training_enrolment_id = v_item.id
      and pt.status = 'succeeded'
      and (
        (pt.method = 'eft' and pt.verified_at is not null
          and pt.verified_at <= v_item.payment_deadline_at)
        or (pt.method in ('payfast','yoco') and pt.provider_completed_at is not null
          and pt.provider_completed_at <= v_item.payment_deadline_at)
        or (pt.method = 'other_manual' and pt.verified_at is not null
          and pt.verified_at <= v_item.payment_deadline_at)
      );

    if v_paid_by_deadline >= v_total_due then
      continue;
    end if;

    -- A checkout started by the deadline but not yet conclusively resolved
    -- must be held for verification, not treated as unpaid.
    if app_private.cbbs_hold_unresolved_checkout_attempts(
      v_item.id, null, v_item.payment_deadline_at
    ) then
      continue;
    end if;

    update public.training_enrolments
    set status = 'cancelled',
        cancelled_at = v_now,
        cancellation_reason = 'payment_deadline_expired'
    where id = v_item.id
      and status = 'confirmed';

    if not found then
      continue;
    end if;

    update public.calendar_allocations
    set status = 'released',
        released_at = v_now,
        release_reason = 'payment_deadline_expired'
    where training_enrolment_id = v_item.id
      and status = 'reserved';

    select * into v_customer
    from public.customers
    where id = v_item.customer_id;

    if v_customer.email_transactional_enabled and nullif(btrim(coalesce(v_customer.email,'')), '') is not null then
      insert into public.notification_outbox
        (idempotency_key, event_type, recipient_name, recipient_email, channel, payload)
      values (
        'deadline-cancel:training:' || v_item.id::text || ':customer-email',
        'training.payment_deadline_cancelled',
        v_customer.full_name,
        v_customer.email,
        'email',
        jsonb_build_object(
          'training_enrolment_id', v_item.id,
          'payment_deadline_at', v_item.payment_deadline_at,
          'cancelled_at', v_now,
          'reason', 'The required balance was not verified as paid by the final payment deadline.'
        )
      )
      on conflict (idempotency_key) do nothing;
    end if;

    if v_customer.whatsapp_transactional_consent_at is not null
       and nullif(btrim(coalesce(v_customer.phone,'')), '') is not null then
      insert into public.notification_outbox
        (idempotency_key, event_type, recipient_name, recipient_phone, channel, payload)
      values (
        'deadline-cancel:training:' || v_item.id::text || ':customer-whatsapp',
        'training.payment_deadline_cancelled',
        v_customer.full_name,
        v_customer.phone,
        'whatsapp',
        jsonb_build_object(
          'training_enrolment_id', v_item.id,
          'payment_deadline_at', v_item.payment_deadline_at,
          'cancelled_at', v_now,
          'reason', 'The required balance was not verified as paid by the final payment deadline.'
        )
      )
      on conflict (idempotency_key) do nothing;
    end if;

    insert into public.notification_outbox
      (idempotency_key, event_type, recipient_name, channel, payload)
    values (
      'deadline-cancel:training:' || v_item.id::text || ':owner',
      'training.payment_deadline_cancelled',
      'CBBS owner',
      'internal',
      jsonb_build_object(
        'training_enrolment_id', v_item.id,
        'customer_id', v_item.customer_id,
        'payment_deadline_at', v_item.payment_deadline_at,
        'cancelled_at', v_now,
        'required_amount', v_total_due,
        'paid_by_deadline', v_paid_by_deadline,
        'released_calendar_allocations', true
      )
    )
    on conflict (idempotency_key) do nothing;

    v_cancelled := v_cancelled + 1;
  end loop;

  -- Events use the same deadline and payment-evidence rules.
  for v_item in
    select eb.id, eb.customer_id, eb.payment_deadline_at
    from public.event_bookings eb
    where eb.status = 'confirmed'
      and eb.payment_deadline_at is not null
      and eb.payment_deadline_at <= v_now
    order by eb.payment_deadline_at, eb.id
    limit p_batch_size
    for update of eb skip locked
  loop
    select count(*), coalesce(sum(po.required_amount), 0)
      into v_obligation_count, v_total_due
    from public.payment_obligations po
    where po.event_booking_id = v_item.id;

    if v_obligation_count = 0 then
      insert into public.notification_outbox
        (idempotency_key, event_type, recipient_name, channel, payload)
      values (
        'deadline-missing-obligation:event:' || v_item.id::text,
        'event.payment_obligation_missing',
        'CBBS owner',
        'internal',
        jsonb_build_object(
          'event_booking_id', v_item.id,
          'customer_id', v_item.customer_id,
          'payment_deadline_at', v_item.payment_deadline_at,
          'action_required', 'Review the confirmed event booking; no payment obligation exists.'
        )
      )
      on conflict (idempotency_key) do nothing;
      continue;
    end if;

    select coalesce(sum(pa.allocated_amount), 0)
      into v_paid_by_deadline
    from public.payment_allocations pa
    join public.payment_obligations po on po.id = pa.payment_obligation_id
    join public.payment_transactions pt on pt.id = pa.payment_transaction_id
    where po.event_booking_id = v_item.id
      and pt.status = 'succeeded'
      and (
        (pt.method = 'eft' and pt.verified_at is not null
          and pt.verified_at <= v_item.payment_deadline_at)
        or (pt.method in ('payfast','yoco') and pt.provider_completed_at is not null
          and pt.provider_completed_at <= v_item.payment_deadline_at)
        or (pt.method = 'other_manual' and pt.verified_at is not null
          and pt.verified_at <= v_item.payment_deadline_at)
      );

    if v_paid_by_deadline >= v_total_due then
      continue;
    end if;

    -- A checkout started by the deadline but not yet conclusively resolved
    -- must be held for verification, not treated as unpaid.
    if app_private.cbbs_hold_unresolved_checkout_attempts(
      v_item.id, null, v_item.payment_deadline_at
    ) then
      continue;
    end if;

    update public.event_bookings
    set status = 'cancelled',
        cancelled_at = v_now,
        cancellation_reason = 'payment_deadline_expired'
    where id = v_item.id
      and status = 'confirmed';

    if not found then
      continue;
    end if;

    update public.calendar_allocations
    set status = 'released',
        released_at = v_now,
        release_reason = 'payment_deadline_expired'
    where event_booking_id = v_item.id
      and status = 'reserved';

    select * into v_customer
    from public.customers
    where id = v_item.customer_id;

    if v_customer.email_transactional_enabled and nullif(btrim(coalesce(v_customer.email,'')), '') is not null then
      insert into public.notification_outbox
        (idempotency_key, event_type, recipient_name, recipient_email, channel, payload)
      values (
        'deadline-cancel:event:' || v_item.id::text || ':customer-email',
        'event.payment_deadline_cancelled',
        v_customer.full_name,
        v_customer.email,
        'email',
        jsonb_build_object(
          'event_booking_id', v_item.id,
          'payment_deadline_at', v_item.payment_deadline_at,
          'cancelled_at', v_now,
          'reason', 'The required balance was not verified as paid by the final payment deadline.'
        )
      )
      on conflict (idempotency_key) do nothing;
    end if;

    if v_customer.whatsapp_transactional_consent_at is not null
       and nullif(btrim(coalesce(v_customer.phone,'')), '') is not null then
      insert into public.notification_outbox
        (idempotency_key, event_type, recipient_name, recipient_phone, channel, payload)
      values (
        'deadline-cancel:event:' || v_item.id::text || ':customer-whatsapp',
        'event.payment_deadline_cancelled',
        v_customer.full_name,
        v_customer.phone,
        'whatsapp',
        jsonb_build_object(
          'event_booking_id', v_item.id,
          'payment_deadline_at', v_item.payment_deadline_at,
          'cancelled_at', v_now,
          'reason', 'The required balance was not verified as paid by the final payment deadline.'
        )
      )
      on conflict (idempotency_key) do nothing;
    end if;

    insert into public.notification_outbox
      (idempotency_key, event_type, recipient_name, channel, payload)
    values (
      'deadline-cancel:event:' || v_item.id::text || ':owner',
      'event.payment_deadline_cancelled',
      'CBBS owner',
      'internal',
      jsonb_build_object(
        'event_booking_id', v_item.id,
        'customer_id', v_item.customer_id,
        'payment_deadline_at', v_item.payment_deadline_at,
        'cancelled_at', v_now,
        'required_amount', v_total_due,
        'paid_by_deadline', v_paid_by_deadline,
        'released_calendar_allocations', true
      )
    )
    on conflict (idempotency_key) do nothing;

    v_cancelled := v_cancelled + 1;
  end loop;

  return v_cancelled;
end;
$$;

revoke all on function public.process_expired_payment_deadlines(integer) from public, anon, authenticated;
grant execute on function public.process_expired_payment_deadlines(integer) to service_role;

commit;

commit;
