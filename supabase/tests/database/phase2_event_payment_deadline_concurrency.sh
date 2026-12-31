#!/usr/bin/env bash
set -euo pipefail

# Genuine two-session races for event-booking payment allocation versus the
# seven-day deadline worker. Both transaction orderings are exercised.

wait_for_activity() {
  local application_name="$1"
  local predicate="$2"
  local attempt
  for attempt in $(seq 1 300); do
    if PGAPPNAME=cbbs-event-race-poller psql -X -v ON_ERROR_STOP=1 -Atqc "
      select exists (
        select 1
        from pg_stat_activity
        where application_name = '$application_name'
          and $predicate
      )
    " | grep -qx t; then
      return 0
    fi
    sleep 0.1
  done
  echo "Timed out waiting for PostgreSQL activity: $application_name ($predicate)"
  return 1
}

create_fixture() {
  local suffix="$1"
  local customer enquiry quote booking obligation payment

  customer="$(psql -X -v ON_ERROR_STOP=1 -Atqc "
    insert into public.customers (full_name,email)
    values ('CI event race $suffix','event-race-$suffix@example.invalid')
    returning id
  ")"

  enquiry="$(psql -X -v ON_ERROR_STOP=1 -Atqc "
    insert into public.event_enquiries (customer_id,event_type,event_date,group_size)
    values ('$customer','CI event race $suffix',current_date + 80,1)
    returning id
  ")"

  quote="$(psql -X -v ON_ERROR_STOP=1 -Atqc "
    insert into public.event_quotes
      (enquiry_id,quote_reference,total_amount,deposit_percentage,status)
    values ('$enquiry','CI-EVENT-RACE-$suffix',100,30,'accepted')
    returning id
  ")"

  booking="$(psql -X -v ON_ERROR_STOP=1 -Atqc "
    insert into public.event_bookings
      (quote_id,customer_id,event_date,group_size,status,payment_deadline_at)
    values ('$quote','$customer',current_date + 80,1,'confirmed',
            clock_timestamp() - interval '1 hour')
    returning id
  ")"

  obligation="$(psql -X -v ON_ERROR_STOP=1 -Atqc "
    insert into public.payment_obligations
      (event_booking_id,obligation_type,description,required_amount,due_at)
    values ('$booking','event','Event race obligation $suffix',100,
            clock_timestamp() - interval '1 hour')
    returning id
  ")"

  payment="$(psql -X -v ON_ERROR_STOP=1 -Atqc "
    insert into public.payment_transactions
      (method,amount,status,provider_completed_at)
    values ('payfast',100,'succeeded',clock_timestamp() - interval '2 hours')
    returning id
  ")"

  printf '%s %s %s\n' "$booking" "$obligation" "$payment"
}

# Ordering 1: allocation locks the event booking first. The deadline worker
# must skip the locked booking, and the timely full allocation remains valid.
read -r booking_a obligation_a payment_a < <(create_fixture "allocation-wins")

(
  PGAPPNAME=cbbs-event-allocation-wins psql -X -v ON_ERROR_STOP=1 -c "
    begin;
    insert into public.payment_allocations
      (payment_transaction_id,payment_obligation_id,allocated_amount)
    values ('$payment_a','$obligation_a',100);
    select pg_sleep(4);
    commit;
  "
) >/tmp/cbbs-event-allocation-wins.log 2>&1 &
allocation_pid=$!

wait_for_activity "cbbs-event-allocation-wins" "state = 'active' and query ilike '%pg_sleep%'"

PGAPPNAME=cbbs-event-worker-after-allocation psql -X -v ON_ERROR_STOP=1 -Atqc \
  "select public.process_expired_payment_deadlines(100)" >/tmp/cbbs-event-worker-after-allocation.log

wait "$allocation_pid"

psql -X -v ON_ERROR_STOP=1 -Atqc "
  select status::text = 'confirmed'
    and exists (
      select 1 from public.payment_allocations
      where payment_transaction_id = '$payment_a'
        and payment_obligation_id = '$obligation_a'
        and allocated_amount = 100
    )
  from public.event_bookings
  where id = '$booking_a'
" | grep -qx t || {
  echo "Allocation-first race did not preserve the fully paid event booking"
  cat /tmp/cbbs-event-allocation-wins.log
  cat /tmp/cbbs-event-worker-after-allocation.log
  exit 1
}


# Ordering 2: the deadline worker locks and cancels the event booking first.
# The allocation session must visibly wait on that row, then be rejected after
# the worker commits. No allocation row may be left behind.
read -r booking_b obligation_b payment_b < <(create_fixture "worker-wins")

(
  PGAPPNAME=cbbs-event-worker-wins psql -X -v ON_ERROR_STOP=1 -c "
    begin;
    select public.process_expired_payment_deadlines(100);
    select pg_sleep(4);
    commit;
  "
) >/tmp/cbbs-event-worker-wins.log 2>&1 &
worker_pid=$!

wait_for_activity "cbbs-event-worker-wins" "state = 'active' and query ilike '%pg_sleep%'"

(
  PGAPPNAME=cbbs-event-late-allocation psql -X -v ON_ERROR_STOP=1 -c "
    insert into public.payment_allocations
      (payment_transaction_id,payment_obligation_id,allocated_amount)
    values ('$payment_b','$obligation_b',100)
  "
) >/tmp/cbbs-event-late-allocation.log 2>&1 &
late_allocation_pid=$!

wait_for_activity "cbbs-event-late-allocation" "wait_event_type = 'Lock' and state = 'active'"

wait "$worker_pid"

set +e
wait "$late_allocation_pid"
allocation_status=$?
set -e

if [[ "$allocation_status" -eq 0 ]]; then
  echo "Allocation unexpectedly succeeded after the deadline worker cancelled the event booking"
  cat /tmp/cbbs-event-late-allocation.log
  exit 1
fi

if ! grep -q "Payment cannot be allocated to an event booking that is not confirmed" /tmp/cbbs-event-late-allocation.log; then
  echo "Event allocation failed for an unexpected reason"
  cat /tmp/cbbs-event-late-allocation.log
  exit 1
fi

psql -X -v ON_ERROR_STOP=1 -Atqc "
  select status::text = 'cancelled'
    and not exists (
      select 1 from public.payment_allocations
      where payment_transaction_id = '$payment_b'
    )
  from public.event_bookings
  where id = '$booking_b'
" | grep -qx t || {
  echo "Worker-first race left an invalid event-booking or payment-allocation state"
  cat /tmp/cbbs-event-worker-wins.log
  exit 1
}

echo "CBBS two-session event payment allocation/deadline race tests passed"
