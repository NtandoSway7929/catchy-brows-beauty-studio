#!/usr/bin/env bash
set -euo pipefail

# Genuine two-session races between calendar-block writes and booking confirmation.
psql_cmd=(psql -X -v ON_ERROR_STOP=1)
owner_id="50000000-0000-4000-8000-000000000005"
appointment_block_first="50000000-0000-4000-8000-000000000061"
appointment_booking_first="50000000-0000-4000-8000-000000000062"
block_first_id="50000000-0000-4000-8000-000000000063"
block_second_id="50000000-0000-4000-8000-000000000064"

"${psql_cmd[@]}" <<SQL
insert into auth.users (id,email) values ('${owner_id}','calendar-block-race-owner@example.invalid') on conflict (id) do nothing;
insert into public.user_roles (user_id,role) values ('${owner_id}','owner') on conflict (user_id) do update set role='owner';
insert into public.customers (full_name,email)
values ('Block race A','calendar-block-race-a@example.invalid'),('Block race B','calendar-block-race-b@example.invalid');
with c as (
  select id, row_number() over (order by created_at desc, id) as n
  from public.customers where email in ('calendar-block-race-a@example.invalid','calendar-block-race-b@example.invalid')
), category as (
  select id from public.service_categories order by sort_order limit 1
), svc as (
  insert into public.services (category_id,slug,name)
  select id,'ci-calendar-block-race','CI Calendar Block Race' from category returning id
), times as (
  select
    ((current_date + 18)::timestamp + time '23:30') at time zone 'Africa/Johannesburg' as a_start,
    ((current_date + 19)::timestamp + time '00:30') at time zone 'Africa/Johannesburg' as a_end,
    ((current_date + 20)::timestamp + time '23:30') at time zone 'Africa/Johannesburg' as b_start,
    ((current_date + 21)::timestamp + time '00:30') at time zone 'Africa/Johannesburg' as b_end
), appt as (
  insert into public.appointments (id,customer_id,status,requested_start_at,requested_end_at)
  select '${appointment_block_first}'::uuid,c.id,'requested'::public.cbbs_appointment_status,t.a_start,t.a_end from c cross join times t where c.n=1
  union all
  select '${appointment_booking_first}'::uuid,c.id,'requested'::public.cbbs_appointment_status,t.b_start,t.b_end from c cross join times t where c.n=2
  returning id
)
insert into public.appointment_items
  (appointment_id,service_id,service_name_snapshot,price_label_snapshot,minimum_amount_snapshot,maximum_amount_snapshot)
select a.id,s.id,'CI Calendar Block Race','R100',100,100 from appt a cross join svc s;
SQL

# Ordering 1: the active block obtains the shared interval locks first.
("${psql_cmd[@]}" -c "begin; select set_config('request.jwt.claim.sub','${owner_id}',true); insert into public.calendar_blocks (id,title,starts_at,ends_at) values ('${block_first_id}','CI block wins',((current_date + 18)::timestamp + time '23:45') at time zone 'Africa/Johannesburg',((current_date + 19)::timestamp + time '00:15') at time zone 'Africa/Johannesburg'); select pg_sleep(3); commit;" >/tmp/cbbs-calendar-block-first.log 2>&1) &
first_pid=$!
sleep 0.5
set +e
"${psql_cmd[@]}" -c "select set_config('request.jwt.claim.sub','${owner_id}',false); select public.cbbs_owner_confirm_appointment('${appointment_block_first}')" >/tmp/cbbs-calendar-confirm-after-block.log 2>&1
confirm_after_block_status=$?
set -e
wait "$first_pid"
if [[ "$confirm_after_block_status" -eq 0 ]] || ! grep -q "Requested time overlaps an owner calendar block" /tmp/cbbs-calendar-confirm-after-block.log; then
  echo "Booking confirmation did not reject the committed calendar block"
  cat /tmp/cbbs-calendar-confirm-after-block.log
  exit 1
fi

# Ordering 2: booking confirmation obtains the shared interval locks first.
("${psql_cmd[@]}" -c "begin; select set_config('request.jwt.claim.sub','${owner_id}',true); select public.cbbs_owner_confirm_appointment('${appointment_booking_first}'); select pg_sleep(3); commit;" >/tmp/cbbs-calendar-booking-first.log 2>&1) &
second_pid=$!
sleep 0.5
set +e
"${psql_cmd[@]}" -c "select set_config('request.jwt.claim.sub','${owner_id}',false); insert into public.calendar_blocks (id,title,starts_at,ends_at) values ('${block_second_id}','CI block loses',((current_date + 20)::timestamp + time '23:45') at time zone 'Africa/Johannesburg',((current_date + 21)::timestamp + time '00:15') at time zone 'Africa/Johannesburg')" >/tmp/cbbs-calendar-block-after-booking.log 2>&1
block_after_booking_status=$?
set -e
wait "$second_pid"
if [[ "$block_after_booking_status" -eq 0 ]] || ! grep -q "Calendar block overlaps an existing reserved booking" /tmp/cbbs-calendar-block-after-booking.log; then
  echo "Calendar block did not reject the committed booking allocation"
  cat /tmp/cbbs-calendar-block-after-booking.log
  exit 1
fi

psql_cmd_status=$("${psql_cmd[@]}" -Atqc "select status::text from public.appointments where id='${appointment_booking_first}'")
[[ "$psql_cmd_status" == "confirmed" ]] || { echo "Booking-first appointment was not confirmed"; exit 1; }
if "${psql_cmd[@]}" -Atqc "select count(*) from public.calendar_blocks where id in ('${block_first_id}','${block_second_id}')" | grep -qx 1; then
  echo "CBBS calendar-block/booking two-session race test passed"
else
  echo "Unexpected calendar block state after race tests"
  exit 1
fi
