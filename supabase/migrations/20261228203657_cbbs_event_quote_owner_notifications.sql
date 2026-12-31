-- Keep quote acceptance and event confirmation alerts actionable in the owner inbox.
begin;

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
      when 'event.enquiry_submitted' then 'New event enquiry'
      when 'event.quote_accepted' then 'Customer accepted event quote'
      when 'event.quote_declined' then 'Customer declined event quote'
      when 'event.booking_confirmed' then 'Event booking confirmed'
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
      when 'event.enquiry_submitted' then 'A customer has submitted an event enquiry. Review the occasion, date, group size and requested services before deciding whether the studio can prepare a quote.'
      when 'event.quote_accepted' then 'The customer accepted the quote. This is not a confirmed booking; review availability, set the event time and confirm the booking in Event Enquiries.'
      when 'event.quote_declined' then 'The customer declined the quote. Review the response in Event Enquiries and decide whether to discuss alternatives or prepare a revised quote.'
      when 'event.booking_confirmed' then 'The owner confirmed the event booking. The calendar allocation is reserved and the full quoted amount is due by the seven-day final payment deadline.'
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



comment on function public.cbbs_owner_notification_inbox(integer, boolean) is
  'Owner-only notification projection. Adds event quote acceptance/decline and final booking confirmation labels while preserving daily/weekly summaries and payment alerts.';

commit;
