-- Append-only evidence for direct-marketing choices.
-- This does not alter legacy customer flags or the notification outbox.
begin;

create table public.customer_consent_events (
  id bigint generated always as identity primary key,
  customer_id uuid not null references public.customers(id) on delete restrict,
  channel text not null check (channel in ('email','whatsapp')),
  purpose text not null default 'direct_marketing'
    check (purpose = 'direct_marketing'),
  decision text not null check (decision in ('granted','withdrawn')),
  notice_version text,
  source text not null check (source in (
    'customer_form',
    'customer_portal',
    'customer_email',
    'customer_whatsapp',
    'customer_phone',
    'in_person',
    'other_documented_source'
  )),
  recorded_by_user_id uuid references auth.users(id) on delete set null,
  recorded_at timestamptz not null default clock_timestamp(),
  constraint customer_consent_notice_version_valid check (
    notice_version is null
    or (char_length(notice_version) between 1 and 64
        and notice_version ~ '^[A-Za-z0-9._-]+$')
  ),
  constraint customer_consent_grant_requires_notice_version check (
    decision <> 'granted' or notice_version is not null
  )
);

create index customer_consent_events_customer_channel_idx
  on public.customer_consent_events(customer_id, channel, recorded_at desc, id desc);

alter table public.customer_consent_events enable row level security;
revoke all on table public.customer_consent_events from public, anon, authenticated;

create or replace function app_private.prevent_customer_consent_event_mutation()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
begin
  raise exception 'customer_consent_events is append-only';
end;
$$;
revoke all on function app_private.prevent_customer_consent_event_mutation()
  from public, anon, authenticated;

create trigger trg_customer_consent_events_append_only
  before update or delete on public.customer_consent_events
  for each row execute function app_private.prevent_customer_consent_event_mutation();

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

  -- Store a minimal operational audit event in the same transaction. No
  -- contact value, message content or Auth identifier is copied to JSON.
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

  return query
  select v_event.id, v_event.channel, v_event.purpose, v_event.decision,
         v_event.notice_version, v_event.source, v_event.recorded_at;
end;
$$;

create or replace function public.cbbs_owner_customer_consent_history(
  p_customer_id uuid,
  p_limit integer default 50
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
stable
security definer
set search_path = pg_catalog
as $$
declare
  v_limit integer := coalesce(p_limit, 50);
begin
  if not app_private.is_owner() then
    raise exception using errcode = '42501', message = 'Owner access required';
  end if;
  if p_customer_id is null then
    raise exception using errcode = '22023', message = 'A customer record is required';
  end if;
  if v_limit < 1 or v_limit > 100 then
    raise exception using errcode = '22023', message = 'Customer consent history limit must be between 1 and 100';
  end if;
  if not exists (select 1 from public.customers c where c.id = p_customer_id) then
    raise exception using errcode = 'P0002', message = 'Customer record not found';
  end if;

  return query
  select e.id, e.channel, e.purpose, e.decision, e.notice_version, e.source, e.recorded_at
  from public.customer_consent_events e
  where e.customer_id = p_customer_id
  order by e.recorded_at desc, e.id desc
  limit v_limit;
end;
$$;

revoke all on function public.cbbs_owner_record_customer_marketing_consent(uuid,text,text,text,text)
  from public, anon;
revoke all on function public.cbbs_owner_customer_consent_history(uuid,integer)
  from public, anon;
grant execute on function public.cbbs_owner_record_customer_marketing_consent(uuid,text,text,text,text)
  to authenticated;
grant execute on function public.cbbs_owner_customer_consent_history(uuid,integer)
  to authenticated;

comment on table public.customer_consent_events is
  'Append-only, owner-recorded evidence of customer direct-marketing choices by channel; not itself a delivery suppression control.';
comment on function public.cbbs_owner_record_customer_marketing_consent(uuid,text,text,text,text) is
  'Owner-only append of a customer direct-marketing grant or withdrawal, with source, notice version and a minimal transactional audit event.';
comment on function public.cbbs_owner_customer_consent_history(uuid,integer) is
  'Owner-only, bounded consent evidence history; exposes no raw contact data or actor identifiers.';

commit;
