-- CBBS Phase 2z+++: Separate webhook event identity (provider_event_reference) from
-- Refunds API resource identity (provider_refund_reference) on public.payment_refunds.
--
-- Yoco's documented refund webhooks put the same evt_... event identifier in both event.id
-- and payload.id and do not expose the Refunds API resource ID (^[A-Za-z0-9:-]+$).
-- Storing provider_event_reference separately and allowing provider_refund_reference to remain
-- NULL until unambiguously mapped via Yoco's List Refunds + Fetch Refund APIs preserves
-- idempotency, auditability, and financial reconciliation holds without conflating identifiers.
--
-- Forward-only migration; does not alter any previously applied migration.

begin;

alter table public.payment_refunds
  add column if not exists provider_event_reference text,
  alter column provider_refund_reference drop not null;

-- Backfill provider_event_reference for any existing rows using provider_event_key.
update public.payment_refunds
set provider_event_reference = coalesce(provider_event_reference, provider_event_key)
where provider_event_reference is null;

-- Ensure no two CBBS refund records can claim the same verified provider refund resource ID.
create unique index if not exists payment_refunds_provider_resource_uidx
  on public.payment_refunds(provider_name, provider_refund_reference)
  where provider_refund_reference is not null;

-- Replace cbbs_record_payment_refund_event with optional p_provider_event_reference
-- (dropping old 10-arg overload first so 10-arg and 11-arg calls are never ambiguous).
drop function if exists public.cbbs_record_payment_refund_event(
  text, text, text, text, text, numeric, char(3), numeric, text, timestamptz
);

create function public.cbbs_record_payment_refund_event(
  p_provider_name text,
  p_provider_event_key text,
  p_provider_refund_reference text,
  p_original_payment_reference text,
  p_event_type text,
  p_refund_amount numeric,
  p_currency char(3),
  p_reported_refundable_amount numeric default null,
  p_payload_sha256 text default null,
  p_provider_completed_at timestamptz default null,
  p_provider_event_reference text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_existing_refund public.payment_refunds%rowtype;
  v_payment public.payment_transactions%rowtype;
  v_now timestamptz := clock_timestamp();
  v_completed_at timestamptz := coalesce(p_provider_completed_at, v_now);
  v_clean_refund_ref text := nullif(btrim(coalesce(p_provider_refund_reference, '')), '');
  v_clean_event_ref text := coalesce(
    nullif(btrim(coalesce(p_provider_event_reference, '')), ''),
    nullif(btrim(coalesce(p_provider_event_key, '')), '')
  );
  v_prior_refunded numeric(12,2);
  v_new_total_refunded numeric(12,2);
  v_expected_refundable numeric(12,2);
  v_refund_id uuid;
  v_refund_status text;
  v_reconcile_note text := null;
  v_new_payment_status public.cbbs_payment_status;
  v_post_deadline boolean := false;
begin
  if p_provider_name not in ('payfast', 'yoco') then
    raise exception using errcode = '22023', message = 'Unsupported payment provider';
  end if;
  if p_currency is distinct from 'ZAR' then
    raise exception using errcode = '22023', message = 'Only ZAR refunds are supported';
  end if;
  if p_refund_amount is null or p_refund_amount <= 0 or round(p_refund_amount, 2) <> p_refund_amount then
    raise exception using errcode = '22023', message = 'Refund amount must be a positive two-decimal amount';
  end if;
  if p_payload_sha256 is null or p_payload_sha256 !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = '22023', message = 'Valid SHA-256 payload digest is required';
  end if;
  if p_event_type not in ('refund.succeeded', 'REFUNDED', 'refund.failed', 'REFUND_FAILED') then
    raise exception using errcode = '22023', message = 'Unsupported refund event type';
  end if;

  -- Idempotency check on (provider_name, provider_event_key)
  select * into v_existing_refund
  from public.payment_refunds
  where provider_name = p_provider_name
    and provider_event_key = p_provider_event_key;

  if found then
    return jsonb_build_object(
      'refund_id', v_existing_refund.id,
      'duplicate', true,
      'refund_status', v_existing_refund.status,
      'retained_amount', app_private.cbbs_payment_retained_amount(v_existing_refund.payment_transaction_id, null)
    );
  end if;

  -- Locate and lock the original payment transaction.
  select * into v_payment
  from public.payment_transactions
  where provider_name = p_provider_name
    and provider_transaction_reference = p_original_payment_reference
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'Original payment transaction not found';
  end if;

  if v_payment.status not in ('succeeded', 'partially_refunded', 'refunded') then
    raise exception using errcode = '23514', message = 'Refunds can only be recorded against settled payments';
  end if;

  v_prior_refunded := app_private.cbbs_payment_refunded_total(v_payment.id, null);

  if p_event_type in ('refund.failed', 'REFUND_FAILED') then
    insert into public.payment_refunds(
      payment_transaction_id, provider_name, provider_refund_reference,
      provider_event_key, provider_event_reference, amount, currency, status,
      reported_refundable_amount, provider_completed_at, payload_sha256,
      reconciliation_note
    ) values (
      v_payment.id, p_provider_name, v_clean_refund_ref,
      p_provider_event_key, v_clean_event_ref, p_refund_amount, 'ZAR', 'failed',
      p_reported_refundable_amount, v_completed_at, p_payload_sha256,
      'Provider reported failed refund; retained balance unchanged.'
    )
    returning id into v_refund_id;

    insert into public.audit_events(actor_user_id, action, entity_type, entity_id, details)
    values (
      null,
      'payment.refund_failed',
      'payment_refund',
      v_refund_id,
      jsonb_build_object(
        'payment_transaction_id', v_payment.id,
        'provider_name', p_provider_name,
        'provider_event_reference', v_clean_event_ref,
        'refund_amount', p_refund_amount,
        'retained_amount', greatest(v_payment.amount - v_prior_refunded, 0)
      )
    );

    return jsonb_build_object(
      'refund_id', v_refund_id,
      'duplicate', false,
      'refund_status', 'failed',
      'payment_status', v_payment.status,
      'retained_amount', greatest(v_payment.amount - v_prior_refunded, 0)
    );
  end if;

  v_new_total_refunded := v_prior_refunded + p_refund_amount;
  if v_new_total_refunded > v_payment.amount then
    raise exception using errcode = '23514',
      message = 'Cumulative refunds cannot exceed the original payment amount';
  end if;

  v_expected_refundable := v_payment.amount - v_new_total_refunded;

  if p_reported_refundable_amount is not null
     and (
       p_reported_refundable_amount < 0
       or p_reported_refundable_amount > v_payment.amount
       or p_reported_refundable_amount <> v_expected_refundable
     ) then
    v_refund_status := 'pending_reconciliation';
    v_reconcile_note := format(
      'Reported refundable amount (%s) does not match expected remaining refundable amount (%s). Held for owner reconciliation.',
      p_reported_refundable_amount,
      v_expected_refundable
    );
  else
    v_refund_status := 'succeeded';
  end if;

  insert into public.payment_refunds(
    payment_transaction_id, provider_name, provider_refund_reference,
    provider_event_key, provider_event_reference, amount, currency, status,
    reported_refundable_amount, provider_completed_at, payload_sha256,
    reconciliation_note
  ) values (
    v_payment.id, p_provider_name, v_clean_refund_ref,
    p_provider_event_key, v_clean_event_ref, p_refund_amount, 'ZAR', v_refund_status,
    p_reported_refundable_amount, v_completed_at, p_payload_sha256,
    v_reconcile_note
  )
  returning id into v_refund_id;

  if v_refund_status = 'pending_reconciliation' then
    insert into public.notification_outbox(
      idempotency_key, event_type, recipient_name, channel, payload
    ) values (
      'refund-reconcile:' || v_refund_id::text,
      'owner.payment_refund_reconciliation_required',
      'CBBS owner',
      'internal',
      jsonb_build_object(
        'refund_id', v_refund_id,
        'payment_transaction_id', v_payment.id,
        'provider_event_reference', v_clean_event_ref,
        'refund_amount', p_refund_amount,
        'reported_refundable_amount', p_reported_refundable_amount,
        'expected_refundable_amount', v_expected_refundable
      )
    )
    on conflict (idempotency_key) do nothing;

    insert into public.audit_events(actor_user_id, action, entity_type, entity_id, details)
    values (
      null,
      'payment.refund_reconciliation_required',
      'payment_refund',
      v_refund_id,
      jsonb_build_object(
        'payment_transaction_id', v_payment.id,
        'provider_event_reference', v_clean_event_ref,
        'refund_amount', p_refund_amount,
        'reported_refundable_amount', p_reported_refundable_amount,
        'expected_refundable_amount', v_expected_refundable
      )
    );

    return jsonb_build_object(
      'refund_id', v_refund_id,
      'duplicate', false,
      'refund_status', 'pending_reconciliation',
      'payment_status', v_payment.status,
      'retained_amount', greatest(v_payment.amount - v_prior_refunded, 0)
    );
  end if;

  v_new_payment_status := case
    when v_new_total_refunded = v_payment.amount then 'refunded'::public.cbbs_payment_status
    else 'partially_refunded'::public.cbbs_payment_status
  end;

  update public.payment_transactions
  set status = v_new_payment_status
  where id = v_payment.id;

  select exists (
    select 1
    from public.payment_allocations pa
    join public.payment_obligations po on po.id = pa.payment_obligation_id
    left join public.training_enrolments te on te.id = po.training_enrolment_id
    left join public.event_bookings eb on eb.id = po.event_booking_id
    where pa.payment_transaction_id = v_payment.id
      and (
        (te.id is not null and te.status = 'confirmed'
          and te.payment_deadline_at is not null and v_completed_at > te.payment_deadline_at)
        or (eb.id is not null and eb.status = 'confirmed'
          and eb.payment_deadline_at is not null and v_completed_at > eb.payment_deadline_at)
      )
  ) into v_post_deadline;

  if v_post_deadline then
    insert into public.notification_outbox(
      idempotency_key, event_type, recipient_name, channel, payload
    ) values (
      'post-deadline-refund:' || v_refund_id::text,
      'owner.post_deadline_refund_review',
      'CBBS owner',
      'internal',
      jsonb_build_object(
        'refund_id', v_refund_id,
        'payment_transaction_id', v_payment.id,
        'refund_amount', p_refund_amount,
        'retained_amount', v_expected_refundable,
        'note', 'Refund completed after booking payment deadline; confirmed booking was not auto-cancelled.'
      )
    )
    on conflict (idempotency_key) do nothing;
  end if;

  insert into public.audit_events(actor_user_id, action, entity_type, entity_id, details)
  values (
    null,
    'payment.refund_recorded',
    'payment_refund',
    v_refund_id,
    jsonb_build_object(
      'payment_transaction_id', v_payment.id,
      'provider_name', p_provider_name,
      'provider_event_reference', v_clean_event_ref,
      'provider_refund_reference', v_clean_refund_ref,
      'refund_amount', p_refund_amount,
      'cumulative_refunded', v_new_total_refunded,
      'retained_amount', v_expected_refundable,
      'payment_status', v_new_payment_status,
      'post_deadline_refund', v_post_deadline
    )
  );

  return jsonb_build_object(
    'refund_id', v_refund_id,
    'duplicate', false,
    'refund_status', 'succeeded',
    'payment_status', v_new_payment_status,
    'retained_amount', v_expected_refundable,
    'post_deadline_refund', v_post_deadline
  );
end;
$$;

revoke all on function public.cbbs_record_payment_refund_event(
  text, text, text, text, text, numeric, char(3), numeric, text, timestamptz, text
) from public, anon, authenticated;
grant execute on function public.cbbs_record_payment_refund_event(
  text, text, text, text, text, numeric, char(3), numeric, text, timestamptz, text
) to service_role;

-- Update cbbs_get_refund_for_reconciliation to expose provider_event_reference,
-- provider_completed_at, and already-mapped refund resource IDs for the same payment.
create or replace function public.cbbs_get_refund_for_reconciliation(p_refund_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_refund public.payment_refunds%rowtype;
  v_payment public.payment_transactions%rowtype;
  v_mapped_refs jsonb;
begin
  if p_refund_id is null then
    raise exception using errcode = '22023', message = 'Refund ID is required';
  end if;

  select * into v_refund from public.payment_refunds where id = p_refund_id;
  if not found then
    raise exception using errcode = 'P0002', message = 'Refund record not found';
  end if;

  select * into v_payment from public.payment_transactions where id = v_refund.payment_transaction_id;

  select coalesce(jsonb_agg(pr.provider_refund_reference), '[]'::jsonb)
    into v_mapped_refs
  from public.payment_refunds pr
  where pr.payment_transaction_id = v_payment.id
    and pr.id <> v_refund.id
    and pr.provider_refund_reference is not null;

  return jsonb_build_object(
    'refund_id', v_refund.id,
    'payment_transaction_id', v_refund.payment_transaction_id,
    'provider_name', v_refund.provider_name,
    'provider_refund_reference', v_refund.provider_refund_reference,
    'provider_event_reference', coalesce(v_refund.provider_event_reference, v_refund.provider_event_key),
    'original_payment_reference', v_payment.provider_transaction_reference,
    'original_payment_amount', v_payment.amount,
    'original_payment_created_at', v_payment.created_at,
    'original_payment_completed_at', v_payment.provider_completed_at,
    'cumulative_succeeded_refunds', app_private.cbbs_payment_refunded_total(v_payment.id, null),
    'mapped_refund_references', v_mapped_refs,
    'refund_amount', v_refund.amount,
    'refund_created_at', v_refund.created_at,
    'provider_completed_at', v_refund.provider_completed_at,
    'currency', v_refund.currency,
    'status', v_refund.status,
    'reported_refundable_amount', v_refund.reported_refundable_amount
  );
end;
$$;

revoke all on function public.cbbs_get_refund_for_reconciliation(uuid) from public, anon, authenticated;
grant execute on function public.cbbs_get_refund_for_reconciliation(uuid) to service_role;

-- Update cbbs_apply_provider_refund_reconciliation to accept optional p_verified_refund_resource_id
-- so an unambiguously mapped Yoco Refunds API resource ID is persisted cleanly on resolution.
drop function if exists public.cbbs_apply_provider_refund_reconciliation(
  uuid, uuid, text, text, numeric, numeric, timestamptz, text
);

create function public.cbbs_apply_provider_refund_reconciliation(
  p_refund_id uuid,
  p_actor_user_id uuid,
  p_provider_outcome text,
  p_provider_refund_status text default null,
  p_verified_refund_amount numeric default null,
  p_verified_refundable_amount numeric default null,
  p_provider_completed_at timestamptz default null,
  p_note text default null,
  p_verified_refund_resource_id text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_refund public.payment_refunds%rowtype;
  v_payment public.payment_transactions%rowtype;
  v_now timestamptz := clock_timestamp();
  v_prior_refunded numeric(12,2);
  v_new_total_refunded numeric(12,2);
  v_expected_refundable numeric(12,2);
  v_new_payment_status public.cbbs_payment_status;
  v_clean_resource_id text := nullif(btrim(coalesce(p_verified_refund_resource_id, '')), '');
  v_final_resource_id text;
begin
  if p_refund_id is null or p_actor_user_id is null then
    raise exception using errcode = '22023', message = 'Refund ID and owner actor ID are required';
  end if;

  if not exists (
    select 1 from public.user_roles ur
    where ur.user_id = p_actor_user_id and ur.role = 'owner'
  ) then
    raise exception using errcode = '42501', message = 'Owner authorization required for refund reconciliation';
  end if;

  if p_provider_outcome not in ('verified_succeeded', 'verified_failed', 'rejected', 'unresolved') then
    raise exception using errcode = '22023', message = 'Invalid reconciliation outcome';
  end if;

  select * into v_refund
  from public.payment_refunds
  where id = p_refund_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'Refund record not found';
  end if;

  if v_refund.status not in ('pending_reconciliation', 'unresolved') then
    raise exception using errcode = '23514', message = 'Refund is already resolved and cannot be reconciled again';
  end if;

  if v_clean_resource_id is not null
     and v_refund.provider_refund_reference is not null
     and v_refund.provider_refund_reference <> v_clean_resource_id then
    raise exception using errcode = '23514',
      message = 'Cannot overwrite an existing verified provider refund reference with a conflicting resource ID';
  end if;

  v_final_resource_id := coalesce(v_refund.provider_refund_reference, v_clean_resource_id);

  select * into v_payment
  from public.payment_transactions
  where id = v_refund.payment_transaction_id
  for update;

  v_prior_refunded := app_private.cbbs_payment_refunded_total(v_payment.id, null);

  if p_provider_outcome = 'verified_succeeded' then
    if p_verified_refund_amount is null or p_verified_refund_amount <> v_refund.amount then
      raise exception using errcode = '23514',
        message = 'Provider-verified refund amount does not match recorded refund amount';
    end if;

    v_new_total_refunded := v_prior_refunded + v_refund.amount;
    if v_new_total_refunded > v_payment.amount then
      raise exception using errcode = '23514',
        message = 'Cumulative refunds cannot exceed the original payment amount';
    end if;

    v_expected_refundable := v_payment.amount - v_new_total_refunded;
    if p_verified_refundable_amount is null or p_verified_refundable_amount <> v_expected_refundable then
      raise exception using errcode = '23514',
        message = 'Provider-verified remaining refundable balance does not match expected ledger balance';
    end if;

    update public.payment_refunds
    set status = 'succeeded',
        provider_refund_reference = v_final_resource_id,
        provider_verified_status = coalesce(p_provider_refund_status, 'approved'),
        provider_verified_at = v_now,
        provider_completed_at = coalesce(p_provider_completed_at, provider_completed_at, v_now),
        reconciled_by = p_actor_user_id,
        reconciled_at = v_now,
        reconciliation_note = coalesce(p_note, 'Resolved as succeeded after independent provider verification.')
    where id = v_refund.id;

    v_new_payment_status := case
      when v_new_total_refunded = v_payment.amount then 'refunded'::public.cbbs_payment_status
      else 'partially_refunded'::public.cbbs_payment_status
    end;

    update public.payment_transactions
    set status = v_new_payment_status
    where id = v_payment.id;

    insert into public.audit_events(actor_user_id, action, entity_type, entity_id, details)
    values (
      p_actor_user_id,
      'payment.refund_reconciled_succeeded',
      'payment_refund',
      v_refund.id,
      jsonb_build_object(
        'payment_transaction_id', v_payment.id,
        'provider_refund_reference', v_final_resource_id,
        'refund_amount', v_refund.amount,
        'cumulative_refunded', v_new_total_refunded,
        'retained_amount', v_expected_refundable,
        'payment_status', v_new_payment_status
      )
    );

    return jsonb_build_object(
      'refund_id', v_refund.id,
      'refund_status', 'succeeded',
      'provider_refund_reference', v_final_resource_id,
      'payment_status', v_new_payment_status,
      'retained_amount', v_expected_refundable
    );
  end if;

  update public.payment_refunds
  set status = case
        when p_provider_outcome = 'verified_failed' then 'failed'
        when p_provider_outcome = 'rejected' then 'rejected'
        else 'unresolved'
      end,
      provider_refund_reference = case
        when p_provider_outcome in ('verified_failed', 'rejected') then v_final_resource_id
        else provider_refund_reference
      end,
      provider_verified_status = p_provider_refund_status,
      provider_verified_at = case when p_provider_outcome <> 'unresolved' then v_now else provider_verified_at end,
      reconciled_by = p_actor_user_id,
      reconciled_at = case when p_provider_outcome <> 'unresolved' then v_now else reconciled_at end,
      reconciliation_note = coalesce(p_note, reconciliation_note)
  where id = v_refund.id;

  insert into public.audit_events(actor_user_id, action, entity_type, entity_id, details)
  values (
    p_actor_user_id,
    case
      when p_provider_outcome = 'verified_failed' then 'payment.refund_reconciled_failed'
      when p_provider_outcome = 'rejected' then 'payment.refund_reconciled_rejected'
      else 'payment.refund_reconciliation_unresolved'
    end,
    'payment_refund',
    v_refund.id,
    jsonb_build_object(
      'payment_transaction_id', v_payment.id,
      'provider_refund_reference', v_final_resource_id,
      'provider_refund_status', p_provider_refund_status,
      'note', p_note,
      'retained_amount', greatest(v_payment.amount - v_prior_refunded, 0)
    )
  );

  return jsonb_build_object(
    'refund_id', v_refund.id,
    'refund_status', case
      when p_provider_outcome = 'verified_failed' then 'failed'
      when p_provider_outcome = 'rejected' then 'rejected'
      else 'unresolved'
    end,
    'provider_refund_reference', v_final_resource_id,
    'payment_status', v_payment.status,
    'retained_amount', greatest(v_payment.amount - v_prior_refunded, 0)
  );
end;
$$;

revoke all on function public.cbbs_apply_provider_refund_reconciliation(
  uuid, uuid, text, text, numeric, numeric, timestamptz, text, text
) from public, anon, authenticated;
grant execute on function public.cbbs_apply_provider_refund_reconciliation(
  uuid, uuid, text, text, numeric, numeric, timestamptz, text, text
) to service_role;

-- Keep cbbs_owner_list_pending_refunds displayable even before provider_refund_reference is mapped.
create or replace function public.cbbs_owner_list_pending_refunds(p_limit integer default 50)
returns table (
  refund_id uuid,
  payment_transaction_id uuid,
  provider_name text,
  provider_refund_reference text,
  original_payment_reference text,
  original_payment_amount numeric,
  cumulative_succeeded_refunds numeric,
  refund_amount numeric,
  reported_refundable_amount numeric,
  currency char(3),
  status text,
  reconciliation_note text,
  provider_verified_status text,
  provider_verified_at timestamptz,
  provider_completed_at timestamptz,
  created_at timestamptz
)
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200);
begin
  if not app_private.is_owner() then
    raise exception using errcode = '42501', message = 'Owner authorization required';
  end if;

  return query
  select
    pr.id as refund_id,
    pr.payment_transaction_id,
    pr.provider_name,
    coalesce(pr.provider_refund_reference, pr.provider_event_reference, pr.provider_event_key) as provider_refund_reference,
    pt.provider_transaction_reference as original_payment_reference,
    pt.amount as original_payment_amount,
    app_private.cbbs_payment_refunded_total(pt.id, null) as cumulative_succeeded_refunds,
    pr.amount as refund_amount,
    pr.reported_refundable_amount,
    pr.currency,
    pr.status,
    pr.reconciliation_note,
    pr.provider_verified_status,
    pr.provider_verified_at,
    pr.provider_completed_at,
    pr.created_at
  from public.payment_refunds pr
  join public.payment_transactions pt on pt.id = pr.payment_transaction_id
  where pr.status in ('pending_reconciliation', 'unresolved')
  order by pr.created_at desc
  limit v_limit;
end;
$$;

revoke all on function public.cbbs_owner_list_pending_refunds(integer) from public, anon, authenticated;
grant execute on function public.cbbs_owner_list_pending_refunds(integer) to authenticated;

commit;
