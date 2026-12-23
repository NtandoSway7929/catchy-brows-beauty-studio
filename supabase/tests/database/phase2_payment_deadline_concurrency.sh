#!/usr/bin/env bash
set -euo pipefail

# Genuine two-session race checks against disposable PostgreSQL.
# Requires psql and the PG* connection environment used by the GitHub workflow.

psql_cmd=(psql -X -v ON_ERROR_STOP=1)

create_fixture() {
  local suffix="$1"
  local customer programme session enrolment obligation payment
  customer="$("${psql_cmd[@]}" -Atqc "insert into public.customers (full_name,email) values ('CI concurrency ${suffix}','concurrency-${suffix}@example.invalid') returning id")"
  programme="$("${psql_cmd[@]}" -Atqc "insert into public.training_programmes (slug,name) values ('ci-concurrency-${suffix}','CI concurrency ${suffix}') returning id")"
  session="$("${psql_cmd[@]}" -Atqc "insert into public.training_sessions (programme_id,scheduled_date,starts_at,ends_at,capacity) values ('${programme}',current_date + 70,(current_date + 70)::timestamp at time zone 'Africa/Johannesburg',((current_date + 70)::timestamp + interval '2 hours') at time zone 'Africa/Johannesburg',5) returning id")"
  enrolment="$("${psql_cmd[@]}" -Atqc "insert into public.training_enrolments (session_id,customer_id,status,payment_deadline_at) values ('${session}','${customer}','confirmed',clock_timestamp() - interval '1 hour') returning id")"
  obligation="$("${psql_cmd[@]}" -Atqc "insert into public.payment_obligations (training_enrolment_id,obligation_type,description,required_amount) values ('${enrolment}','training','Concurrency obligation ${suffix}',100) returning id")"
  payment="$("${psql_cmd[@]}" -Atqc "insert into public.payment_transactions (method,amount,status,provider_completed_at) values ('payfast',100,'succeeded',clock_timestamp() - interval '2 hours') returning id")"
  printf '%s %s %s\n' "$enrolment" "$obligation" "$payment"
}

read -r enrolment_a obligation_a payment_a < <(create_fixture "allocation-wins")

# Session A inserts through the real trigger. The trigger locks the parent row;
# keep that transaction open while session B attempts expiry processing.
("${psql_cmd[@]}" -c "begin; insert into public.payment_allocations (payment_transaction_id,payment_obligation_id,allocated_amount) values ('${payment_a}','${obligation_a}',100); select pg_sleep(3); commit;" >/tmp/cbbs-allocation-wins.log 2>&1) &
allocation_pid=$!
sleep 0.5
worker_result="$("${psql_cmd[@]}" -Atqc "select public.process_expired_payment_deadlines(100)")"
wait "$allocation_pid"
if [[ "$worker_result" != "0" ]]; then
  echo "Expected deadline worker to skip the parent locked by allocation; got cancellation count $worker_result"
  cat /tmp/cbbs-allocation-wins.log
  exit 1
fi
("${psql_cmd[@]}" -Atqc "select status::text from public.training_enrolments where id='${enrolment_a}'" | grep -qx confirmed) || {
  echo "Allocation-first race did not preserve the fully paid enrolment"
  exit 1
}

read -r enrolment_b obligation_b payment_b < <(create_fixture "worker-wins")

# Session B executes the actual deadline worker and holds its transaction open
# after cancellation. Session A then attempts allocation and must block until
# B commits, after which the trigger must reject the cancelled parent.
("${psql_cmd[@]}" -c "begin; select public.process_expired_payment_deadlines(100); select pg_sleep(3); commit;" >/tmp/cbbs-worker-wins.log 2>&1) &
worker_pid=$!
sleep 0.5
set +e
"${psql_cmd[@]}" -c "insert into public.payment_allocations (payment_transaction_id,payment_obligation_id,allocated_amount) values ('${payment_b}','${obligation_b}',100)" >/tmp/cbbs-late-allocation.log 2>&1
allocation_status=$?
set -e
wait "$worker_pid"
if [[ "$allocation_status" -eq 0 ]]; then
  echo "Allocation unexpectedly succeeded after the deadline worker cancelled the enrolment"
  cat /tmp/cbbs-late-allocation.log
  exit 1
fi
("${psql_cmd[@]}" -Atqc "select status::text from public.training_enrolments where id='${enrolment_b}'" | grep -qx cancelled) || {
  echo "Worker-first race did not leave the enrolment cancelled"
  cat /tmp/cbbs-worker-wins.log
  exit 1
}
if "${psql_cmd[@]}" -Atqc "select exists(select 1 from public.payment_allocations where payment_transaction_id='${payment_b}')" | grep -qx t; then
  echo "Rejected allocation left a payment allocation row behind"
  exit 1
fi

echo "CBBS two-session payment allocation/deadline race tests passed"
