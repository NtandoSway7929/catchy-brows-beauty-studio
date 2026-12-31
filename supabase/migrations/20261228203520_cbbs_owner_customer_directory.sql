-- Owner-only customer directory and customer appointment history.
-- Customer profile and booking data are returned only through explicit
-- SECURITY DEFINER RPCs that verify the authenticated owner role.
begin;

create or replace function public.cbbs_owner_search_customers(
  p_search text default null,
  p_limit integer default 50
)
returns table (
  customer_id uuid,
  full_name text,
  email text,
  phone text,
  customer_status text,
  customer_created_at timestamptz,
  appointment_count bigint,
  latest_appointment_at timestamptz,
  account_linked boolean
)
language plpgsql
stable
security definer
set search_path = pg_catalog
as $$
declare
  v_search text := nullif(btrim(coalesce(p_search, '')), '');
  v_phone_search text;
  v_limit integer := coalesce(p_limit, 50);
begin
  if not app_private.is_owner() then
    raise exception using errcode = '42501', message = 'Owner access required';
  end if;
  if v_search is not null and length(v_search) > 120 then
    raise exception using errcode = '22023', message = 'Customer search must be 120 characters or fewer';
  end if;
  v_phone_search := nullif(regexp_replace(coalesce(v_search, ''), '[^0-9]', '', 'g'), '');
  if v_limit < 1 or v_limit > 100 then
    raise exception using errcode = '22023', message = 'Customer result limit must be between 1 and 100';
  end if;

  return query
  select
    c.id,
    c.full_name,
    c.email,
    c.phone,
    c.status,
    c.created_at,
    count(a.id)::bigint,
    max(a.requested_start_at),
    c.auth_user_id is not null
  from public.customers c
  left join public.appointments a on a.customer_id = c.id
  where v_search is null
     or position(lower(v_search) in lower(c.full_name)) > 0
     or position(lower(v_search) in lower(coalesce(c.email, ''))) > 0
     or (v_phone_search is not null and
         position(v_phone_search in regexp_replace(coalesce(c.phone, ''), '[^0-9]', '', 'g')) > 0)
  group by c.id
  order by c.created_at desc, c.id desc
  limit v_limit;
end;
$$;

create or replace function public.cbbs_owner_customer_appointment_history(
  p_customer_id uuid,
  p_limit integer default 100
)
returns table (
  appointment_id uuid,
  appointment_status text,
  requested_start_at timestamptz,
  requested_end_at timestamptz,
  location_type text,
  address text,
  customer_message text,
  owner_response text,
  created_at timestamptz,
  confirmed_at timestamptz,
  completed_at timestamptz,
  service_items jsonb
)
language plpgsql
stable
security definer
set search_path = pg_catalog
as $$
declare
  v_limit integer := coalesce(p_limit, 100);
begin
  if not app_private.is_owner() then
    raise exception using errcode = '42501', message = 'Owner access required';
  end if;
  if p_customer_id is null then
    raise exception using errcode = '22023', message = 'A customer record is required';
  end if;
  if v_limit < 1 or v_limit > 100 then
    raise exception using errcode = '22023', message = 'Appointment history limit must be between 1 and 100';
  end if;
  if not exists (select 1 from public.customers c where c.id = p_customer_id) then
    raise exception using errcode = 'P0002', message = 'Customer record not found';
  end if;

  return query
  select
    a.id,
    a.status::text,
    a.requested_start_at,
    a.requested_end_at,
    a.location_type,
    a.address,
    a.customer_message,
    a.owner_response,
    a.created_at,
    a.confirmed_at,
    a.completed_at,
    coalesce(items.service_items, '[]'::jsonb)
  from public.appointments a
  left join lateral (
    select jsonb_agg(
      jsonb_build_object(
        'service_name', ai.service_name_snapshot,
        'price_label', ai.price_label_snapshot,
        'minimum_amount', ai.minimum_amount_snapshot,
        'maximum_amount', ai.maximum_amount_snapshot,
        'agreed_amount', ai.agreed_amount,
        'quantity', ai.quantity
      )
      order by ai.created_at asc, ai.id asc
    ) as service_items
    from public.appointment_items ai
    where ai.appointment_id = a.id
  ) items on true
  where a.customer_id = p_customer_id
  order by a.requested_start_at desc, a.created_at desc, a.id desc
  limit v_limit;
end;
$$;

revoke all on function public.cbbs_owner_search_customers(text, integer)
  from public, anon;
revoke all on function public.cbbs_owner_customer_appointment_history(uuid, integer)
  from public, anon;
grant execute on function public.cbbs_owner_search_customers(text, integer)
  to authenticated;
grant execute on function public.cbbs_owner_customer_appointment_history(uuid, integer)
  to authenticated;

comment on function public.cbbs_owner_search_customers(text, integer) is
  'Owner-only customer directory search with appointment count and latest requested appointment date; does not expose Auth IDs.';
comment on function public.cbbs_owner_customer_appointment_history(uuid, integer) is
  'Owner-only appointment history for one customer, including service and price snapshots; no payment records or Auth IDs.';

commit;
