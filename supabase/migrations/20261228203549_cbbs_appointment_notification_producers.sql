-- CBBS appointment lifecycle notifications and six-hour reminder enqueueing.
-- Queue only: this migration does not send messages or schedule a background job.
begin;

create or replace function app_private.cbbs_enqueue_appointment_customer_message(
  p_customer_id uuid,
  p_event_type text,
  p_idempotency_prefix text,
  p_payload jsonb
)
returns integer
language plpgsql
security definer
set search_path = pg_catalog
as $cbbs_enqueue_appointment_customer_message$
declare
  v_customer public.customers%rowtype;
  v_inserted integer := 0;
  v_rows integer := 0;
begin
  if p_customer_id is null
     or nullif(btrim(coalesce(p_event_type,'')), '') is null
     or nullif(btrim(coalesce(p_idempotency_prefix,'')), '') is null
     or jsonb_typeof(p_payload) is distinct from 'object' then
    raise exception using errcode = '22023', message = 'Customer notification requires a customer, event, idempotency key and object payload';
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

  -- A phone number alone is not treated as permission to send a WhatsApp
  -- message. The existing explicit transactional WhatsApp consent timestamp
  -- must be present.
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
$cbbs_enqueue_appointment_customer_message$;
revoke all on function app_private.cbbs_enqueue_appointment_customer_message(uuid,text,text,jsonb)
  from public, anon, authenticated, service_role;

create or replace function app_private.cbbs_enqueue_appointment_owner_message(
  p_event_type text,
  p_idempotency_key text,
  p_customer_id uuid,
  p_payload jsonb
)
returns void
language plpgsql
security definer
set search_path = pg_catalog
as $cbbs_enqueue_appointment_owner_message$
begin
  if nullif(btrim(coalesce(p_event_type,'')), '') is null
     or nullif(btrim(coalesce(p_idempotency_key,'')), '') is null
     or jsonb_typeof(p_payload) is distinct from 'object' then
    raise exception using errcode = '22023', message = 'Owner notification requires an event, idempotency key and object payload';
  end if;

  insert into public.notification_outbox(
    idempotency_key, event_type, recipient_name, channel,
    payload, customer_id, purpose
  ) values (
    p_idempotency_key, p_event_type, 'CBBS owner', 'internal',
    p_payload, p_customer_id, 'transactional'
  ) on conflict (idempotency_key) do nothing;
end;
$cbbs_enqueue_appointment_owner_message$;
revoke all on function app_private.cbbs_enqueue_appointment_owner_message(text,text,uuid,jsonb)
  from public, anon, authenticated, service_role;

create or replace function app_private.cbbs_appointment_notification_events()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog
as $cbbs_appointment_notification_events$
declare
  v_payload jsonb;
  v_prefix text;
begin
  if tg_op = 'INSERT' then
    if new.status in ('requested','awaiting_review') then
      v_payload := jsonb_build_object(
        'appointment_id', new.id,
        'customer_id', new.customer_id,
        'requested_start_at', new.requested_start_at,
        'location_type', new.location_type
      );
      perform app_private.cbbs_enqueue_appointment_owner_message(
        'appointment.requested',
        'appointment:' || new.id::text || ':requested:owner',
        new.customer_id,
        v_payload
      );
      perform app_private.cbbs_enqueue_appointment_customer_message(
        new.customer_id,
        'appointment.request_received',
        'appointment:' || new.id::text || ':request-received',
        jsonb_build_object(
          'appointment_id', new.id,
          'requested_start_at', new.requested_start_at,
          'location_type', new.location_type
        )
      );
    end if;
    return new;
  end if;

  -- A confirmed booking's old reminder must not be sent after its time or
  -- status changes. This invalidates queued and claimed (not yet completed)
  -- reminders. It cannot recall an external provider request already in flight.
  if old.status = 'confirmed'
     and (
       new.status is distinct from old.status
       or new.requested_start_at is distinct from old.requested_start_at
       or new.requested_end_at is distinct from old.requested_end_at
     ) then
    update public.notification_outbox n
    set status = 'cancelled',
        locked_at = null,
        lease_token = null,
        lease_expires_at = null,
        handoff_authorized_at = null,
        last_error_code = 'appointment_changed_before_reminder'
    where n.event_type = 'appointment.reminder_6h'
      and n.idempotency_key like 'appointment:' || old.id::text || ':reminder-6h:%'
      and n.status in ('pending','failed','processing');
  end if;

  if new.status is distinct from old.status and new.status = 'confirmed' then
    v_payload := jsonb_build_object(
      'appointment_id', new.id,
      'confirmed_start_at', new.requested_start_at,
      'confirmed_end_at', new.requested_end_at,
      'location_type', new.location_type
    );
    perform app_private.cbbs_enqueue_appointment_customer_message(
      new.customer_id,
      'appointment.confirmed',
      'appointment:' || new.id::text || ':confirmed',
      v_payload
    );
  elsif new.status is distinct from old.status and new.status = 'declined' then
    v_payload := jsonb_build_object(
      'appointment_id', new.id,
      'requested_start_at', new.requested_start_at,
      'location_type', new.location_type
    );
    perform app_private.cbbs_enqueue_appointment_customer_message(
      new.customer_id,
      'appointment.declined',
      'appointment:' || new.id::text || ':declined',
      v_payload
    );
  end if;

  return new;
end;
$cbbs_appointment_notification_events$;
revoke all on function app_private.cbbs_appointment_notification_events()
  from public, anon, authenticated, service_role;

create trigger trg_cbbs_appointment_notification_events
after insert or update on public.appointments
for each row execute function app_private.cbbs_appointment_notification_events();

create or replace function app_private.cbbs_appointment_reschedule_notification_events()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog
as $cbbs_appointment_reschedule_notification_events$
declare
  v_appointment public.appointments%rowtype;
  v_payload jsonb;
  v_prefix text;
begin
  select * into v_appointment
  from public.appointments a
  where a.id = new.appointment_id;

  if not found then
    raise exception using errcode = '23503', message = 'Appointment for reschedule notification was not found';
  end if;

  if tg_op = 'INSERT' then
    v_payload := jsonb_build_object(
      'appointment_id', new.appointment_id,
      'reschedule_request_id', new.id,
      'customer_id', new.customer_id,
      'current_start_at', v_appointment.requested_start_at,
      'proposed_start_at', new.proposed_start_at,
      'proposed_end_at', new.proposed_end_at
    );
    perform app_private.cbbs_enqueue_appointment_owner_message(
      'appointment.reschedule_requested',
      'appointment-reschedule:' || new.id::text || ':requested:owner',
      new.customer_id,
      v_payload
    );
    perform app_private.cbbs_enqueue_appointment_customer_message(
      new.customer_id,
      'appointment.reschedule_received',
      'appointment-reschedule:' || new.id::text || ':received',
      v_payload
    );
    return new;
  end if;

  if new.status is distinct from old.status and new.status = 'approved' then
    v_payload := jsonb_build_object(
      'appointment_id', new.appointment_id,
      'reschedule_request_id', new.id,
      'confirmed_start_at', v_appointment.requested_start_at,
      'confirmed_end_at', v_appointment.requested_end_at
    );
    perform app_private.cbbs_enqueue_appointment_customer_message(
      new.customer_id,
      'appointment.reschedule_approved',
      'appointment-reschedule:' || new.id::text || ':approved',
      v_payload
    );
  elsif new.status is distinct from old.status and new.status = 'declined' then
    v_payload := jsonb_build_object(
      'appointment_id', new.appointment_id,
      'reschedule_request_id', new.id,
      'current_start_at', v_appointment.requested_start_at,
      'proposed_start_at', new.proposed_start_at
    );
    perform app_private.cbbs_enqueue_appointment_customer_message(
      new.customer_id,
      'appointment.reschedule_declined',
      'appointment-reschedule:' || new.id::text || ':declined',
      v_payload
    );
  end if;

  return new;
end;
$cbbs_appointment_reschedule_notification_events$;
revoke all on function app_private.cbbs_appointment_reschedule_notification_events()
  from public, anon, authenticated, service_role;

create trigger trg_cbbs_appointment_reschedule_notification_events
after insert or update on public.appointment_reschedule_requests
for each row execute function app_private.cbbs_appointment_reschedule_notification_events();

create or replace function public.cbbs_enqueue_due_appointment_reminders()
returns integer
language plpgsql
security definer
set search_path = pg_catalog
as $cbbs_enqueue_due_appointment_reminders$
declare
  v_now timestamptz := clock_timestamp();
  v_appointment record;
  v_inserted integer;
  v_total integer := 0;
  v_key text;
  v_payload jsonb;
begin
  for v_appointment in
    select a.id, a.customer_id, a.requested_start_at,
           a.requested_end_at, a.location_type
    from public.appointments a
    join public.customers c on c.id = a.customer_id
    where a.status = 'confirmed'
      and a.requested_end_at is not null
      and c.status = 'active'
      and a.requested_start_at > v_now + interval '5 hours 55 minutes'
      and a.requested_start_at <= v_now + interval '6 hours 5 minutes'
    order by a.requested_start_at, a.id
  loop
    v_key := 'appointment:' || v_appointment.id::text
      || ':reminder-6h:' || extract(epoch from v_appointment.requested_start_at)::bigint::text;
    v_payload := jsonb_build_object(
      'appointment_id', v_appointment.id,
      'confirmed_start_at', v_appointment.requested_start_at,
      'confirmed_end_at', v_appointment.requested_end_at,
      'location_type', v_appointment.location_type
    );
    v_inserted := app_private.cbbs_enqueue_appointment_customer_message(
      v_appointment.customer_id,
      'appointment.reminder_6h',
      v_key,
      v_payload
    );
    v_total := v_total + v_inserted;
  end loop;

  return v_total;
end;
$cbbs_enqueue_due_appointment_reminders$;

revoke all on function public.cbbs_enqueue_due_appointment_reminders()
  from public, anon, authenticated;
grant execute on function public.cbbs_enqueue_due_appointment_reminders()
  to service_role;

comment on function public.cbbs_enqueue_due_appointment_reminders() is
  'Service-role-only enqueue operation. Run on a five-minute schedule; the due window spans five minutes either side of six hours and the per-appointment/time idempotency key prevents duplicates. This function queues only and does not send messages.';

comment on function app_private.cbbs_appointment_notification_events() is
  'Creates idempotent transactional owner/customer outbox events for appointment requests, confirmations and declines. WhatsApp requires the existing explicit transactional consent timestamp.';
comment on function app_private.cbbs_appointment_reschedule_notification_events() is
  'Creates idempotent owner/customer outbox events for customer reschedule requests and owner decisions.';

commit;
