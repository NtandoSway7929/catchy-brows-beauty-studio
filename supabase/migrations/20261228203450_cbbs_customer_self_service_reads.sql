-- Customer self-service reads and verified account linking.
-- A customer account is linked by the owner only after Supabase confirms the email.
-- Customer reads are scoped by auth.uid(); no direct table access is added.
begin;

create or replace function public.cbbs_owner_link_verified_customer_account(
  p_customer_id uuid,
  p_auth_user_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_customer public.customers%rowtype;
  v_auth_email text;
  v_email_confirmed_at timestamptz;
begin
  if not app_private.is_owner() then
    raise exception using errcode = '42501', message = 'Owner access required';
  end if;
  if p_customer_id is null or p_auth_user_id is null then
    raise exception using errcode = '22023', message = 'Customer and account identifiers are required';
  end if;

  select c.* into v_customer
  from public.customers c
  where c.id = p_customer_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Customer record not found';
  end if;
  if v_customer.auth_user_id is not null and v_customer.auth_user_id <> p_auth_user_id then
    raise exception using errcode = '23505', message = 'Customer record is already linked to another account';
  end if;

  select u.email, u.email_confirmed_at
    into v_auth_email, v_email_confirmed_at
  from auth.users u
  where u.id = p_auth_user_id
  for key share;
  if not found or v_email_confirmed_at is null then
    raise exception using errcode = '42501', message = 'A verified customer account is required';
  end if;
  if v_customer.email is null or lower(btrim(v_customer.email)) <> lower(btrim(v_auth_email)) then
    raise exception using errcode = '42501', message = 'Verified account email does not match the customer record';
  end if;
  if exists (
    select 1 from public.customers c
    where c.auth_user_id = p_auth_user_id and c.id <> p_customer_id
  ) then
    raise exception using errcode = '23505', message = 'Account is already linked to another customer record';
  end if;

  update public.customers
  set auth_user_id = p_auth_user_id
  where id = p_customer_id;

  insert into public.audit_events(actor_user_id, action, entity_type, entity_id, details)
  values (auth.uid(), 'customer.account_linked', 'customer', p_customer_id,
          jsonb_build_object('auth_user_id', p_auth_user_id, 'method', 'owner_verified_email_match'));
  return p_customer_id;
end;
$$;

create or replace function public.cbbs_customer_list_appointments()
returns table (
  appointment_id uuid,
  appointment_status text,
  requested_start_at timestamptz,
  requested_end_at timestamptz,
  location_type text,
  created_at timestamptz,
  latest_reschedule_request_id uuid,
  proposed_start_at timestamptz,
  proposed_end_at timestamptz,
  reschedule_status text,
  owner_response text,
  reviewed_at timestamptz
)
language plpgsql
stable
security definer
set search_path = pg_catalog
as $$
begin
  if auth.uid() is null then
    raise exception using errcode = '42501', message = 'Customer sign-in required';
  end if;

  return query
  select a.id,
         a.status::text,
         a.requested_start_at,
         a.requested_end_at,
         a.location_type,
         a.created_at,
         rr.id,
         rr.proposed_start_at,
         rr.proposed_end_at,
         rr.status,
         rr.owner_response,
         rr.reviewed_at
  from public.customers c
  join public.appointments a on a.customer_id = c.id
  left join lateral (
    select r.id, r.proposed_start_at, r.proposed_end_at, r.status,
           r.owner_response, r.reviewed_at
    from public.appointment_reschedule_requests r
    where r.appointment_id = a.id and r.customer_id = c.id
    order by r.created_at desc
    limit 1
  ) rr on true
  where c.auth_user_id = auth.uid()
  order by a.requested_start_at desc, a.created_at desc;
end;
$$;

revoke all on function public.cbbs_owner_link_verified_customer_account(uuid,uuid) from public, anon;
revoke all on function public.cbbs_customer_list_appointments() from public, anon;
grant execute on function public.cbbs_owner_link_verified_customer_account(uuid,uuid) to authenticated;
grant execute on function public.cbbs_customer_list_appointments() to authenticated;

commit;
