-- Expose only channel-level transactional message permissions to the owner event workspace.
-- Direct-marketing consent remains a separate purpose and is not used to authorise these service updates.
begin;

create or replace function public.cbbs_owner_event_enquiry_workspace(
  p_limit integer default 100
)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog
as $cbbs_owner_event_enquiry_workspace$
declare
  v_enquiries jsonb;
begin
  if not app_private.is_owner() then
    raise exception using errcode = '42501', message = 'Owner access required';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 100 then
    raise exception using errcode = '22023', message = 'Event enquiry limit must be between 1 and 100';
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'enquiry_id', e.id,
      'customer_name', c.full_name,
      'customer_email', c.email,
      'customer_phone', c.phone,
      'customer_email_transactional_enabled', c.email_transactional_enabled,
      'customer_whatsapp_transactional_enabled', c.whatsapp_transactional_consent_at is not null,
      'event_type', e.event_type,
      'event_date', e.event_date,
      'venue_name', e.venue_name,
      'venue_address', e.venue_address,
      'group_size', e.group_size,
      'preferred_completion_time', e.preferred_completion_time,
      'requested_services', e.requested_services,
      'customer_message', e.customer_message,
      'status', e.status,
      'owner_response', e.owner_response,
      'reviewed_at', e.reviewed_at,
      'declined_at', e.declined_at,
      'created_at', e.created_at,
      'updated_at', e.updated_at,
      'quotes', coalesce((
        select jsonb_agg(
          jsonb_build_object(
            'quote_id', q.id,
            'quote_reference', q.quote_reference,
            'total_amount', q.total_amount,
            'deposit_percentage', q.deposit_percentage,
            'deposit_amount', round(q.total_amount * q.deposit_percentage / 100, 2),
            'valid_until', q.valid_until,
            'terms', q.terms,
            'status', q.status,
            'sent_at', q.sent_at,
            'accepted_at', q.accepted_at,
            'declined_at', q.declined_at,
            'customer_response_note', q.customer_response_note,
            'has_active_acceptance_link', exists (
              select 1 from app_private.event_quote_acceptance_tokens t
              where t.quote_id = q.id
                and t.revoked_at is null
                and t.expires_at > clock_timestamp()
            ),
            'items', coalesce((
              select jsonb_agg(
                jsonb_build_object(
                  'description', i.description,
                  'quantity', i.quantity,
                  'unit_amount', i.unit_amount,
                  'line_total', i.line_total
                ) order by i.created_at, i.id
              )
              from public.event_quote_items i
              where i.quote_id = q.id
            ), '[]'::jsonb),
            'booking', (
              select jsonb_build_object(
                'booking_id', eb.id,
                'status', eb.status,
                'event_date', eb.event_date,
                'starts_at', eb.starts_at,
                'ends_at', eb.ends_at,
                'confirmed_at', eb.confirmed_at,
                'payment_deadline_at', eb.payment_deadline_at,
                'cancellation_reason', eb.cancellation_reason
              )
              from public.event_bookings eb
              where eb.quote_id = q.id
            )
          ) order by q.created_at desc, q.id desc
        )
        from (
          select * from public.event_quotes
          where enquiry_id = e.id
          order by created_at desc, id desc
          limit 10
        ) q
      ), '[]'::jsonb)
    ) order by e.created_at desc, e.id desc
  ), '[]'::jsonb)
  into v_enquiries
  from (
    select * from public.event_enquiries
    order by created_at desc, id desc
    limit p_limit
  ) e
  join public.customers c on c.id = e.customer_id;

  return jsonb_build_object('enquiries', v_enquiries);
end;
$cbbs_owner_event_enquiry_workspace$;

comment on function public.cbbs_owner_event_enquiry_workspace(integer) is
  'Owner-only event enquiry, quote and booking projection. Includes boolean transactional email/WhatsApp permission indicators for owner-prepared service messages; does not expose consent timestamps or direct-marketing choices.';

commit;
