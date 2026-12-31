-- Event quote lifecycle owner alerts are internal-only and receive actionable inbox copy.
begin;

do $cbbs_event_quote_notification_tests$
declare
  v_owner_id uuid := '68000000-0000-4000-8000-000000000001';
  v_customer_id uuid := '68000000-0000-4000-8000-000000000010';
  v_enquiry_id uuid;
  v_quote_id uuid;
  v_booking_id uuid;
  v_row record;
begin
  insert into auth.users(id,email,email_confirmed_at)
  values(v_owner_id,'event-quote-notification-owner@example.invalid',clock_timestamp());
  insert into public.user_roles(user_id,role) values(v_owner_id,'owner');
  insert into public.customers(id,full_name,email)
  values(v_customer_id,'Event Quote Notification Customer','quote-alert@example.invalid');

  insert into public.event_enquiries(customer_id,event_type,event_date,group_size,requested_services,status)
  values(v_customer_id,'Event quote notification test',timezone('Africa/Johannesburg',now())::date + 35,2,'["Makeup"]'::jsonb,'accepted')
  returning id into v_enquiry_id;

  insert into public.event_quotes(enquiry_id,quote_reference,total_amount,deposit_percentage,valid_until,status,created_by,sent_at,accepted_at)
  values(v_enquiry_id,'CBBS-EV-NOTIFICATION-TEST',1000,30,now()+interval '5 days','accepted',v_owner_id,now(),now())
  returning id into v_quote_id;

  insert into public.notification_outbox(idempotency_key,event_type,recipient_name,channel,payload,purpose)
  values
   ('event-quote:'||v_quote_id::text||':accepted:owner','event.quote_accepted','CBBS owner','internal',jsonb_build_object('quote_id',v_quote_id),'transactional'),
   ('event-quote:'||v_quote_id::text||':declined:owner','event.quote_declined','CBBS owner','internal',jsonb_build_object('quote_id',v_quote_id),'transactional');

  insert into public.event_bookings(quote_id,customer_id,event_date,starts_at,ends_at,group_size,payment_deadline_at)
  values(v_quote_id,v_customer_id,timezone('Africa/Johannesburg',now())::date+35,
         now()+interval '35 days',now()+interval '35 days 1 hour',2,
         app_private.cbbs_final_payment_deadline(timezone('Africa/Johannesburg',now())::date+35))
  returning id into v_booking_id;

  insert into public.notification_outbox(idempotency_key,event_type,recipient_name,channel,payload,purpose)
  values('event-booking:'||v_booking_id::text||':confirmed:owner','event.booking_confirmed','CBBS owner','internal',
         jsonb_build_object('event_booking_id',v_booking_id),'transactional');

  perform set_config('request.jwt.claim.sub',v_owner_id::text,true);
  set local role authenticated;

  select * into v_row
  from public.cbbs_owner_notification_inbox(50,false)
  where event_type='event.quote_accepted'
  order by created_at desc limit 1;
  if v_row.title <> 'Customer accepted event quote'
     or v_row.summary not like '%not a confirmed booking%' then
    raise exception 'Accepted quote notification is missing its owner confirmation warning';
  end if;

  select * into v_row
  from public.cbbs_owner_notification_inbox(50,false)
  where event_type='event.booking_confirmed'
  order by created_at desc limit 1;
  if v_row.title <> 'Event booking confirmed'
     or v_row.summary not like '%seven-day final payment deadline%' then
    raise exception 'Confirmed event booking notification is missing its payment deadline guidance';
  end if;

  -- Inspect the delivery table as the privileged test runner, not through
  -- the authenticated owner API role which is intentionally denied direct access.
  reset role;
  if exists(
    select 1 from public.notification_outbox
    where event_type in ('event.quote_accepted','event.quote_declined','event.booking_confirmed')
      and channel in ('email','whatsapp')
  ) then
    raise exception 'Event quote lifecycle unexpectedly queued an external customer message';
  end if;

end;
$cbbs_event_quote_notification_tests$;

rollback;
select 'CBBS event quote owner notification tests passed' as result;
