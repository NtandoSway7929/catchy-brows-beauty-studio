-- CBBS scheduled owner summaries and external delivery channel boundary.
-- Internal owner inbox items are not outbound email/WhatsApp notifications.
begin;

create or replace function public.cbbs_claim_notification_batch(
  p_batch_size integer default 25,
  p_lease_seconds integer default 120
)
returns table (
  notification_id uuid,
  lease_token uuid,
  event_type text,
  channel text,
  recipient_name text,
  recipient_email text,
  recipient_phone text,
  payload jsonb,
  attempt_number integer,
  lease_expires_at timestamptz
)
language plpgsql
security definer
set search_path = pg_catalog
as $$
begin
  if p_batch_size is null or p_batch_size < 1 or p_batch_size > 100 then
    raise exception using errcode = '22023', message = 'Batch size must be between 1 and 100';
  end if;
  if p_lease_seconds is null or p_lease_seconds < 30 or p_lease_seconds > 900 then
    raise exception using errcode = '22023', message = 'Lease duration must be between 30 and 900 seconds';
  end if;

  update public.notification_outbox n
  set status = 'cancelled',
      locked_at = null,
      lease_token = null,
      lease_expires_at = null,
      handoff_authorized_at = null,
      last_error_code = case
        when n.purpose = 'unclassified' then 'notification_purpose_unclassified'
        else 'marketing_permission_not_active'
      end
  where (
      n.status in ('pending','failed')
      or (n.status = 'processing' and n.lease_expires_at <= clock_timestamp())
    )
    and (
      n.purpose = 'unclassified'
      or (
        n.purpose = 'direct_marketing'
        and not app_private.cbbs_direct_marketing_delivery_allowed(
          n.customer_id, n.channel, n.recipient_email, n.recipient_phone
        )
      )
    );

  return query
  with candidates as (
    select n.id
    from public.notification_outbox n
    where (
      (n.status in ('pending','failed') and n.available_at <= clock_timestamp())
      or
      (n.status = 'processing' and n.lease_expires_at <= clock_timestamp())
    )
      and n.channel in ('email','whatsapp')
      and n.purpose in ('transactional','direct_marketing')
      and (
        n.purpose = 'transactional'
        or app_private.cbbs_direct_marketing_delivery_allowed(
          n.customer_id, n.channel, n.recipient_email, n.recipient_phone
        )
      )
    order by n.available_at, n.created_at, n.id
    for update skip locked
    limit p_batch_size
  ),
  claimed as (
    update public.notification_outbox n
    set status = 'processing',
        attempts = n.attempts + 1,
        locked_at = clock_timestamp(),
        lease_token = gen_random_uuid(),
        lease_expires_at = clock_timestamp() + make_interval(secs => p_lease_seconds),
        handoff_authorized_at = null,
        last_error_code = case
          when n.status = 'processing' then 'delivery_lease_expired'
          else n.last_error_code
        end
    from candidates c
    where n.id = c.id
    returning n.id, n.lease_token, n.event_type, n.channel,
      n.recipient_name, n.recipient_email, n.recipient_phone,
      n.payload, n.attempts, n.lease_expires_at, n.purpose
  )
  select claimed.id, claimed.lease_token, claimed.event_type, claimed.channel,
    case when claimed.purpose = 'direct_marketing' then null::text else claimed.recipient_name end,
    case when claimed.purpose = 'direct_marketing' then null::text else claimed.recipient_email end,
    case when claimed.purpose = 'direct_marketing' then null::text else claimed.recipient_phone end,
    case when claimed.purpose = 'direct_marketing' then null::jsonb else claimed.payload end,
    claimed.attempts, claimed.lease_expires_at
  from claimed;
end;
$$;

create or replace function public.cbbs_authorize_notification_send(
  p_notification_id uuid,
  p_lease_token uuid
)
returns table (
  authorized boolean,
  reason text,
  event_type text,
  channel text,
  recipient_name text,
  recipient_email text,
  recipient_phone text,
  payload jsonb
)
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_notification public.notification_outbox%rowtype;
  v_customer public.customers%rowtype;
  v_latest_decision text;
  v_reason text;
begin
  if p_notification_id is null or p_lease_token is null then
    return query select false, 'lease_not_current'::text,
      null::text, null::text, null::text, null::text, null::text, null::jsonb;
    return;
  end if;

  select * into v_notification
  from public.notification_outbox n
  where n.id = p_notification_id
  for update;

  if not found
     or v_notification.status <> 'processing'
     or v_notification.lease_token is distinct from p_lease_token
     or v_notification.lease_expires_at <= clock_timestamp() then
    return query select false, 'lease_not_current'::text,
      null::text, null::text, null::text, null::text, null::text, null::jsonb;
    return;
  end if;

  if v_notification.channel not in ('email','whatsapp') then
    v_reason := 'notification_channel_not_deliverable';
  elsif v_notification.purpose = 'transactional' then
    return query select true, 'transactional'::text,
      v_notification.event_type, v_notification.channel,
      v_notification.recipient_name, v_notification.recipient_email,
      v_notification.recipient_phone, v_notification.payload;
    return;
  end if;

  if v_notification.purpose <> 'direct_marketing' then
    v_reason := 'notification_purpose_unclassified';
  else
    select c.* into v_customer
    from public.customers c
    where c.id = v_notification.customer_id;

    if not found then
      v_reason := 'customer_unavailable';
    elsif v_customer.status <> 'active' then
      v_reason := 'customer_not_active';
    elsif v_notification.channel = 'email'
      and lower(btrim(coalesce(v_notification.recipient_email,'')))
          is distinct from lower(btrim(coalesce(v_customer.email,''))) then
      v_reason := 'recipient_changed';
    elsif v_notification.channel = 'whatsapp'
      and nullif(regexp_replace(coalesce(v_notification.recipient_phone,''), '[^0-9]', '', 'g'), '')
          is distinct from nullif(regexp_replace(coalesce(v_customer.phone,''), '[^0-9]', '', 'g'), '') then
      v_reason := 'recipient_changed';
    else
      select e.decision into v_latest_decision
      from public.customer_consent_events e
      where e.customer_id = v_notification.customer_id
        and e.channel = v_notification.channel
        and e.purpose = 'direct_marketing'
      order by e.recorded_at desc, e.id desc
      limit 1;

      if v_latest_decision is distinct from 'granted' then
        v_reason := 'consent_not_active';
      end if;
    end if;
  end if;

  if v_reason is not null then
    update public.notification_outbox n
    set status = 'cancelled',
        locked_at = null,
        lease_token = null,
        lease_expires_at = null,
        handoff_authorized_at = null,
        last_error_code = left(v_reason, 100)
    where n.id = p_notification_id
      and n.status = 'processing'
      and n.lease_token = p_lease_token;
    return query select false, v_reason,
      null::text, null::text, null::text, null::text, null::text, null::jsonb;
    return;
  end if;

  update public.notification_outbox n
  set handoff_authorized_at = coalesce(n.handoff_authorized_at, clock_timestamp())
  where n.id = p_notification_id
    and n.status = 'processing'
    and n.lease_token = p_lease_token;

  return query select true, 'consent_active'::text,
    v_notification.event_type, v_notification.channel,
    v_notification.recipient_name, v_notification.recipient_email,
    v_notification.recipient_phone, v_notification.payload;
end;
$$;

create or replace function public.cbbs_enqueue_owner_operational_summary(p_period text)
returns jsonb
language plpgsql
security invoker
set search_path = pg_catalog
as $cbbs_enqueue_owner_operational_summary$
declare
  v_local_now timestamp without time zone := timezone('Africa/Johannesburg', clock_timestamp());
  v_window_start_local timestamp without time zone;
  v_window_start timestamptz;
  v_window_end timestamptz;
  v_summary jsonb;
  v_inserted integer := 0;
  v_period_start_label text;
  v_period_end_label text;
begin
  if p_period is null or p_period not in ('daily','weekly') then
    raise exception using errcode = '22023',
      message = 'Summary period must be daily or weekly';
  end if;

  v_window_start_local := case
    when p_period = 'daily' then date_trunc('day', v_local_now)
    else date_trunc('week', v_local_now)
  end;
  v_window_start := v_window_start_local at time zone 'Africa/Johannesburg';
  v_window_end := v_local_now at time zone 'Africa/Johannesburg';
  v_period_start_label := to_char(v_window_start_local::date, 'YYYY-MM-DD');
  v_period_end_label := to_char(v_local_now, 'YYYY-MM-DD HH24:MI');

  v_summary := jsonb_build_object(
    'period', p_period,
    'period_start_local', v_period_start_label,
    'period_end_local', v_period_end_label,
    'appointments_created', (
      select count(*)::bigint from public.appointments a
      where a.created_at >= v_window_start and a.created_at < v_window_end
    ),
    'reschedule_requests_created', (
      select count(*)::bigint from public.appointment_reschedule_requests r
      where r.created_at >= v_window_start and r.created_at < v_window_end
    ),
    'new_customer_records', (
      select count(*)::bigint from public.customers c
      where c.created_at >= v_window_start and c.created_at < v_window_end
    ),
    'training_enrolments_received', (
      select count(*)::bigint from public.training_enrolments e
      where e.created_at >= v_window_start and e.created_at < v_window_end
    ),
    'event_enquiries_received', (
      select count(*)::bigint from public.event_enquiries e
      where e.created_at >= v_window_start and e.created_at < v_window_end
    ),
    'pending_appointment_requests', (
      select count(*)::bigint from public.appointments a
      where a.status::text in ('requested','awaiting_review')
    ),
    'pending_reschedule_requests', (
      select count(*)::bigint from public.appointment_reschedule_requests r
      where r.status = 'pending'
    ),
    'pending_training_enrolments', (
      select count(*)::bigint from public.training_enrolments e
      where e.status::text in ('requested','awaiting_review')
    ),
    'pending_event_enquiries', (
      select count(*)::bigint from public.event_enquiries e
      where e.status in ('submitted','under_review')
    ),
    'upcoming_confirmed_appointments_7d', (
      select count(*)::bigint from public.appointments a
      where a.status::text = 'confirmed'
        and a.requested_start_at >= v_window_end
        and a.requested_start_at < v_window_end + interval '7 days'
    ),
    'upcoming_confirmed_training_seats_7d', (
      select coalesce(sum(e.seats_requested),0)::bigint
      from public.training_enrolments e
      join public.training_sessions s on s.id = e.session_id
      where e.status::text = 'confirmed'
        and s.scheduled_date >= v_local_now::date
        and s.scheduled_date < v_local_now::date + 7
    ),
    'upcoming_confirmed_event_bookings_7d', (
      select count(*)::bigint from public.event_bookings b
      where b.status::text = 'confirmed'
        and b.event_date >= v_local_now::date
        and b.event_date < v_local_now::date + 7
    ),
    'unread_payment_alerts', (
      select count(*)::bigint from public.notification_outbox n
      where n.channel = 'internal'
        and n.purpose = 'transactional'
        and n.owner_read_at is null
        and n.event_type like '%payment%'
    ),
    'unread_owner_alerts', (
      select count(*)::bigint from public.notification_outbox n
      where n.channel = 'internal'
        and n.purpose = 'transactional'
        and n.owner_read_at is null
    )
  );

  insert into public.notification_outbox(
    idempotency_key, event_type, recipient_name, channel, payload, purpose
  ) values (
    'owner-summary:' || p_period || ':' || v_period_start_label,
    case when p_period = 'daily' then 'studio.daily_summary' else 'studio.weekly_summary' end,
    'CBBS owner',
    'internal',
    v_summary,
    'transactional'
  ) on conflict (idempotency_key) do nothing;

  get diagnostics v_inserted = row_count;

  return jsonb_build_object(
    'period', p_period,
    'period_start_local', v_period_start_label,
    'generated_at_local', v_period_end_label,
    'created', v_inserted = 1
  );
end;
$cbbs_enqueue_owner_operational_summary$;

revoke all on function public.cbbs_enqueue_owner_operational_summary(text)
  from public, anon, authenticated;
grant execute on function public.cbbs_enqueue_owner_operational_summary(text)
  to service_role;

-- This table was created after the initial service_role all-table grants.
-- The invoker scheduler needs aggregate-only reads from this one operational queue.
grant select on public.appointment_reschedule_requests to service_role;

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
      when 'studio.daily_summary' then 'Daily studio summary'
      when 'studio.weekly_summary' then 'Weekly studio summary'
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
      when 'appointment.reschedule_requested' then 'A customer has requested a different appointment time. The original confirmed booking remains in place until the owner approves the change.'
      when 'training.enrolment_requested' then 'A customer has requested a place on a training session. Review the programme, session and available capacity in Training Management before confirming or declining.'
      when 'training.enrolment_confirmed' then 'A training enrolment was confirmed. Check the seven-day final payment deadline and payment obligation in Training Management if follow-up is required.'
      when 'training.enrolment_declined' then 'A training enrolment request was declined. The decision is recorded in Training Management.'
      when 'studio.daily_summary' then format(
        'Window %s to %s SAST. Received: %s appointments, %s reschedule requests, %s new customer records, %s training enrolments and %s event enquiries. Open now: %s appointment requests, %s reschedule requests, %s training enrolments and %s event enquiries. Coming up in seven days: %s appointments, %s training seats and %s event bookings. Unread: %s payment alerts and %s owner alerts.',
        coalesce(n.payload->>'period_start_local','unknown'),
        coalesce(n.payload->>'period_end_local','unknown'),
        coalesce(n.payload->>'appointments_created','0'),
        coalesce(n.payload->>'reschedule_requests_created','0'),
        coalesce(n.payload->>'new_customer_records','0'),
        coalesce(n.payload->>'training_enrolments_received','0'),
        coalesce(n.payload->>'event_enquiries_received','0'),
        coalesce(n.payload->>'pending_appointment_requests','0'),
        coalesce(n.payload->>'pending_reschedule_requests','0'),
        coalesce(n.payload->>'pending_training_enrolments','0'),
        coalesce(n.payload->>'pending_event_enquiries','0'),
        coalesce(n.payload->>'upcoming_confirmed_appointments_7d','0'),
        coalesce(n.payload->>'upcoming_confirmed_training_seats_7d','0'),
        coalesce(n.payload->>'upcoming_confirmed_event_bookings_7d','0'),
        coalesce(n.payload->>'unread_payment_alerts','0'),
        coalesce(n.payload->>'unread_owner_alerts','0')
      )
      when 'studio.weekly_summary' then format(
        'Window %s to %s SAST. Received: %s appointments, %s reschedule requests, %s new customer records, %s training enrolments and %s event enquiries. Open now: %s appointment requests, %s reschedule requests, %s training enrolments and %s event enquiries. Coming up in seven days: %s appointments, %s training seats and %s event bookings. Unread: %s payment alerts and %s owner alerts.',
        coalesce(n.payload->>'period_start_local','unknown'),
        coalesce(n.payload->>'period_end_local','unknown'),
        coalesce(n.payload->>'appointments_created','0'),
        coalesce(n.payload->>'reschedule_requests_created','0'),
        coalesce(n.payload->>'new_customer_records','0'),
        coalesce(n.payload->>'training_enrolments_received','0'),
        coalesce(n.payload->>'event_enquiries_received','0'),
        coalesce(n.payload->>'pending_appointment_requests','0'),
        coalesce(n.payload->>'pending_reschedule_requests','0'),
        coalesce(n.payload->>'pending_training_enrolments','0'),
        coalesce(n.payload->>'pending_event_enquiries','0'),
        coalesce(n.payload->>'upcoming_confirmed_appointments_7d','0'),
        coalesce(n.payload->>'upcoming_confirmed_training_seats_7d','0'),
        coalesce(n.payload->>'upcoming_confirmed_event_bookings_7d','0'),
        coalesce(n.payload->>'unread_payment_alerts','0'),
        coalesce(n.payload->>'unread_owner_alerts','0')
      )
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
      when n.event_type in ('studio.daily_summary','studio.weekly_summary')
        and coalesce(n.payload->>'unread_payment_alerts','0') ~ '^[0-9]+$'
        and (n.payload->>'unread_payment_alerts')::bigint > 0 then 'warning'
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

comment on function public.cbbs_enqueue_owner_operational_summary(text) is
  'Service-role-only, idempotent in-app daily and weekly CBBS owner summaries. Uses Johannesburg local day/week boundaries and returns aggregate counts only.';
comment on function public.cbbs_claim_notification_batch(integer,integer) is
  'External delivery claims only. Internal owner inbox notifications are never leased to email/WhatsApp delivery workers.';
comment on function public.cbbs_authorize_notification_send(uuid,uuid) is
  'Final pre-send check; internal owner inbox notifications are not deliverable to external channels.';

commit;
