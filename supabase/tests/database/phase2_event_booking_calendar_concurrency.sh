#!/usr/bin/env bash
set -euo pipefail
owner_id="69000000-0000-4000-8000-000000000001"

psql -X -v ON_ERROR_STOP=1 <<SQL
insert into auth.users(id,email,email_confirmed_at)
values ('$owner_id','event-quote-calendar-race-owner@example.invalid',clock_timestamp())
on conflict (id) do nothing;
insert into public.user_roles(user_id,role)
values ('$owner_id','owner')
on conflict (user_id) do update set role='owner';
SQL

event_date="$(psql -X -Atqc "select (timezone('Africa/Johannesburg',clock_timestamp()))::date + 50")"
starts_at="$(psql -X -Atqc "select ((('$event_date'::date)::timestamp + time '10:00') at time zone 'Africa/Johannesburg')")"
ends_at="$(psql -X -Atqc "select ((('$event_date'::date)::timestamp + time '12:00') at time zone 'Africa/Johannesburg')")"

create_fixture() {
  local suffix="$1"
  local customer enquiry quote
  customer="$(psql -X -Atqc "
    insert into public.customers(full_name,email)
    values ('Event quote race $suffix','event-quote-race-$suffix@example.invalid')
    returning id
  ")"
  enquiry="$(psql -X -Atqc "
    insert into public.event_enquiries(customer_id,event_type,event_date,group_size,requested_services,status)
    values ('$customer','Event quote calendar race $suffix','$event_date',2,'[\"Professional makeup\"]'::jsonb,'accepted')
    returning id
  ")"
  quote="$(psql -X -Atqc "
    insert into public.event_quotes(
      enquiry_id,quote_reference,total_amount,deposit_percentage,valid_until,status,created_by,sent_at,accepted_at
    ) values (
      '$enquiry','CBBS-CALENDAR-RACE-$suffix',1000,25,
      app_private.cbbs_final_payment_deadline('$event_date'::date)-interval '1 day',
      'accepted','$owner_id',clock_timestamp(),clock_timestamp()
    )
    returning id
  ")"
  psql -X -v ON_ERROR_STOP=1 -c "
    insert into public.event_quote_items(quote_id,description,quantity,unit_amount)
    values ('$quote','Professional makeup',2,500)
  " >/dev/null
  printf '%s\n' "$quote"
}

quote_a="$(create_fixture first)"
quote_b="$(create_fixture second)"

(
  PGAPPNAME=cbbs-event-quote-race-first psql -X -v ON_ERROR_STOP=1 -c "
    begin;
    select set_config('request.jwt.claim.sub','$owner_id',true);
    set local role authenticated;
    select public.cbbs_owner_confirm_event_booking('$quote_a','$starts_at','$ends_at');
    select pg_sleep(4);
    commit;
  " >/tmp/cbbs-event-quote-race-first.log 2>&1
) &
first_pid=$!

sleep 0.5

(
  PGAPPNAME=cbbs-event-quote-race-second psql -X -v ON_ERROR_STOP=1 -c "
    select set_config('request.jwt.claim.sub','$owner_id',false);
    set role authenticated;
    select public.cbbs_owner_confirm_event_booking('$quote_b','$starts_at','$ends_at');
  " >/tmp/cbbs-event-quote-race-second.log 2>&1
) &
second_pid=$!

waiting=false
for attempt in $(seq 1 100); do
  if PGAPPNAME=cbbs-event-quote-race-poller psql -X -Atqc "
    select exists (
      select 1 from pg_stat_activity
      where application_name='cbbs-event-quote-race-second'
        and state='active' and wait_event_type='Lock'
    )
  " | grep -qx t; then
    waiting=true
    break
  fi
  sleep 0.1
done

if [[ "$waiting" != "true" ]]; then
  echo "Second owner confirmation did not wait for the shared calendar lock"
  cat /tmp/cbbs-event-quote-race-first.log
  cat /tmp/cbbs-event-quote-race-second.log
  exit 1
fi

wait "$first_pid"
set +e
wait "$second_pid"
second_status=$?
set -e

if [[ "$second_status" -eq 0 ]]; then
  echo "Two conflicting event quotes were both confirmed"
  cat /tmp/cbbs-event-quote-race-second.log
  exit 1
fi
if ! grep -q "Event time is no longer available" /tmp/cbbs-event-quote-race-second.log; then
  echo "Second confirmation failed for an unexpected reason"
  cat /tmp/cbbs-event-quote-race-second.log
  exit 1
fi

psql -X -v ON_ERROR_STOP=1 <<SQL
do \$\$
begin
  if (select count(*) from public.event_bookings where quote_id in ('$quote_a','$quote_b')) <> 1 then
    raise exception 'The calendar race did not leave exactly one confirmed event booking';
  end if;
  if (select count(*) from public.calendar_allocations ca
      join public.event_bookings eb on eb.id=ca.event_booking_id
      where eb.quote_id in ('$quote_a','$quote_b') and ca.status='reserved') <> 1 then
    raise exception 'The calendar race did not leave exactly one reserved event allocation';
  end if;
  if exists (select 1 from public.event_bookings where quote_id='$quote_b') then
    raise exception 'The losing event quote unexpectedly created a booking';
  end if;
end;
\$\$;
SQL

echo "CBBS two-session event quote calendar reservation race test passed"
