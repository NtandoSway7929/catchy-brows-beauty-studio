-- Brevo delivery reconciliation, idempotency and privilege boundary tests.
-- Run as postgres after all CBBS migrations.

begin;

do $$
declare
  v_email_id uuid := gen_random_uuid();
  v_whatsapp_id uuid := gen_random_uuid();
  v_recorded boolean;
  v_events integer;
  v_first_time timestamptz := clock_timestamp();
begin
  insert into public.notification_outbox(
    id, idempotency_key, event_type, recipient_email, channel, purpose, payload
  ) values (
    v_email_id, 'brevo-email-' || v_email_id::text, 'appointment.confirmed',
    'customer@example.invalid', 'email', 'transactional', '{}'::jsonb
  );

  insert into public.notification_outbox(
    id, idempotency_key, event_type, recipient_phone, channel, purpose, payload
  ) values (
    v_whatsapp_id, 'brevo-whatsapp-' || v_whatsapp_id::text,
    'appointment.confirmed', '+27820000000', 'whatsapp', 'transactional', '{}'::jsonb
  );

  v_recorded := public.cbbs_record_brevo_delivery_event(
    v_email_id, repeat('a',64), '201798300811.5787683@relay.domain.com',
    'delivered', v_first_time
  );
  if v_recorded is not true then
    raise exception 'New Brevo event was not recorded';
  end if;

  if (select status from public.notification_outbox where id=v_email_id) <> 'sent'
     or (select provider_delivery_status from public.notification_outbox where id=v_email_id) <> 'delivered'
     or (select sent_at from public.notification_outbox where id=v_email_id) is null
     or (select lease_token from public.notification_outbox where id=v_email_id) is not null then
    raise exception 'Brevo event did not reconcile outbox handoff and delivery state';
  end if;

  v_recorded := public.cbbs_record_brevo_delivery_event(
    v_email_id, repeat('a',64), '201798300811.5787683@relay.domain.com',
    'delivered', v_first_time
  );
  if v_recorded is not false then
    raise exception 'Duplicate Brevo event was recorded twice';
  end if;

  perform public.cbbs_record_brevo_delivery_event(
    v_email_id, repeat('b',64), '201798300811.5787683@relay.domain.com',
    'deferred', v_first_time - interval '1 minute'
  );
  if (select provider_delivery_status from public.notification_outbox where id=v_email_id) <> 'delivered' then
    raise exception 'An older webhook event regressed delivery status';
  end if;

  v_recorded := public.cbbs_record_brevo_delivery_event(
    v_whatsapp_id, repeat('c',64), '201798300811.5787683@relay.domain.com',
    'delivered', v_first_time
  );
  if v_recorded is not false then
    raise exception 'Email webhook event was incorrectly matched to a WhatsApp row';
  end if;

  select count(*) into v_events
  from public.notification_delivery_events
  where notification_id=v_email_id;
  if v_events <> 2 then
    raise exception 'The two distinct webhook events were not retained';
  end if;

  if has_function_privilege(
      'anon',
      'public.cbbs_record_brevo_delivery_event(uuid,text,text,text,timestamp with time zone)',
      'EXECUTE'
    )
    or has_function_privilege(
      'authenticated',
      'public.cbbs_record_brevo_delivery_event(uuid,text,text,text,timestamp with time zone)',
      'EXECUTE'
    ) then
    raise exception 'Webhook RPC must not be executable by API roles';
  end if;

  if has_table_privilege('anon','public.notification_delivery_events','SELECT')
     or not has_table_privilege('authenticated','public.notification_delivery_events','SELECT') then
    raise exception 'Delivery event table grants do not match owner-only RLS design';
  end if;

  begin
    perform public.cbbs_record_brevo_delivery_event(
      v_email_id, 'not-a-sha256-key', 'message@relay.domain.com', 'delivered', v_first_time
    );
    raise exception 'Malformed event key was accepted';
  exception when sqlstate '22023' then null;
  end;
end;
$$;

rollback;
