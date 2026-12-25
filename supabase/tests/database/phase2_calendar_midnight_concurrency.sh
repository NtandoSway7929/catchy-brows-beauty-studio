#!/usr/bin/env bash
set -euo pipefail

# Genuine two-session calendar race: overlapping bookings straddle Johannesburg midnight.
psql_cmd=(psql -X -v ON_ERROR_STOP=1)
owner_id="50000000-0000-4000-8000-000000000005"
appointment_a="50000000-0000-4000-8000-000000000051"
appointment_b="50000000-0000-4000-8000-000000000052"

"${psql_cmd[@]}" <<SQL
insert into auth.users (id,email) values ('${owner_id}','calendar-race-owner@example.invalid') on conflict (id) do nothing;
insert into public.user_roles (user_id,role) values ('${owner_id}','owner') on conflict (user_id) do update set role='owner';
insert into public.customers (full_name,email)
values ('Calendar race A','calendar-race-a@example.invalid'),('Calendar race B','calendar-race-b@example.invalid');
with c as (
  select id, row_number() over (order by created_at desc, id) as n
  from public.customers where email in ('calendar-race-a@example.invalid','calendar-race-b@example.invalid')
), service_category as (
  select id from public.service_categories order by sort_order limit 1
), svc as (
  insert into public.services (category_id,slug,name)
  select id,'ci-calendar-midnight-race','CI Calendar Midnight Race' from service_category returning id
), times as (
  select
    ((current_date + 15)::timestamp + time '23:30') at time zone 'Africa/Johannesburg' as a_start,
    ((current_date + 16)::timestamp + time '00:30') at time zone 'Africa/Johannesburg' as a_end,
    ((current_date + 16)::timestamp + time '00:00') at time zone 'Africa/Johannesburg' as b_start,
    ((current_date + 16)::timestamp + time '01:00') at time zone 'Africa/Johannesburg' as b_end
), appt as (
  insert into public.appointments (id,customer_id,status,requested_start_at,requested_end_at)
  select '${appointment_a}'::uuid, c.id, 'requested'::public.cbbs_appointment_status, t.a_start, t.a_end from c cross join times t where c.n=1
  union all
  select '${appointment_b}'::uuid, c.id, 'requested'::public.cbbs_appointment_status, t.b_start, t.b_end from c cross join times t where c.n=2
  returning id
)
insert into public.appointment_items
  (appointment_id,service_id,service_name_snapshot,price_label_snapshot,minimum_amount_snapshot,maximum_amount_snapshot)
select a.id, s.id, 'CI Calendar Midnight Race', 'R100', 100, 100 from appt a cross join svc s;
SQL

("${psql_cmd[@]}" -c "begin; select set_config('request.jwt.claim.sub','${owner_id}',true); select public.cbbs_owner_confirm_appointment('${appointment_a}'); select pg_sleep(3); commit;" >/tmp/cbbs-calendar-midnight-a.log 2>&1) &
first_pid=$!
sleep 0.5
set +e
"${psql_cmd[@]}" -c "select set_config('request.jwt.claim.sub','${owner_id}',false); select public.cbbs_owner_confirm_appointment('${appointment_b}')" >/tmp/cbbs-calendar-midnight-b.log 2>&1
second_status=$?
set -e
wait "$first_pid"

if [[ "$second_status" -eq 0 ]]; then
  echo "Overlapping cross-midnight appointment was unexpectedly confirmed"
  cat /tmp/cbbs-calendar-midnight-b.log
  exit 1
fi
if ! grep -q "Requested time is no longer available" /tmp/cbbs-calendar-midnight-b.log; then
  echo "Second confirmation failed for an unexpected reason"
  cat /tmp/cbbs-calendar-midnight-b.log
  exit 1
fi
("${psql_cmd[@]}" -Atqc "select status::text from public.appointments where id='${appointment_a}'" | grep -qx confirmed) || {
  echo "First appointment was not confirmed"; cat /tmp/cbbs-calendar-midnight-a.log; exit 1;
}
("${psql_cmd[@]}" -Atqc "select status::text from public.appointments where id='${appointment_b}'" | grep -qx requested) || {
  echo "Rejected second appointment changed state"; exit 1;
}
echo "CBBS cross-midnight two-session calendar locking test passed"
