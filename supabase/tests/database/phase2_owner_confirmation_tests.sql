-- CI rerun after fixing the dollar-quote delimiter and PL/pgSQL variable qualification.
-- Owner-only appointment confirmation and training capacity tests.
-- Run as postgres after all migrations; request.jwt.claim.sub is the simulated Supabase identity.

do $$
<<test_block>>
declare
  owner_id uuid := '40000000-0000-4000-8000-000000000004';
  customer_id uuid;
  category_id uuid;
  service_id uuid;
  programme_id uuid;
  session_id uuid;
  appointment_id uuid;
  appointment_conflict_id uuid;
  enrolment_one uuid;
  enrolment_two uuid;
  enrolment_overflow uuid;
  start_at timestamptz;
  end_at timestamptz;
  confirmed_id uuid;
begin
  insert into auth.users (id, email) values (owner_id, 'confirmation-owner@example.invalid');
  insert into public.user_roles (user_id, role) values (owner_id, 'owner');

  insert into public.customers (full_name, email)
  values ('Confirmation Test Customer', 'confirmation@example.invalid')
  returning id into customer_id;

  select id into category_id from public.service_categories limit 1;
  insert into public.services (category_id, slug, name)
  values (category_id, 'ci-confirmation-service', 'CI Confirmation Service')
  returning id into service_id;

  start_at := (current_date + 10)::timestamp at time zone 'Africa/Johannesburg' + interval '10 hours';
  end_at := start_at + interval '1 hour';

  insert into public.appointments (customer_id, status, requested_start_at, requested_end_at)
  values (customer_id, 'requested', start_at, end_at)
  returning id into appointment_id;

  insert into public.appointment_items
    (appointment_id, service_id, service_name_snapshot, price_label_snapshot,
     minimum_amount_snapshot, maximum_amount_snapshot)
  values (appointment_id, service_id, 'CI Confirmation Service', 'R100', 100, 100);

  insert into public.appointments (customer_id, status, requested_start_at, requested_end_at)
  values (customer_id, 'requested', start_at + interval '30 minutes', end_at + interval '30 minutes')
  returning id into appointment_conflict_id;

  insert into public.appointment_items
    (appointment_id, service_id, service_name_snapshot, price_label_snapshot,
     minimum_amount_snapshot, maximum_amount_snapshot)
  values (appointment_conflict_id, service_id, 'CI Confirmation Service', 'R100', 100, 100);

  insert into public.training_programmes (slug, name, fee_amount)
  values ('ci-confirmation-training', 'CI Confirmation Training', 500)
  returning id into programme_id;

  insert into public.training_sessions
    (programme_id, scheduled_date, starts_at, ends_at, capacity, fee_amount)
  values (programme_id, current_date + 20,
          (current_date + 20)::timestamp at time zone 'Africa/Johannesburg' + interval '09 hours',
          (current_date + 20)::timestamp at time zone 'Africa/Johannesburg' + interval '13 hours',
          3, null)
  returning id into session_id;

  insert into public.training_enrolments (session_id, customer_id, seats_requested)
  values (session_id, customer_id, 2)
  returning id into enrolment_one;

  insert into public.training_enrolments (session_id, customer_id, seats_requested)
  values (session_id, customer_id, 1)
  returning id into enrolment_two;

  insert into public.training_enrolments (session_id, customer_id, seats_requested)
  values (session_id, customer_id, 1)
  returning id into enrolment_overflow;

  -- Non-owner must be rejected even though the function is SECURITY DEFINER.
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', '20000000-0000-4000-8000-000000000002', true);
  begin
    perform public.cbbs_owner_confirm_appointment(appointment_id);
    raise exception 'Non-owner unexpectedly confirmed appointment';
  exception when insufficient_privilege then
    null;
  end;
  reset role;

  set local role authenticated;
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  confirmed_id := public.cbbs_owner_confirm_appointment(appointment_id);
  if confirmed_id <> appointment_id then raise exception 'Appointment confirmation returned wrong id'; end if;

  begin
    perform public.cbbs_owner_confirm_appointment(appointment_conflict_id);
    raise exception 'Overlapping appointment unexpectedly confirmed';
  exception when exclusion_violation then
    null;
  end;

  perform public.cbbs_owner_confirm_training_enrolment(enrolment_one);
  perform public.cbbs_owner_confirm_training_enrolment(enrolment_two);

  begin
    perform public.cbbs_owner_confirm_training_enrolment(enrolment_overflow);
    raise exception 'Training capacity overbooking unexpectedly succeeded';
  exception when check_violation then
    null;
  end;
  reset role;

  if (select status from public.appointments where id = appointment_id) <> 'confirmed'
     or not exists (select 1 from public.calendar_allocations ca
                    where ca.appointment_id = test_block.appointment_id and ca.status = 'reserved') then
    raise exception 'Appointment confirmation did not reserve the calendar';
  end if;

  if (select payment_deadline_at from public.training_enrolments where id = enrolment_one)
     <> app_private.cbbs_final_payment_deadline(current_date + 20) then
    raise exception 'Training confirmation did not set the correct seven-day payment deadline';
  end if;

  if (select sum(units) from public.calendar_allocations
      where training_enrolment_id in (enrolment_one, enrolment_two) and status = 'reserved') <> 3 then
    raise exception 'Training seat allocations do not match confirmed seats';
  end if;

  if (select required_amount from public.payment_obligations
      where training_enrolment_id = enrolment_one) <> 1000
     or (select required_amount from public.payment_obligations
      where training_enrolment_id = enrolment_two) <> 500 then
    raise exception 'Training fee obligations do not match seat counts';
  end if;
end;
$$;

select 'CBBS owner confirmation and capacity tests passed' as result;
