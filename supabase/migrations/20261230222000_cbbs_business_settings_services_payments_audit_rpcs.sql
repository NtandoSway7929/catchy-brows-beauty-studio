-- CBBS: business settings, services & pricing management, payment monitoring, manual payment recording, and audit log viewer RPCs.

begin;

create table public.business_settings (
  setting_key text primary key
    check (setting_key ~ '^[a-z0-9_]{2,80}$'),
  setting_value jsonb not null,
  description text,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.business_settings enable row level security;
revoke all on public.business_settings from public, anon, authenticated;
grant select, insert, update on public.business_settings to service_role;

create trigger trg_business_settings_updated_at
  before update on public.business_settings
  for each row execute function app_private.set_updated_at();

insert into public.business_settings(setting_key, setting_value, description) values
  ('business_timezone', '"Africa/Johannesburg"'::jsonb, 'Authoritative CBBS operating timezone'),
  ('booking_rules', '{"min_lead_time_hours": 24, "reminder_lead_time_hours": 6, "max_advance_days": null, "auto_confirm": false}'::jsonb, 'Appointment booking and reminder rules'),
  ('payment_rules', '{"training_event_deadline_days": 7, "grace_period_days": 0, "currency": "ZAR"}'::jsonb, 'Approved commercial payment deadline rules'),
  ('loyalty_rules', '{"customer_inactivity_months": 6, "reward_expiry_months": 12}'::jsonb, 'Customer inactivity and loyalty expiry thresholds'),
  ('summary_schedule', '{"daily_time_local": "20:00", "weekly_day": "Sunday", "timezone": "Africa/Johannesburg"}'::jsonb, 'Owner daily and weekly business summary schedule'),
  ('audit_retention', '{"retention_days": 365}'::jsonb, 'Audit log retention policy (1 year)'),
  ('working_hours', '{"monday": {"open": "09:00", "close": "17:00"}, "tuesday": {"open": "09:00", "close": "17:00"}, "wednesday": {"open": "09:00", "close": "17:00"}, "thursday": {"open": "09:00", "close": "17:00"}, "friday": {"open": "09:00", "close": "17:00"}, "saturday": {"open": "09:00", "close": "15:00"}, "sunday": null}'::jsonb, 'Owner-configurable studio working hours (Africa/Johannesburg)')
on conflict (setting_key) do nothing;

-- Owner AAL2 RPC: list services catalogue with current pricing.
create or replace function public.cbbs_owner_list_services_catalogue()
returns table (
  service_id uuid,
  category_id uuid,
  category_name text,
  slug text,
  name text,
  description text,
  is_active boolean,
  requires_deposit boolean,
  deposit_percentage numeric,
  price_version_id uuid,
  price_label text,
  minimum_amount numeric,
  maximum_amount numeric,
  currency char(3),
  valid_from date
)
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_today date := (clock_timestamp() at time zone 'Africa/Johannesburg')::date;
begin
  if not app_private.is_owner() then
    raise exception using errcode = '42501', message = 'Owner authorization required';
  end if;

  return query
  select
    s.id as service_id,
    c.id as category_id,
    c.name as category_name,
    s.slug,
    s.name,
    s.description,
    s.is_active,
    s.requires_deposit,
    s.deposit_percentage,
    pv.id as price_version_id,
    pv.price_label,
    pv.minimum_amount,
    pv.maximum_amount,
    pv.currency,
    pv.valid_from
  from public.services s
  join public.service_categories c on c.id = s.category_id
  left join lateral (
    select p.id, p.price_label, p.minimum_amount, p.maximum_amount, p.currency, p.valid_from
    from public.service_price_versions p
    where p.service_id = s.id
      and p.valid_from <= v_today
      and (p.valid_until is null or p.valid_until >= v_today)
    order by p.valid_from desc, p.created_at desc
    limit 1
  ) pv on true
  order by c.sort_order, s.name;
end;
$$;

revoke all on function public.cbbs_owner_list_services_catalogue() from public, anon, authenticated;
grant execute on function public.cbbs_owner_list_services_catalogue() to authenticated;

-- Owner AAL2 RPC: update a service's details, active status, and/or create a new price version.
create or replace function public.cbbs_owner_update_service(
  p_service_id uuid,
  p_name text,
  p_description text,
  p_is_active boolean,
  p_price_label text default null,
  p_minimum_amount numeric default null,
  p_maximum_amount numeric default null
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_today date := (clock_timestamp() at time zone 'Africa/Johannesburg')::date;
  v_clean_name text := nullif(btrim(p_name), '');
  v_clean_price_label text := nullif(btrim(coalesce(p_price_label, '')), '');
  v_current_price record;
begin
  if not app_private.is_owner() then
    raise exception using errcode = '42501', message = 'Owner authorization required';
  end if;

  if v_clean_name is null or length(v_clean_name) < 2 or length(v_clean_name) > 160 then
    raise exception using errcode = '22023', message = 'Service name must be between 2 and 160 characters';
  end if;

  if not exists (select 1 from public.services where id = p_service_id) then
    raise exception using errcode = 'P0002', message = 'Service not found';
  end if;

  update public.services
  set name = v_clean_name,
      description = nullif(btrim(coalesce(p_description, '')), ''),
      is_active = coalesce(p_is_active, is_active)
  where id = p_service_id;

  if p_minimum_amount is not null or p_maximum_amount is not null or v_clean_price_label is not null then
    if p_minimum_amount is null or p_maximum_amount is null or p_minimum_amount < 0 or p_maximum_amount < p_minimum_amount then
      raise exception using errcode = '22023', message = 'Provide valid non-negative minimum and maximum amounts';
    end if;
    if v_clean_price_label is null then
      v_clean_price_label := case
        when p_minimum_amount = p_maximum_amount then 'R' || trim(to_char(p_minimum_amount, 'FM999999990.##'))
        else 'R' || trim(to_char(p_minimum_amount, 'FM999999990.##')) || ' - R' || trim(to_char(p_maximum_amount, 'FM999999990.##'))
      end;
    end if;

    select id, price_label, minimum_amount, maximum_amount
    into v_current_price
    from public.service_price_versions
    where service_id = p_service_id
      and valid_from <= v_today
      and (valid_until is null or valid_until >= v_today)
    order by valid_from desc, created_at desc
    limit 1;

    if v_current_price.id is null
       or v_current_price.minimum_amount is distinct from p_minimum_amount
       or v_current_price.maximum_amount is distinct from p_maximum_amount
       or v_current_price.price_label is distinct from v_clean_price_label then
      update public.service_price_versions
      set valid_until = greatest(valid_from, v_today - 1)
      where service_id = p_service_id
        and valid_until is null;

      insert into public.service_price_versions(
        service_id, price_label, minimum_amount, maximum_amount,
        currency, valid_from, source_note, created_by
      ) values (
        p_service_id, v_clean_price_label, p_minimum_amount, p_maximum_amount,
        'ZAR', v_today, 'Owner studio catalogue update', auth.uid()
      );
    end if;
  end if;

  insert into public.audit_events(actor_user_id, action, entity_type, entity_id, details)
  values (
    auth.uid(),
    'service.updated',
    'service',
    p_service_id,
    jsonb_build_object(
      'name', v_clean_name,
      'is_active', p_is_active,
      'price_label', v_clean_price_label,
      'minimum_amount', p_minimum_amount,
      'maximum_amount', p_maximum_amount
    )
  );

  return p_service_id;
end;
$$;

revoke all on function public.cbbs_owner_update_service(uuid, text, text, boolean, text, numeric, numeric) from public, anon, authenticated;
grant execute on function public.cbbs_owner_update_service(uuid, text, text, boolean, text, numeric, numeric) to authenticated;

-- Owner AAL2 RPC: monitor payment obligations, paid amounts, outstanding balances, and recent transactions.
create or replace function public.cbbs_owner_list_payments(p_limit integer default 50)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200);
  v_obligations jsonb;
  v_transactions jsonb;
begin
  if not app_private.is_owner() then
    raise exception using errcode = '42501', message = 'Owner authorization required';
  end if;

  select coalesce(jsonb_agg(row_data order by created_at desc), '[]'::jsonb)
  into v_obligations
  from (
    select
      jsonb_build_object(
        'id', po.id,
        'obligation_type', po.obligation_type,
        'appointment_id', po.appointment_id,
        'training_enrolment_id', po.training_enrolment_id,
        'event_booking_id', po.event_booking_id,
        'description', po.description,
        'required_amount', po.required_amount,
        'paid_amount', coalesce(alloc.total_allocated, 0),
        'outstanding_amount', greatest(po.required_amount - coalesce(alloc.total_allocated, 0), 0),
        'currency', po.currency,
        'due_at', po.due_at,
        'created_at', po.created_at
      ) as row_data,
      po.created_at
    from public.payment_obligations po
    left join lateral (
      select coalesce(sum(pa.allocated_amount), 0) as total_allocated
      from public.payment_allocations pa
      join public.payment_transactions pt on pt.id = pa.payment_transaction_id
      where pa.payment_obligation_id = po.id
        and pt.status = 'succeeded'
    ) alloc on true
    order by po.created_at desc
    limit v_limit
  ) q;

  select coalesce(jsonb_agg(row_data order by created_at desc), '[]'::jsonb)
  into v_transactions
  from (
    select
      jsonb_build_object(
        'id', pt.id,
        'method', pt.method,
        'provider_name', pt.provider_name,
        'provider_transaction_reference', pt.provider_transaction_reference,
        'amount', pt.amount,
        'currency', pt.currency,
        'status', pt.status,
        'provider_completed_at', pt.provider_completed_at,
        'verified_at', pt.verified_at,
        'created_at', pt.created_at
      ) as row_data,
      pt.created_at
    from public.payment_transactions pt
    order by pt.created_at desc
    limit v_limit
  ) t;

  return jsonb_build_object(
    'obligations', v_obligations,
    'transactions', v_transactions
  );
end;
$$;

revoke all on function public.cbbs_owner_list_payments(integer) from public, anon, authenticated;
grant execute on function public.cbbs_owner_list_payments(integer) to authenticated;

-- Owner AAL2 RPC: record a verified manual payment (cash/EFT) and allocate it to an obligation.
create or replace function public.cbbs_owner_record_manual_payment(
  p_obligation_id uuid,
  p_method text,
  p_amount numeric,
  p_reference text default null,
  p_note text default null
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_obligation public.payment_obligations%rowtype;
  v_allocated numeric;
  v_tx_id uuid;
begin
  if not app_private.is_owner() then
    raise exception using errcode = '42501', message = 'Owner authorization required';
  end if;

  if p_method not in ('cash', 'eft', 'other_manual') then
    raise exception using errcode = '22023', message = 'Manual payment method must be cash, eft, or other_manual';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception using errcode = '22023', message = 'Payment amount must be greater than zero';
  end if;

  select * into v_obligation
  from public.payment_obligations
  where id = p_obligation_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'Payment obligation not found';
  end if;

  if p_method = 'cash' and v_obligation.obligation_type <> 'appointment' then
    raise exception using errcode = '23514', message = 'Cash payments are restricted to beauty appointments';
  end if;

  select coalesce(sum(pa.allocated_amount), 0)
  into v_allocated
  from public.payment_allocations pa
  join public.payment_transactions pt on pt.id = pa.payment_transaction_id
  where pa.payment_obligation_id = p_obligation_id
    and pt.status = 'succeeded';

  if v_allocated + p_amount > v_obligation.required_amount then
    raise exception using errcode = '23514', message = 'Payment exceeds the outstanding obligation balance';
  end if;

  insert into public.payment_transactions(
    method, provider_name, provider_transaction_reference, amount, currency,
    status, received_at, verified_at, verified_by, metadata
  ) values (
    p_method::public.cbbs_payment_method,
    null,
    nullif(btrim(coalesce(p_reference, '')), ''),
    p_amount,
    'ZAR',
    'succeeded',
    clock_timestamp(),
    clock_timestamp(),
    auth.uid(),
    case
      when nullif(btrim(coalesce(p_note, '')), '') is not null
        then jsonb_build_object('note', left(btrim(p_note), 300))
      else '{}'::jsonb
    end
  )
  returning id into v_tx_id;

  insert into public.payment_allocations(
    payment_transaction_id, payment_obligation_id, allocated_amount, created_by
  ) values (
    v_tx_id, p_obligation_id, p_amount, auth.uid()
  );

  insert into public.audit_events(actor_user_id, action, entity_type, entity_id, details)
  values (
    auth.uid(),
    'payment.manual_recorded',
    'payment_transaction',
    v_tx_id,
    jsonb_build_object(
      'obligation_id', p_obligation_id,
      'method', p_method,
      'amount', p_amount,
      'currency', 'ZAR'
    )
  );

  return v_tx_id;
end;
$$;

revoke all on function public.cbbs_owner_record_manual_payment(uuid, text, numeric, text, text) from public, anon, authenticated;
grant execute on function public.cbbs_owner_record_manual_payment(uuid, text, numeric, text, text) to authenticated;

-- Owner AAL2 RPC: view recent audit log events (1-year retention window).
create or replace function public.cbbs_owner_list_audit_events(
  p_limit integer default 100,
  p_entity_type text default null
)
returns table (
  id bigint,
  actor_user_id uuid,
  action text,
  entity_type text,
  entity_id uuid,
  occurred_at timestamptz,
  details jsonb
)
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 100), 1), 250);
begin
  if not app_private.is_owner() then
    raise exception using errcode = '42501', message = 'Owner authorization required';
  end if;

  return query
  select
    ae.id,
    ae.actor_user_id,
    ae.action,
    ae.entity_type,
    ae.entity_id,
    ae.occurred_at,
    ae.details
  from public.audit_events ae
  where ae.occurred_at >= clock_timestamp() - interval '1 year'
    and (p_entity_type is null or btrim(p_entity_type) = '' or ae.entity_type = btrim(p_entity_type))
  order by ae.occurred_at desc, ae.id desc
  limit v_limit;
end;
$$;

revoke all on function public.cbbs_owner_list_audit_events(integer, text) from public, anon, authenticated;
grant execute on function public.cbbs_owner_list_audit_events(integer, text) to authenticated;

-- Owner AAL2 RPCs: read and update business settings.
create or replace function public.cbbs_owner_get_business_settings()
returns table (
  setting_key text,
  setting_value jsonb,
  description text,
  updated_at timestamptz
)
language plpgsql
security definer
set search_path = pg_catalog
as $$
begin
  if not app_private.is_owner() then
    raise exception using errcode = '42501', message = 'Owner authorization required';
  end if;

  return query
  select bs.setting_key, bs.setting_value, bs.description, bs.updated_at
  from public.business_settings bs
  order by bs.setting_key;
end;
$$;

revoke all on function public.cbbs_owner_get_business_settings() from public, anon, authenticated;
grant execute on function public.cbbs_owner_get_business_settings() to authenticated;

create or replace function public.cbbs_owner_update_business_setting(
  p_setting_key text,
  p_setting_value jsonb
)
returns text
language plpgsql
security definer
set search_path = pg_catalog
as $$
begin
  if not app_private.is_owner() then
    raise exception using errcode = '42501', message = 'Owner authorization required';
  end if;

  if p_setting_key is null or p_setting_key !~ '^[a-z0-9_]{2,80}$' then
    raise exception using errcode = '22023', message = 'Invalid business setting key';
  end if;
  if p_setting_value is null then
    raise exception using errcode = '22023', message = 'Setting value is required';
  end if;

  update public.business_settings
  set setting_value = p_setting_value,
      updated_by = auth.uid()
  where setting_key = p_setting_key;

  if not found then
    raise exception using errcode = 'P0002', message = 'Business setting not found';
  end if;

  insert into public.audit_events(actor_user_id, action, entity_type, entity_id, details)
  values (
    auth.uid(),
    'business_setting.updated',
    'business_setting',
    null,
    jsonb_build_object('setting_key', p_setting_key)
  );

  return p_setting_key;
end;
$$;

revoke all on function public.cbbs_owner_update_business_setting(text, jsonb) from public, anon, authenticated;
grant execute on function public.cbbs_owner_update_business_setting(text, jsonb) to authenticated;

commit;
