-- Owner workflow for linking a guest customer record to one unique verified Auth account.
-- The browser never needs to read auth.users or submit an Auth user UUID.
begin;

create or replace function public.cbbs_owner_list_customers_pending_account_link()
returns table (
  customer_id uuid,
  full_name text,
  email text,
  phone text,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = pg_catalog
as $$
begin
  if not app_private.is_owner() then
    raise exception using errcode = '42501', message = 'Owner access required';
  end if;

  return query
  select c.id, c.full_name, c.email, c.phone, c.created_at
  from public.customers c
  join lateral (
    select count(*)::integer as verified_match_count,
           (array_agg(u.id))[1] as matched_auth_user_id
    from auth.users u
    where u.email_confirmed_at is not null
      and lower(btrim(u.email)) = lower(btrim(c.email))
  ) verified_match on true
  where c.auth_user_id is null
    and nullif(btrim(coalesce(c.email, '')), '') is not null
    and verified_match.verified_match_count = 1
    and not exists (
      select 1
      from public.customers already_linked
      where already_linked.auth_user_id = verified_match.matched_auth_user_id
    )
  order by c.created_at asc, c.id asc;
end;
$$;

create or replace function public.cbbs_owner_link_customer_account_by_verified_email(
  p_customer_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_customer_email text;
  v_auth_user_id uuid;
  v_verified_match_count integer;
begin
  if not app_private.is_owner() then
    raise exception using errcode = '42501', message = 'Owner access required';
  end if;
  if p_customer_id is null then
    raise exception using errcode = '22023', message = 'A customer record is required';
  end if;

  select c.email into v_customer_email
  from public.customers c
  where c.id = p_customer_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Customer record not found';
  end if;
  if exists (
    select 1 from public.customers c
    where c.id = p_customer_id and c.auth_user_id is not null
  ) then
    raise exception using errcode = '23505', message = 'This customer record is already linked to an account';
  end if;
  if nullif(btrim(coalesce(v_customer_email, '')), '') is null then
    raise exception using errcode = '23514', message = 'This customer record has no email address to match';
  end if;

  select count(*)::integer,
         (array_agg(u.id))[1]
  into v_verified_match_count, v_auth_user_id
  from auth.users u
  where u.email_confirmed_at is not null
    and lower(btrim(u.email)) = lower(btrim(v_customer_email));

  if v_verified_match_count = 0 then
    raise exception using errcode = '42501', message = 'No verified account matches this customer email yet';
  end if;
  if v_verified_match_count <> 1 then
    raise exception using errcode = '23505', message = 'More than one verified account matches this email; owner review is required';
  end if;

  -- Reuse the existing strict link operation. It independently rechecks the
  -- verified Auth email, customer email, ownership and one-customer-per-account
  -- rule, and records the customer.account_linked audit event.
  return public.cbbs_owner_link_verified_customer_account(p_customer_id, v_auth_user_id);
end;
$$;

revoke all on function public.cbbs_owner_list_customers_pending_account_link()
  from public, anon;
revoke all on function public.cbbs_owner_link_customer_account_by_verified_email(uuid)
  from public, anon;
grant execute on function public.cbbs_owner_list_customers_pending_account_link()
  to authenticated;
grant execute on function public.cbbs_owner_link_customer_account_by_verified_email(uuid)
  to authenticated;

comment on function public.cbbs_owner_list_customers_pending_account_link() is
  'Owner-only list of existing customer records with one unique, verified matching Supabase Auth email and no existing link.';
comment on function public.cbbs_owner_link_customer_account_by_verified_email(uuid) is
  'Owner-only email-based linking; resolves exactly one verified Auth user inside the database and delegates to the audited strict link operation.';

commit;
