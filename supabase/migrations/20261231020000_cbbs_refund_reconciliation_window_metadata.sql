-- CBBS Phase 2z++: Include payment and refund timestamps in cbbs_get_refund_for_reconciliation
-- so server-side Yoco List Refunds verification can scan the exact 31-day-bounded date windows
-- from the original payment through the current time without guessing.
--
-- Forward-only migration; does not alter any previously applied migration.

begin;

create or replace function public.cbbs_get_refund_for_reconciliation(p_refund_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_refund public.payment_refunds%rowtype;
  v_payment public.payment_transactions%rowtype;
begin
  if p_refund_id is null then
    raise exception using errcode = '22023', message = 'Refund ID is required';
  end if;

  select * into v_refund from public.payment_refunds where id = p_refund_id;
  if not found then
    raise exception using errcode = 'P0002', message = 'Refund record not found';
  end if;

  select * into v_payment from public.payment_transactions where id = v_refund.payment_transaction_id;

  return jsonb_build_object(
    'refund_id', v_refund.id,
    'payment_transaction_id', v_refund.payment_transaction_id,
    'provider_name', v_refund.provider_name,
    'provider_refund_reference', v_refund.provider_refund_reference,
    'original_payment_reference', v_payment.provider_transaction_reference,
    'original_payment_amount', v_payment.amount,
    'original_payment_created_at', v_payment.created_at,
    'original_payment_completed_at', v_payment.provider_completed_at,
    'cumulative_succeeded_refunds', app_private.cbbs_payment_refunded_total(v_payment.id, null),
    'refund_amount', v_refund.amount,
    'refund_created_at', v_refund.created_at,
    'currency', v_refund.currency,
    'status', v_refund.status,
    'reported_refundable_amount', v_refund.reported_refundable_amount
  );
end;
$$;

revoke all on function public.cbbs_get_refund_for_reconciliation(uuid) from public, anon, authenticated;
grant execute on function public.cbbs_get_refund_for_reconciliation(uuid) to service_role;

commit;
