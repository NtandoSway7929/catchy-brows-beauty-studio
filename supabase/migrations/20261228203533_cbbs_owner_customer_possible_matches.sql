-- Read-only owner review of possible customer matches.
-- Exact normalised contact values are candidate signals, not proof of identity.
-- No merge, relink or reassignment is performed by this operation.
begin;

create or replace function public.cbbs_owner_customer_possible_matches(
  p_customer_id uuid,
  p_limit integer default 20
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
  account_linked boolean,
  match_reason text
)
language plpgsql
stable
security definer
set search_path = pg_catalog
as $$
declare
  v_email text;
  v_phone text;
  v_limit integer := coalesce(p_limit, 20);
begin
  if not app_private.is_owner() then
    raise exception using errcode = '42501', message = 'Owner access required';
  end if;
  if p_customer_id is null then
    raise exception using errcode = '22023', message = 'A customer record is required';
  end if;
  if v_limit < 1 or v_limit > 25 then
    raise exception using errcode = '22023', message = 'Possible-match result limit must be between 1 and 25';
  end if;

  select
    nullif(lower(btrim(c.email)), ''),
    nullif(regexp_replace(coalesce(c.phone, ''), '[^0-9]', '', 'g'), '')
  into v_email, v_phone
  from public.customers c
  where c.id = p_customer_id;

  if not found then
    raise exception using errcode = 'P0002', message = 'Customer record not found';
  end if;

  return query
  select
    c.id,
    c.full_name,
    c.email,
    c.phone,
    c.status,
    c.created_at,
    coalesce(appointment_summary.appointment_count, 0::bigint),
    appointment_summary.latest_appointment_at,
    c.auth_user_id is not null,
    case
      when v_email is not null
        and nullif(lower(btrim(c.email)), '') = v_email
        and v_phone is not null
        and nullif(regexp_replace(coalesce(c.phone, ''), '[^0-9]', '', 'g'), '') = v_phone
        then 'email_and_phone'
      when v_email is not null
        and nullif(lower(btrim(c.email)), '') = v_email
        then 'email'
      else 'phone'
    end
  from public.customers c
  left join lateral (
    select count(*)::bigint as appointment_count,
           max(a.requested_start_at) as latest_appointment_at
    from public.appointments a
    where a.customer_id = c.id
  ) appointment_summary on true
  where c.id <> p_customer_id
    and (
      (v_email is not null and nullif(lower(btrim(c.email)), '') = v_email)
      or
      (v_phone is not null and
       nullif(regexp_replace(coalesce(c.phone, ''), '[^0-9]', '', 'g'), '') = v_phone)
    )
  order by
    case
      when v_email is not null
        and nullif(lower(btrim(c.email)), '') = v_email
        and v_phone is not null
        and nullif(regexp_replace(coalesce(c.phone, ''), '[^0-9]', '', 'g'), '') = v_phone
        then 0
      when v_email is not null and nullif(lower(btrim(c.email)), '') = v_email then 1
      else 2
    end,
    c.created_at desc,
    c.id
  limit v_limit;
end;
$$;

revoke all on function public.cbbs_owner_customer_possible_matches(uuid, integer)
  from public, anon;
grant execute on function public.cbbs_owner_customer_possible_matches(uuid, integer)
  to authenticated;

comment on function public.cbbs_owner_customer_possible_matches(uuid, integer) is
  'Owner-only read-only candidates from exact lower-trimmed email and digits-only phone matches; does not merge or alter customer records.';

commit;
