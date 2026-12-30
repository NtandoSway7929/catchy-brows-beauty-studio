-- Apply direct-marketing consent at outbox claim and pre-provider handoff.
-- Transactional notifications retain their existing behavior. New outbox rows
-- must explicitly classify their purpose; unclassified rows fail closed.
begin;

alter table public.notification_outbox
  add column customer_id uuid references public.customers(id) on delete restrict,
  add column purpose text not null default 'transactional',
  add column handoff_authorized_at timestamptz;

alter table public.notification_outbox
  add constraint notification_outbox_purpose_check
    check (purpose in ('transactional','direct_marketing','unclassified')),
  add constraint notification_outbox_marketing_recipient_check
    check (
      purpose <> 'direct_marketing'
      or (
        customer_id is not null
        and (
          (channel = 'email' and nullif(btrim(coalesce(recipient_email,'')), '') is not null)
          or
          (channel = 'whatsapp' and nullif(regexp_replace(coalesce(recipient_phone,''), '[^0-9]', '', 'g'), '') is not null)
        )
      )
    ),
  add constraint notification_outbox_handoff_authorized_state_check
    check (handoff_authorized_at is null or status = 'processing');

-- Rows which existed before purpose classification were created under the
-- transactional outbox contract. New rows default to unclassified and cannot
-- be dispatched until their producer explicitly sets a purpose.
alter table public.notification_outbox
  alter column purpose set default 'unclassified';

-- Existing database notification producers are explicitly transactional events.
-- The allowlist preserves those established paths while every new/unknown
-- event remains unclassified and is blocked from dispatch by the claim routine.
create or replace function app_private.cbbs_classify_legacy_notification_purpose()
returns trigger
language plpgsql
set search_path = pg_catalog
as $cbbs_classify_purpose$
begin
  if new.purpose = 'unclassified'
     and new.event_type = any(array[
       'training.payment_obligation_missing',
       'training.payment_deadline_cancelled',
       'event.payment_obligation_missing',
       'event.payment_deadline_cancelled',
       'training.payment_deadline_verification_required',
       'event.payment_deadline_verification_required',
       'payment.checkout_late_success_requires_owner_review'
     ]::text[]) then
    new.purpose := 'transactional';
  end if;
  return new;
end;
$cbbs_classify_purpose$;
revoke all on function app_private.cbbs_classify_legacy_notification_purpose()
  from public, anon, authenticated, service_role;

create trigger trg_notification_outbox_classify_purpose
  before insert on public.notification_outbox
  for each row execute function app_private.cbbs_classify_legacy_notification_purpose();

create index notification_outbox_customer_purpose_idx
  on public.notification_outbox(customer_id, purpose, channel, status)
  where purpose = 'direct_marketing';

create or replace function app_private.cbbs_direct_marketing_delivery_allowed(
  p_customer_id uuid,
  p_channel text,
  p_recipient_email text,
  p_recipient_phone text
)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog
as $$
  select exists (
    select 1
    from public.customers c
    where c.id = p_customer_id
      and c.status = 'active'
      and (
        (
          p_channel = 'email'
          and nullif(lower(btrim(coalesce(c.email,''))), '') is not null
          and nullif(lower(btrim(coalesce(c.email,''))), '')
              = nullif(lower(btrim(coalesce(p_recipient_email,''))), '')
        )
        or
        (
          p_channel = 'whatsapp'
          and nullif(regexp_replace(coalesce(c.phone,''), '[^0-9]', '', 'g'), '') is not null
          and nullif(regexp_replace(coalesce(c.phone,''), '[^0-9]', '', 'g'), '')
              = nullif(regexp_replace(coalesce(p_recipient_phone,''), '[^0-9]', '', 'g'), '')
        )
      )
      and coalesce((
        select e.decision = 'granted'
        from public.customer_consent_events e
        where e.customer_id = c.id
          and e.channel = p_channel
          and e.purpose = 'direct_marketing'
        order by e.recorded_at desc, e.id desc
        limit 1
      ), false)
  );
$$;
revoke all on function app_private.cbbs_direct_marketing_delivery_allowed(uuid,text,text,text)
  from public, anon, authenticated, service_role;

-- Keep transactional delivery unchanged; cancel marketing items with no current
-- channel-specific grant, a changed recipient, an inactive customer, or an
-- omitted/unclassified purpose before exposing them to a worker.
create or replace function public.cbbs_claim_notification_batch(
  p_batch_size integer default 25,
  p_lease_seconds integer default 120
)
returns table (
  notification_id uuid,
  lease_token uuid,
  event_type text,
  channel text,
  recipient_name text,
  recipient_email text,
  recipient_phone text,
  payload jsonb,
  attempt_number integer,
  lease_expires_at timestamptz
)
language plpgsql
security definer
set search_path = pg_catalog
as $$
begin
  if p_batch_size is null or p_batch_size < 1 or p_batch_size > 100 then
    raise exception using errcode = '22023', message = 'Batch size must be between 1 and 100';
  end if;
  if p_lease_seconds is null or p_lease_seconds < 30 or p_lease_seconds > 900 then
    raise exception using errcode = '22023', message = 'Lease duration must be between 30 and 900 seconds';
  end if;

  update public.notification_outbox n
  set status = 'cancelled',
      locked_at = null,
      lease_token = null,
      lease_expires_at = null,
      handoff_authorized_at = null,
      last_error_code = case
        when n.purpose = 'unclassified' then 'notification_purpose_unclassified'
        else 'marketing_permission_not_active'
      end
  where (
      n.status in ('pending','failed')
      or (n.status = 'processing' and n.lease_expires_at <= clock_timestamp())
    )
    and (
      n.purpose = 'unclassified'
      or (
        n.purpose = 'direct_marketing'
        and not app_private.cbbs_direct_marketing_delivery_allowed(
          n.customer_id, n.channel, n.recipient_email, n.recipient_phone
        )
      )
    );

  return query
  with candidates as (
    select n.id
    from public.notification_outbox n
    where (
      (n.status in ('pending','failed') and n.available_at <= clock_timestamp())
      or
      (n.status = 'processing' and n.lease_expires_at <= clock_timestamp())
    )
      and n.purpose in ('transactional','direct_marketing')
      and (
        n.purpose = 'transactional'
        or app_private.cbbs_direct_marketing_delivery_allowed(
          n.customer_id, n.channel, n.recipient_email, n.recipient_phone
        )
      )
    order by n.available_at, n.created_at, n.id
    for update skip locked
    limit p_batch_size
  ),
  claimed as (
    update public.notification_outbox n
    set status = 'processing',
        attempts = n.attempts + 1,
        locked_at = clock_timestamp(),
        lease_token = gen_random_uuid(),
        lease_expires_at = clock_timestamp() + make_interval(secs => p_lease_seconds),
        handoff_authorized_at = null,
        last_error_code = case
          when n.status = 'processing' then 'delivery_lease_expired'
          else n.last_error_code
        end
    from candidates c
    where n.id = c.id
    returning n.id, n.lease_token, n.event_type, n.channel,
      n.recipient_name, n.recipient_email, n.recipient_phone,
      n.payload, n.attempts, n.lease_expires_at, n.purpose
  )
  select claimed.id, claimed.lease_token, claimed.event_type, claimed.channel,
    case when claimed.purpose = 'direct_marketing' then null::text else claimed.recipient_name end,
    case when claimed.purpose = 'direct_marketing' then null::text else claimed.recipient_email end,
    case when claimed.purpose = 'direct_marketing' then null::text else claimed.recipient_phone end,
    case when claimed.purpose = 'direct_marketing' then null::jsonb else claimed.payload end,
    claimed.attempts, claimed.lease_expires_at
  from claimed;
end;
$$;

create or replace function public.cbbs_authorize_notification_send(
  p_notification_id uuid,
  p_lease_token uuid
)
returns table (
  authorized boolean,
  reason text,
  event_type text,
  channel text,
  recipient_name text,
  recipient_email text,
  recipient_phone text,
  payload jsonb
)
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_notification public.notification_outbox%rowtype;
  v_customer public.customers%rowtype;
  v_latest_decision text;
  v_reason text;
begin
  if p_notification_id is null or p_lease_token is null then
    return query select false, 'lease_not_current'::text,
      null::text, null::text, null::text, null::text, null::text, null::jsonb;
    return;
  end if;

  select * into v_notification
  from public.notification_outbox n
  where n.id = p_notification_id
  for update;

  if not found
     or v_notification.status <> 'processing'
     or v_notification.lease_token is distinct from p_lease_token
     or v_notification.lease_expires_at <= clock_timestamp() then
    return query select false, 'lease_not_current'::text,
      null::text, null::text, null::text, null::text, null::text, null::jsonb;
    return;
  end if;

  if v_notification.purpose = 'transactional' then
    return query select true, 'transactional'::text,
      v_notification.event_type, v_notification.channel,
      v_notification.recipient_name, v_notification.recipient_email,
      v_notification.recipient_phone, v_notification.payload;
    return;
  end if;

  if v_notification.purpose <> 'direct_marketing' then
    v_reason := 'notification_purpose_unclassified';
  else
    select c.* into v_customer
    from public.customers c
    where c.id = v_notification.customer_id;

    if not found then
      v_reason := 'customer_unavailable';
    elsif v_customer.status <> 'active' then
      v_reason := 'customer_not_active';
    elsif v_notification.channel = 'email'
      and lower(btrim(coalesce(v_notification.recipient_email,'')))
          is distinct from lower(btrim(coalesce(v_customer.email,''))) then
      v_reason := 'recipient_changed';
    elsif v_notification.channel = 'whatsapp'
      and nullif(regexp_replace(coalesce(v_notification.recipient_phone,''), '[^0-9]', '', 'g'), '')
          is distinct from nullif(regexp_replace(coalesce(v_customer.phone,''), '[^0-9]', '', 'g'), '') then
      v_reason := 'recipient_changed';
    else
      select e.decision into v_latest_decision
      from public.customer_consent_events e
      where e.customer_id = v_notification.customer_id
        and e.channel = v_notification.channel
        and e.purpose = 'direct_marketing'
      order by e.recorded_at desc, e.id desc
      limit 1;

      if v_latest_decision is distinct from 'granted' then
        v_reason := 'consent_not_active';
      end if;
    end if;
  end if;

  if v_reason is not null then
    update public.notification_outbox n
    set status = 'cancelled',
        locked_at = null,
        lease_token = null,
        lease_expires_at = null,
        handoff_authorized_at = null,
        last_error_code = left(v_reason, 100)
    where n.id = p_notification_id
      and n.status = 'processing'
      and n.lease_token = p_lease_token;
    return query select false, v_reason,
      null::text, null::text, null::text, null::text, null::text, null::jsonb;
    return;
  end if;

  update public.notification_outbox n
  set handoff_authorized_at = coalesce(n.handoff_authorized_at, clock_timestamp())
  where n.id = p_notification_id
    and n.status = 'processing'
    and n.lease_token = p_lease_token;

  return query select true, 'consent_active'::text,
    v_notification.event_type, v_notification.channel,
    v_notification.recipient_name, v_notification.recipient_email,
    v_notification.recipient_phone, v_notification.payload;
end;
$$;

create or replace function public.cbbs_complete_notification_attempt(
  p_notification_id uuid,
  p_lease_token uuid,
  p_outcome text,
  p_retry_at timestamptz default null,
  p_provider_reference text default null,
  p_error_code text default null
)
returns void
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_notification public.notification_outbox%rowtype;
begin
  if p_notification_id is null or p_lease_token is null then
    raise exception using errcode = '22023', message = 'Notification ID and lease token are required';
  end if;
  if p_outcome is null or p_outcome not in ('sent','failed') then
    raise exception using errcode = '22023', message = 'Outcome must be sent or failed';
  end if;
  if p_outcome = 'failed' and (p_retry_at is null or p_retry_at <= clock_timestamp()) then
    raise exception using errcode = '22023', message = 'Failed delivery requires a future retry time';
  end if;
  if p_outcome = 'sent' and p_retry_at is not null then
    raise exception using errcode = '22023', message = 'Successful delivery cannot have a retry time';
  end if;

  select * into v_notification
  from public.notification_outbox
  where id = p_notification_id
  for update;

  if not found
     or v_notification.status <> 'processing'
     or v_notification.lease_token is distinct from p_lease_token
     or v_notification.lease_expires_at <= clock_timestamp() then
    raise exception using errcode = '55000', message = 'Notification lease is missing, expired, or no longer owned';
  end if;
  if v_notification.purpose = 'direct_marketing'
     and v_notification.handoff_authorized_at is null then
    raise exception using errcode = '55000',
      message = 'Direct-marketing notification has not passed the pre-send consent check';
  end if;

  insert into public.notification_attempts(
    notification_id, outcome, provider_reference, error_code
  ) values (
    p_notification_id, p_outcome,
    nullif(left(coalesce(p_provider_reference,''), 200), ''),
    nullif(left(coalesce(p_error_code,''), 100), '')
  );

  update public.notification_outbox
  set status = p_outcome,
      available_at = case when p_outcome = 'failed' then p_retry_at else available_at end,
      sent_at = case when p_outcome = 'sent' then clock_timestamp() else null end,
      last_error_code = case when p_outcome = 'failed'
        then nullif(left(coalesce(p_error_code,''), 100), '')
        else null end,
      locked_at = null,
      lease_token = null,
      lease_expires_at = null,
      handoff_authorized_at = null
  where id = p_notification_id;
end;
$$;

-- A withdrawal atomically cancels queued/retry messages and claimed messages
-- which have not yet passed the mandatory pre-send authorization checkpoint.
create or replace function public.cbbs_owner_record_customer_marketing_consent(
  p_customer_id uuid,
  p_channel text,
  p_decision text,
  p_source text,
  p_notice_version text default null
)
returns table (
  event_id bigint,
  channel text,
  purpose text,
  decision text,
  notice_version text,
  source text,
  recorded_at timestamptz
)
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_customer public.customers%rowtype;
  v_channel text := lower(btrim(coalesce(p_channel, '')));
  v_decision text := lower(btrim(coalesce(p_decision, '')));
  v_source text := lower(btrim(coalesce(p_source, '')));
  v_notice_version text := nullif(btrim(coalesce(p_notice_version, '')), '');
  v_event public.customer_consent_events%rowtype;
begin
  if not app_private.is_owner() then
    raise exception using errcode = '42501', message = 'Owner access required';
  end if;
  if p_customer_id is null then
    raise exception using errcode = '22023', message = 'A customer record is required';
  end if;
  if v_channel not in ('email', 'whatsapp') then
    raise exception using errcode = '22023', message = 'Marketing channel must be email or whatsapp';
  end if;
  if v_decision not in ('granted', 'withdrawn') then
    raise exception using errcode = '22023', message = 'Decision must be granted or withdrawn';
  end if;
  if v_source not in (
    'customer_form','customer_portal','customer_email',
    'customer_whatsapp','customer_phone','in_person',
    'other_documented_source'
  ) then
    raise exception using errcode = '22023', message = 'Consent source is not supported';
  end if;
  if v_decision = 'granted' and (
    v_notice_version is null
    or char_length(v_notice_version) > 64
    or v_notice_version !~ '^[A-Za-z0-9._-]+$'
  ) then
    raise exception using errcode = '22023',
      message = 'A valid privacy notice version is required to record granted consent';
  end if;
  if v_notice_version is not null and (
    char_length(v_notice_version) > 64
    or v_notice_version !~ '^[A-Za-z0-9._-]+$'
  ) then
    raise exception using errcode = '22023', message = 'Privacy notice version format is invalid';
  end if;

  select c.* into v_customer
  from public.customers c
  where c.id = p_customer_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Customer record not found';
  end if;
  if v_channel = 'email' and nullif(btrim(coalesce(v_customer.email, '')), '') is null then
    raise exception using errcode = '22023', message = 'This customer has no email address for email marketing';
  end if;
  if v_channel = 'whatsapp' and nullif(regexp_replace(coalesce(v_customer.phone, ''), '[^0-9]', '', 'g'), '') is null then
    raise exception using errcode = '22023', message = 'This customer has no phone number for WhatsApp marketing';
  end if;

  insert into public.customer_consent_events(
    customer_id, channel, purpose, decision, notice_version, source, recorded_by_user_id
  ) values (
    p_customer_id, v_channel, 'direct_marketing', v_decision,
    v_notice_version, v_source, auth.uid()
  )
  returning * into v_event;

  insert into public.audit_events(actor_user_id, action, entity_type, entity_id, details)
  values (
    auth.uid(),
    'customer.marketing_consent_recorded',
    'customer',
    p_customer_id,
    jsonb_build_object(
      'channel', v_channel,
      'purpose', 'direct_marketing',
      'decision', v_decision,
      'notice_version', v_notice_version,
      'source', v_source
    )
  );

  if v_decision = 'withdrawn' then
    update public.notification_outbox n
    set status = 'cancelled',
        locked_at = null,
        lease_token = null,
        lease_expires_at = null,
        handoff_authorized_at = null,
        last_error_code = 'marketing_consent_withdrawn'
    where n.customer_id = p_customer_id
      and n.purpose = 'direct_marketing'
      and n.channel = v_channel
      and (
        n.status in ('pending','failed')
        or (n.status = 'processing' and n.handoff_authorized_at is null)
      );
  end if;

  return query
  select v_event.id, v_event.channel, v_event.purpose, v_event.decision,
         v_event.notice_version, v_event.source, v_event.recorded_at;
end;
$$;

revoke all on function public.cbbs_claim_notification_batch(integer,integer)
  from public, anon, authenticated;
revoke all on function public.cbbs_authorize_notification_send(uuid,uuid)
  from public, anon, authenticated;
revoke all on function public.cbbs_complete_notification_attempt(uuid,uuid,text,timestamp with time zone,text,text)
  from public, anon, authenticated;
revoke all on function public.cbbs_owner_record_customer_marketing_consent(uuid,text,text,text,text)
  from public, anon;
grant execute on function public.cbbs_claim_notification_batch(integer,integer) to service_role;
grant execute on function public.cbbs_authorize_notification_send(uuid,uuid) to service_role;
grant execute on function public.cbbs_complete_notification_attempt(uuid,uuid,text,timestamp with time zone,text,text)
  to service_role;
grant execute on function public.cbbs_owner_record_customer_marketing_consent(uuid,text,text,text,text)
  to authenticated;

comment on column public.notification_outbox.purpose is
  'Required message classification: existing rows were migrated as transactional; new inserts default to unclassified and are not dispatched until explicitly classified.';
comment on column public.notification_outbox.customer_id is
  'Required linkage for direct-marketing messages; used to enforce current customer contact and channel consent at claim and pre-send time.';
comment on column public.notification_outbox.handoff_authorized_at is
  'Timestamp of the mandatory final database consent checkpoint immediately before provider handoff; not a guarantee against a withdrawal racing with an external provider request.';
comment on function public.cbbs_authorize_notification_send(uuid,uuid) is
  'Service-role-only final pre-provider checkpoint. Marketing rows are cancelled unless customer is active, recipient snapshot is current, and latest channel-specific direct-marketing choice is granted.';
comment on function public.cbbs_claim_notification_batch(integer,integer) is
  'Service-role-only outbox claim. Direct marketing requires current channel-specific consent and matching active customer details; unclassified messages fail closed.';
comment on function public.cbbs_owner_record_customer_marketing_consent(uuid,text,text,text,text) is
  'Owner-only append of marketing consent evidence. Withdrawals atomically cancel queued/retry rows and claimed rows that have not passed the final pre-send checkpoint.';

commit;
