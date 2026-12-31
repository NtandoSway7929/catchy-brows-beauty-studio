-- Internal owner notification for new event enquiries.
begin;

do $cbbs_event_enquiry_owner_notification_tests$
declare
  v_customer_id uuid := '67000000-0000-4000-8000-000000000010';
  v_enquiry_id uuid;
  v_count integer;
begin
  insert into public.customers(id,full_name,email)
  values(v_customer_id,'Event Inbox Test Customer','event-inbox@example.invalid');

  insert into public.event_enquiries(
    customer_id,event_type,event_date,group_size,requested_services,status,idempotency_key
  ) values (
    v_customer_id,'Event inbox test',
    timezone('Africa/Johannesburg',now())::date + 21,
    4,'["Professional makeup"]'::jsonb,'submitted',
    'event-inbox-trigger-test'
  ) returning id into v_enquiry_id;

  select count(*) into v_count
  from public.notification_outbox
  where idempotency_key='event-enquiry:' || v_enquiry_id::text || ':submitted:owner'
    and event_type='event.enquiry_submitted'
    and channel='internal'
    and purpose='transactional'
    and customer_id=v_customer_id;

  if v_count <> 1 then
    raise exception 'Expected exactly one internal owner notification, got %',v_count;
  end if;

  if exists (
    select 1 from public.notification_outbox
    where customer_id=v_customer_id
      and event_type='event.enquiry_submitted'
      and channel in ('email','whatsapp')
  ) then
    raise exception 'Event enquiry unexpectedly queued a customer message';
  end if;

  if (select payload from public.notification_outbox
      where idempotency_key='event-enquiry:' || v_enquiry_id::text || ':submitted:owner')
     <> jsonb_build_object(
       'event_enquiry_id',v_enquiry_id,
       'event_type','Event inbox test',
       'event_date',timezone('Africa/Johannesburg',now())::date + 21,
       'group_size',4
     ) then
    raise exception 'Owner notification payload is not the expected minimal event summary';
  end if;
end;
$cbbs_event_enquiry_owner_notification_tests$;

rollback;
select 'CBBS event enquiry owner notification tests passed' as result;
