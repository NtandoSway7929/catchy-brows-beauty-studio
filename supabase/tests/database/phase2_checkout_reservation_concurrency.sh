#!/usr/bin/env bash
set -euo pipefail

# Genuine two-session PostgreSQL 17 concurrency test for cbbs_reserve_payment_checkout_attempt.
# Both sessions simultaneously attempt to reserve the full R1,000 balance of one obligation
# using distinct attempt references. Exactly ONE must succeed and ONE must be rejected.

OBLIGATION_ID=$(psql -v ON_ERROR_STOP=1 -At <<'SQL'
with cust as (
  insert into public.customers(full_name, email)
  values ('Concurrency Reserve Customer', 'conc-reserve@example.invalid')
  returning id
),
prog as (
  insert into public.training_programmes(slug, name, fee_amount, is_published, is_active)
  values ('conc-reserve-prog', 'Conc Reserve Prog', 1000.00, true, true)
  returning id
),
sess as (
  insert into public.training_sessions(programme_id, session_name, scheduled_date, capacity, fee_amount, status)
  select prog.id, 'Conc Session', current_date + 30, 5, 1000.00, 'scheduled' from prog
  returning id
),
enrol as (
  insert into public.training_enrolments(session_id, customer_id, status, payment_deadline_at)
  select sess.id, cust.id, 'confirmed', clock_timestamp() + interval '7 days' from sess, cust
  returning id
),
ob as (
  insert into public.payment_obligations(training_enrolment_id, obligation_type, description, required_amount)
  select enrol.id, 'training', 'Concurrency Obligation', 1000.00 from enrol
  returning id
)
select id from ob;
SQL
)

OUT1=$(mktemp)
OUT2=$(mktemp)
trap 'rm -f "$OUT1" "$OUT2" "${OUT1}.rc" "${OUT2}.rc"' EXIT

(set +e; psql -v ON_ERROR_STOP=1 -c "select public.cbbs_reserve_payment_checkout_attempt('${OBLIGATION_ID}'::uuid, 'yoco', 1000.00, 'cbbs-conc-race-1');" >"$OUT1" 2>&1; echo $? >"${OUT1}.rc") &
PID1=$!
(set +e; psql -v ON_ERROR_STOP=1 -c "select public.cbbs_reserve_payment_checkout_attempt('${OBLIGATION_ID}'::uuid, 'yoco', 1000.00, 'cbbs-conc-race-2');" >"$OUT2" 2>&1; echo $? >"${OUT2}.rc") &
PID2=$!

wait "$PID1" "$PID2"
RC1=$(cat "${OUT1}.rc")
RC2=$(cat "${OUT2}.rc")
rm -f "${OUT1}.rc" "${OUT2}.rc"

COUNT=$(psql -v ON_ERROR_STOP=1 -At -c "select count(*) from public.payment_checkout_attempts where payment_obligation_id = '${OBLIGATION_ID}'::uuid and status = 'created';")

if [[ "$COUNT" != "1" ]]; then
  echo "Expected exactly 1 reserved attempt under concurrency, got $COUNT (RC1=$RC1, RC2=$RC2)" >&2
  cat "$OUT1" >&2
  cat "$OUT2" >&2
  exit 1
fi

if ! { [[ "$RC1" == "0" && "$RC2" != "0" ]] || [[ "$RC1" != "0" && "$RC2" == "0" ]]; }; then
  echo "Expected exactly one success and one rejection, got RC1=$RC1 RC2=$RC2" >&2
  exit 1
fi

echo "Concurrent checkout reservation race passed: exactly 1 reservation succeeded, 1 rejected."
