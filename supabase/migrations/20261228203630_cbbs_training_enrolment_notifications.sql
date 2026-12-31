-- CBBS training enrolment lifecycle notifications.
-- Enqueue-only: customer delivery remains disabled until an approved provider adapter is configured.
begin;

create or replace function app_private.cbbs_enqueue_customer_transactional_message(
  p_customer_id uuid,
  p_event_type text,
  p_idempotency_prefix text,
  p_payload jsonb
)
returns integer
language plpgsql
security definer
set search_path = pg_catalog
as $cbbs_enqueue_customer_transactional_message$
declare
  v_customer public.customers%rowtype;
  v_inserted integer := 0;
  v_rows integer := 0;
begin
  if p_customer_id is null
     or nullif(btrim(coalesce(p_event_type,'')), '') is null
     or nullif(btrim(coalesce(p_idempotency_prefix,'')), '') is null
     or jsonb_typeof(p_payload) is distinct from 'object' then
    raise exception using errcode = '22023',
      message = 'Customer notification requires a customer, event, idempotency key and object payload';
  end if;

  select * into v_customer
  from public.customers c
  where c.id = p_customer_id
    and c.status = 'active';

  if not found then
    return 0;
  end if;

  if v_customer.email_transactional_enabled
     and nullif(btrim(coalesce(v_customer.email,'')), '') is not null then
    insert into public.notification_outbox(
      idempotency_key, event_type, recipient_name, recipient_email,
      channel, payload, customer_id, purpose
    ) values (
      p_idempotency_prefix || ':email', p_event_type, v_customer.full_name,
      v_customer.email, 'email', p_payload, p_customer_id, 'transactional'
    ) on conflict (idempotency_key) do nothing;
    get diagnostics v_rows = row_count;
    v_inserted := v_inserted + v_rows;
  end if;

  -- A phone number is not WhatsApp permission. Use only the explicit
  -- transactional WhatsApp consent timestamp already recorded for this customer.
  if v_customer.whatsapp_transactional_consent_at is not null
     and nullif(regexp_replace(coalesce(v_customer.phone,''), '[^0-9]', '', 'g'), '') is not null then
    insert into public.notification_outbox(
      idempotency_key, event_type, recipient_name, recipient_phone,
      channel, payload, customer_id, purpose
    ) values (
      p_idempotency_prefix || ':whatsapp', p_event_type, v_customer.full_name,
      v_customer.phone, 'whatsapp', p_payload, p_customer_id, 'transactional'
    ) on conflict (idempotency_key) do nothing;
    get diagnostics v_rows = row_count;
    v_inserted := v_inserted + v_rows;
  end if;

  return v_inserted;
end;
$cbbs_enqueue_customer_transactional_message$;
revoke all on function app_private.cbbs_enqueue_customer_transactional_message(uuid,text,text,jsonb)
  from public, anon, authenticated, service_role;

create or replace function app_private.cbbs_enqueue_owner_internal_message(
  p_event_type text,
  p_idempotency_key text,
  p_customer_id uuid,
  p_payload jsonb
)
returns void
language plpgsql
security definer
set search_path = pg_catalog
as $cbbs_enqueue_owner_internal_message$
begin
  if nullif(btrim(coalesce(p_event_type,'')), '') is null
     or nullif(btrim(coalesce(p_idempotency_key,'')), '') is null
     or jsonb_typeof(p_payload) is distinct from 'object' then
    raise exception using errcode = '22023',
      message = 'Owner notification requires an event, idempotency key and object payload';
  end if;

  insert into public.notification_outbox(
    idempotency_key, event_type, recipient_name, channel,
    payload, customer_id, purpose
  ) values (
    p_idempotency_key, p_event_type, 'CBBS owner', 'internal',
    p_payload, p_customer_id, 'transactional'
  ) on conflict (idempotency_key) do nothing;
end;
$cbbs_enqueue_owner_internal_message$;
revoke all on function app_private.cbbs_enqueue_owner_internal_message(text,text,uuid,jsonb)
  from public, anon, authenticated, service_role;

create or replace function app_private.cbbs_training_enrolment_notification_events()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog
as $cbbs_training_enrolment_notification_events$
declare
  v_session record;
  v_payload jsonb;
  v_prefix text := 'training-enrolment:' || new.id::text;
begin
  select
    ts.id,
    ts.session_name,
    ts.scheduled_date,
    ts.starts_at,
    ts.ends_at,
    coalesce(ts.fee_amount, tp.fee_amount) as fee_per_seat,
    tp.name as programme_name
  into v_session
  from public.training_sessions ts
  join public.training_programmes tp on tp.id = ts.programme_id
  where ts.id = new.session_id;

  if not found then
    raise exception using errcode = '23503', message = 'Training session for notification was not found';
  end if;

  if tg_op = 'INSERT' then
    if new.status in ('requested','awaiting_review') then
      v_payload := jsonb_build_object(
        'training_enrolment_id', new.id,
        'session_id', v_session.id,
        'customer_id', new.customer_id,
        'programme_name', v_session.programme_name,
        'session_name', v_session.session_name,
        'scheduled_date', v_session.scheduled_date,
        'starts_at', v_session.starts_at,
        'ends_at', v_session.ends_at,
        'seats_requested', new.seats_requested
      );
      perform app_private.cbbs_enqueue_owner_internal_message(
        'training.enrolment_requested',
        v_prefix || ':requested:owner',
        new.customer_id,
        v_payload
      );
      perform app_private.cbbs_enqueue_customer_transactional_message(
        new.customer_id,
        'training.enrolment_received',
        v_prefix || ':received',
        v_payload
      );
    end if;
    return new;
  end if;

  if new.status is not distinct from old.status then
    return new;
  end if;

  if new.status = 'confirmed' and old.status in ('requested','awaiting_review') then
    v_payload := jsonb_build_object(
      'training_enrolment_id', new.id,
      'session_id', v_session.id,
      'customer_id', new.customer_id,
      'programme_name', v_session.programme_name,
      'session_name', v_session.session_name,
      'scheduled_date', v_session.scheduled_date,
      'starts_at', v_session.starts_at,
      'ends_at', v_session.ends_at,
      'seats_requested', new.seats_requested,
      'payment_deadline_at', new.payment_deadline_at,
      'amount_due', v_session.fee_per_seat * new.seats_requested
    );
    perform app_private.cbbs_enqueue_owner_internal_message(
      'training.enrolment_confirmed',
      v_prefix || ':confirmed:owner',
      new.customer_id,
      v_payload
    );
    perform app_private.cbbs_enqueue_customer_transactional_message(
      new.customer_id,
      'training.enrolment_confirmed',
      v_prefix || ':confirmed',
      v_payload
    );
  elsif new.status = 'declined' and old.status in ('requested','awaiting_review') then
    v_payload := jsonb_build_object(
      'training_enrolment_id', new.id,
      'session_id', v_session.id,
      'customer_id', new.customer_id,
      'programme_name', v_session.programme_name,
      'session_name', v_session.session_name,
      'scheduled_date', v_session.scheduled_date,
      'seats_requested', new.seats_requested
    );
    perform app_private.cbbs_enqueue_owner_internal_message(
      'training.enrolment_declined',
      v_prefix || ':declined:owner',
      new.customer_id,
      v_payload
    );
    perform app_private.cbbs_enqueue_customer_transactional_message(
      new.customer_id,
      'training.enrolment_declined',
      v_prefix || ':declined',
      v_payload
    );
  end if;

  return new;
end;
$cbbs_training_enrolment_notification_events$;
revoke all on function app_private.cbbs_training_enrolment_notification_events()
  from public, anon, authenticated, service_role;

create trigger trg_cbbs_training_enrolment_notification_events
after insert or update on public.training_enrolments
for each row execute function app_private.cbbs_training_enrolment_notification_events();

create or replace function public.cbbs_owner_notification_inbox(
  p_limit integer default 50,
  p_unread_only boolean default false
)
returns table (
  notification_id uuid,
  event_type text,
  title text,
  summary text,
  severity text,
  created_at timestamptz,
  read_at timestamptz,
  queue_status text
)
language plpgsql
stable
security definer
set search_path = pg_catalog
as $cbbs_owner_notification_inbox$
begin
  if not app_private.is_owner() then
    raise exception using errcode = '42501', message = 'Owner access required';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 100 then
    raise exception using errcode = '22023', message = 'Notification limit must be between 1 and 100';
  end if;
  if p_unread_only is null then
    raise exception using errcode = '22023', message = 'Unread filter must be specified';
  end if;

  return query
  select
    n.id,
    n.event_type,
    case n.event_type
      when 'appointment.requested' then 'New appointment request'
      when 'appointment.reschedule_requested' then 'Appointment reschedule request'
      when 'training.enrolment_requested' then 'New training enrolment request'
      when 'training.enrolment_confirmed' then 'Training enrolment confirmed'
      when 'training.enrolment_declined' then 'Training enrolment declined'
      when 'training.payment_obligation_missing' then 'Training payment obligation missing'
      when 'event.payment_obligation_missing' then 'Event payment obligation missing'
      when 'training.payment_deadline_cancelled' then 'Training booking cancelled at payment deadline'
      when 'event.payment_deadline_cancelled' then 'Event booking cancelled at payment deadline'
      when 'training.payment_deadline_verification_required' then 'Training payment needs verification'
      when 'event.payment_deadline_verification_required' then 'Event payment needs verification'
      when 'payment.checkout_late_success_requires_owner_review' then 'Late checkout payment requires review'
      else 'Studio operational notification'
    end::text,
    case n.event_type
      when 'appointment.requested' then 'A customer has submitted an appointment request. Review the requested time, services and availability before confirming.'
      when 'appointment.reschedule_requested' then 'A customer has requested a different appointment time. The original confirmed booking remains in place until you approve the change.'
      when 'training.enrolment_requested' then 'A customer has requested a place on a training session. Review the programme, session and available capacity in Training Management before confirming or declining.'
      when 'training.enrolment_confirmed' then 'A training enrolment was confirmed. Check the seven-day final payment deadline and payment obligation in Training Management if follow-up is required.'
      when 'training.enrolment_declined' then 'A training enrolment request was declined. The decision is recorded in Training Management.'
      when 'training.payment_obligation_missing' then 'A confirmed training booking has no payment obligation. Review the booking and correct its payment setup before issuing payment instructions.'
      when 'event.payment_obligation_missing' then 'A confirmed event booking has no payment obligation. Review the booking and correct its payment setup before issuing payment instructions.'
      when 'training.payment_deadline_cancelled' then 'A training booking was cancelled when its final payment deadline passed. Review the payment outcome and released calendar allocation.'
      when 'event.payment_deadline_cancelled' then 'An event booking was cancelled when its final payment deadline passed. Review the payment outcome and released calendar allocation.'
      when 'training.payment_deadline_verification_required' then 'A training payment is on hold while the provider result is verified. Keep the booking and capacity allocation reserved until the attempt is resolved.'
      when 'event.payment_deadline_verification_required' then 'An event payment is on hold while the provider result is verified. Keep the booking and calendar allocation reserved until the attempt is resolved.'
      when 'payment.checkout_late_success_requires_owner_review' then 'A provider reported a successful checkout after the payment deadline. Review the receipt; it was not automatically allocated to the booking.'
      else 'An internal studio event was recorded. Review the relevant studio workflow for the next action.'
    end::text,
    case
      when n.event_type = 'payment.checkout_late_success_requires_owner_review' then 'critical'
      when n.event_type in (
        'training.payment_obligation_missing',
        'event.payment_obligation_missing',
        'training.payment_deadline_verification_required',
        'event.payment_deadline_verification_required'
      ) then 'warning'
      else 'info'
    end::text,
    n.created_at,
    n.owner_read_at,
    n.status
  from public.notification_outbox n
  where n.channel = 'internal'
    and n.purpose = 'transactional'
    and (not p_unread_only or n.owner_read_at is null)
  order by n.created_at desc, n.id desc
  limit p_limit;
end;
$cbbs_owner_notification_inbox$;

comment on function app_private.cbbs_enqueue_customer_transactional_message(uuid,text,text,jsonb) is
  'Queues idempotent transactional customer notifications. Email follows the customer transactional setting; WhatsApp requires explicit transactional WhatsApp consent.';
comment on function app_private.cbbs_enqueue_owner_internal_message(text,text,uuid,jsonb) is
  'Queues idempotent owner-only internal operational notifications.';
comment on function app_private.cbbs_training_enrolment_notification_events() is
  'Queues owner inbox and customer transactional notices for training enrolment requests and owner decisions. Private messages and responses are never echoed.';

commit;
