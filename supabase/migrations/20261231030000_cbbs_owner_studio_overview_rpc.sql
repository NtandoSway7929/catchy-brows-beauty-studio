-- CBBS Studio Overview Dashboard: read-only, zero-PII owner aggregate RPC.
-- Computes attention queues, today's & upcoming operations (Africa/Johannesburg),
-- refund-aware financial totals (gross, successful refunds, net retained, outstanding,
-- and upcoming/overdue deadlines), and customer/loyalty activity directly in PostgreSQL.
--
-- Forward-only migration; does not alter any previously applied migration.

begin;

create or replace function public.cbbs_owner_studio_overview()
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_today_date date := (v_now at time zone 'Africa/Johannesburg')::date;
  v_today_start timestamptz := (v_today_date::timestamp at time zone 'Africa/Johannesburg');
  v_today_end timestamptz := ((v_today_date + 1)::timestamp at time zone 'Africa/Johannesburg');
  v_next_7d_end timestamptz := ((v_today_date + 8)::timestamp at time zone 'Africa/Johannesburg');

  -- Requires attention
  v_pending_appointments bigint := 0;
  v_pending_reschedules bigint := 0;
  v_pending_event_enquiries bigint := 0;
  v_accepted_event_quotes bigint := 0;
  v_pending_training_enquiries bigint := 0;
  v_pending_training_enrolments bigint := 0;
  v_pending_refund_reconciliations bigint := 0;
  v_unread_payment_alerts bigint := 0;
  v_unread_owner_alerts bigint := 0;

  -- Today's & upcoming operations
  v_confirmed_appointments_today bigint := 0;
  v_upcoming_appointments_7d bigint := 0;
  v_upcoming_training_sessions_30d bigint := 0;
  v_confirmed_training_enrolments_upcoming bigint := 0;
  v_upcoming_confirmed_events_30d bigint := 0;

  -- Financial overview (gross vs refunds vs net retained vs outstanding)
  v_gross_payments numeric(12,2) := 0;
  v_successful_refunds numeric(12,2) := 0;
  v_net_retained numeric(12,2) := 0;
  v_outstanding_total numeric(12,2) := 0;
  v_outstanding_count bigint := 0;
  v_deadlines_due_7d bigint := 0;
  v_deadlines_overdue bigint := 0;

  -- Customer & loyalty activity
  v_total_customers bigint := 0;
  v_active_customers bigint := 0;
  v_inactive_customers bigint := 0;
  v_new_customers_7d bigint := 0;
  v_new_customers_30d bigint := 0;
  v_active_loyalty_accounts bigint := 0;
  v_loyalty_earned_30d bigint := 0;
  v_loyalty_redeemed_30d bigint := 0;
  v_loyalty_expiring_30d bigint := 0;
begin
  if not app_private.is_owner() then
    raise exception using errcode = '42501', message = 'Owner access required';
  end if;

  -- 1. Requires attention
  select count(*)::bigint into v_pending_appointments
  from public.appointments a
  where a.status in ('requested', 'awaiting_review');

  select count(*)::bigint into v_pending_reschedules
  from public.appointment_reschedule_requests r
  where r.status = 'pending';

  select count(*)::bigint into v_pending_event_enquiries
  from public.event_enquiries ee
  where ee.status in ('submitted', 'under_review');

  select count(*)::bigint into v_accepted_event_quotes
  from public.event_quotes eq
  where eq.status = 'accepted'
    and not exists (
      select 1 from public.event_bookings eb where eb.quote_id = eq.id
    );

  select count(*)::bigint into v_pending_training_enquiries
  from public.training_enquiries teq
  where teq.status in ('submitted', 'under_review');

  select count(*)::bigint into v_pending_training_enrolments
  from public.training_enrolments te
  where te.status in ('requested', 'awaiting_review');

  select count(*)::bigint into v_pending_refund_reconciliations
  from public.payment_refunds pr
  where pr.status in ('pending_reconciliation', 'unresolved');

  select count(*)::bigint into v_unread_payment_alerts
  from public.notification_outbox n
  where n.channel = 'internal'
    and n.purpose = 'transactional'
    and n.owner_read_at is null
    and n.event_type like '%payment%';

  v_unread_owner_alerts := public.cbbs_owner_unread_notification_count();

  -- 2. Today's operations & upcoming schedule
  select count(*)::bigint into v_confirmed_appointments_today
  from public.appointments a
  where a.status = 'confirmed'
    and a.requested_start_at >= v_today_start
    and a.requested_start_at < v_today_end;

  select count(*)::bigint into v_upcoming_appointments_7d
  from public.appointments a
  where a.status = 'confirmed'
    and a.requested_start_at >= v_today_end
    and a.requested_start_at < v_next_7d_end;

  select count(*)::bigint into v_upcoming_training_sessions_30d
  from public.training_sessions ts
  where ts.status = 'scheduled'
    and ts.scheduled_date >= v_today_date
    and ts.scheduled_date <= (v_today_date + 30);

  select count(*)::bigint into v_confirmed_training_enrolments_upcoming
  from public.training_enrolments te
  join public.training_sessions ts on ts.id = te.session_id
  where te.status = 'confirmed'
    and ts.status = 'scheduled'
    and ts.scheduled_date >= v_today_date;

  select count(*)::bigint into v_upcoming_confirmed_events_30d
  from public.event_bookings eb
  where eb.status = 'confirmed'
    and eb.event_date >= v_today_date
    and eb.event_date <= (v_today_date + 30);

  -- 3. Financial overview (all database-computed; preserves partial/full refund accounting)
  select coalesce(sum(pt.amount), 0)::numeric(12,2) into v_gross_payments
  from public.payment_transactions pt
  where pt.status in ('succeeded', 'partially_refunded', 'refunded');

  select coalesce(sum(pr.amount), 0)::numeric(12,2) into v_successful_refunds
  from public.payment_refunds pr
  where pr.status = 'succeeded';

  select coalesce(sum(app_private.cbbs_payment_retained_amount(pt.id, null)), 0)::numeric(12,2)
    into v_net_retained
  from public.payment_transactions pt
  where pt.status in ('succeeded', 'partially_refunded', 'refunded');

  with active_obligations as (
    select
      po.id,
      po.required_amount,
      coalesce(te.payment_deadline_at, eb.payment_deadline_at, po.due_at) as effective_deadline,
      greatest(
        po.required_amount - coalesce((
          select sum(app_private.cbbs_allocation_net_amount(pa.id, null))
          from public.payment_allocations pa
          where pa.payment_obligation_id = po.id
        ), 0),
        0
      )::numeric(12,2) as outstanding_amount
    from public.payment_obligations po
    left join public.appointments a on a.id = po.appointment_id
    left join public.training_enrolments te on te.id = po.training_enrolment_id
    left join public.event_bookings eb on eb.id = po.event_booking_id
    where (
      (po.appointment_id is not null and a.status not in ('cancelled', 'declined'))
      or (po.training_enrolment_id is not null and te.status not in ('cancelled', 'declined'))
      or (po.event_booking_id is not null and eb.status <> 'cancelled')
    )
  )
  select
    coalesce(sum(ao.outstanding_amount), 0)::numeric(12,2),
    count(*) filter (where ao.outstanding_amount > 0)::bigint,
    count(*) filter (
      where ao.outstanding_amount > 0
        and ao.effective_deadline is not null
        and ao.effective_deadline >= v_now
        and ao.effective_deadline <= v_now + interval '7 days'
    )::bigint,
    count(*) filter (
      where ao.outstanding_amount > 0
        and ao.effective_deadline is not null
        and ao.effective_deadline < v_now
    )::bigint
  into v_outstanding_total, v_outstanding_count, v_deadlines_due_7d, v_deadlines_overdue
  from active_obligations ao;

  -- 4. Customer & loyalty activity
  select
    count(*) filter (where c.status <> 'archived')::bigint,
    count(*) filter (where c.status = 'active')::bigint,
    count(*) filter (where c.status = 'inactive')::bigint,
    count(*) filter (where c.created_at >= v_now - interval '7 days' and c.created_at <= v_now)::bigint,
    count(*) filter (where c.created_at >= v_now - interval '30 days' and c.created_at <= v_now)::bigint
  into v_total_customers, v_active_customers, v_inactive_customers, v_new_customers_7d, v_new_customers_30d
  from public.customers c;

  select count(*)::bigint into v_active_loyalty_accounts
  from public.loyalty_accounts la
  where la.status = 'active';

  select
    coalesce(sum(lt.points) filter (
      where lt.transaction_type = 'earn'
        and lt.created_at >= v_now - interval '30 days'
    ), 0)::bigint,
    coalesce(sum(abs(lt.points)) filter (
      where lt.transaction_type = 'redeem'
        and lt.created_at >= v_now - interval '30 days'
    ), 0)::bigint,
    coalesce(sum(lt.points) filter (
      where lt.transaction_type = 'earn'
        and lt.expired_by_transaction_id is null
        and lt.expires_at is not null
        and lt.expires_at >= v_now
        and lt.expires_at <= v_now + interval '30 days'
    ), 0)::bigint
  into v_loyalty_earned_30d, v_loyalty_redeemed_30d, v_loyalty_expiring_30d
  from public.loyalty_transactions lt;

  return jsonb_build_object(
    'generated_at', v_now,
    'business_date', v_today_date,
    'attention', jsonb_build_object(
      'pending_appointment_requests', v_pending_appointments,
      'pending_reschedule_requests', v_pending_reschedules,
      'pending_event_enquiries', v_pending_event_enquiries,
      'accepted_event_quotes_pending_confirmation', v_accepted_event_quotes,
      'pending_training_enquiries', v_pending_training_enquiries,
      'pending_training_enrolments', v_pending_training_enrolments,
      'pending_refund_reconciliations', v_pending_refund_reconciliations,
      'unread_payment_alerts', v_unread_payment_alerts,
      'unread_owner_alerts', v_unread_owner_alerts
    ),
    'operations', jsonb_build_object(
      'confirmed_appointments_today', v_confirmed_appointments_today,
      'upcoming_confirmed_appointments_7d', v_upcoming_appointments_7d,
      'upcoming_training_sessions_30d', v_upcoming_training_sessions_30d,
      'confirmed_training_enrolments_upcoming', v_confirmed_training_enrolments_upcoming,
      'upcoming_confirmed_events_30d', v_upcoming_confirmed_events_30d
    ),
    'financial', jsonb_build_object(
      'currency', 'ZAR',
      'gross_payments_received', v_gross_payments,
      'successful_refunds', v_successful_refunds,
      'net_retained_payments', v_net_retained,
      'outstanding_obligations_total', v_outstanding_total,
      'outstanding_obligations_count', v_outstanding_count,
      'deadlines_due_within_7d_count', v_deadlines_due_7d,
      'overdue_deadlines_count', v_deadlines_overdue
    ),
    'customers', jsonb_build_object(
      'total_customers', v_total_customers,
      'active_customers', v_active_customers,
      'inactive_customers', v_inactive_customers,
      'new_customers_last_7_days', v_new_customers_7d,
      'new_customers_last_30_days', v_new_customers_30d,
      'active_loyalty_accounts', v_active_loyalty_accounts,
      'loyalty_points_earned_30d', v_loyalty_earned_30d,
      'loyalty_points_redeemed_30d', v_loyalty_redeemed_30d,
      'loyalty_points_expiring_30d', v_loyalty_expiring_30d
    )
  );
end;
$$;

revoke all on function public.cbbs_owner_studio_overview() from public, anon;
grant execute on function public.cbbs_owner_studio_overview() to authenticated;

comment on function public.cbbs_owner_studio_overview() is
  'Read-only, zero-PII owner AAL2 aggregate overview across attention queues, today/upcoming operations, refund-aware financial totals, and customer/loyalty activity.';

commit;
