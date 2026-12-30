-- Owner-only customer profile maintenance with a privacy-conscious audit trail.
-- Contact and status updates are limited to the explicit fields below.
begin;
create or replace function public.cbbs_owner_update_customer_profile(
  p_customer_id uuid, p_full_name text, p_email text, p_phone text, p_status text
)
returns table (
  customer_id uuid, full_name text, email text, phone text,
  customer_status text, account_linked boolean, updated_at timestamptz
)
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_before public.customers%rowtype;
  v_after public.customers%rowtype;
  v_full_name text := btrim(coalesce(p_full_name, ''));
  v_email text := nullif(lower(btrim(coalesce(p_email, ''))), '');
  v_phone text := nullif(btrim(coalesce(p_phone, '')), '');
  v_status text := lower(btrim(coalesce(p_status, '')));
  v_changed_fields text[] := array[]::text[];
  v_audit_details jsonb;
begin
  if not app_private.is_owner() then
    raise exception using errcode = '42501', message = 'Owner access required';
  end if;
  if p_customer_id is null then
    raise exception using errcode = '22023', message = 'A customer record is required';
  end if;

  select c.* into v_before
  from public.customers c
  where c.id = p_customer_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Customer record not found';
  end if;

  if char_length(v_full_name) not between 2 and 160 then
    raise exception using errcode = '22023', message = 'Customer name must be between 2 and 160 characters';
  end if;
  if v_email is not null and (
    char_length(v_email) > 254
    or v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
  ) then
    raise exception using errcode = '22023', message = 'Enter a valid customer email address';
  end if;
  if v_phone is not null and (
    char_length(v_phone) > 24
    or v_phone !~ '^[+0-9(). -]+$'
    or char_length(regexp_replace(v_phone, '[^0-9]', '', 'g')) not between 7 and 15
  ) then
    raise exception using errcode = '22023', message = 'Enter a valid customer phone number';
  end if;
  if v_email is null and v_phone is null then
    raise exception using errcode = '22023', message = 'At least one customer contact method is required';
  end if;
  if v_status not in ('active', 'inactive', 'archived') then
    raise exception using errcode = '22023', message = 'Customer status must be active, inactive or archived';
  end if;

  -- A linked customer's stored email must continue matching the verified
  -- Auth email. A dedicated verified email-change workflow is required.
  if v_before.auth_user_id is not null
     and v_email is distinct from nullif(lower(btrim(coalesce(v_before.email, ''))), '') then
    raise exception using errcode = '22023',
      message = 'A linked customer email cannot be changed here; use a verified account email-change flow';
  end if;

  if v_before.full_name is distinct from v_full_name then
    v_changed_fields := array_append(v_changed_fields, 'full_name');
  end if;
  if v_before.email is distinct from v_email then
    v_changed_fields := array_append(v_changed_fields, 'email');
  end if;
  if v_before.phone is distinct from v_phone then
    v_changed_fields := array_append(v_changed_fields, 'phone');
  end if;
  if v_before.status is distinct from v_status then
    v_changed_fields := array_append(v_changed_fields, 'status');
  end if;

  if cardinality(v_changed_fields) > 0 then
    update public.customers c
    set full_name = v_full_name, email = v_email, phone = v_phone, status = v_status
    where c.id = p_customer_id
    returning c.* into v_after;

    -- Audit changed field names and status transitions, not contact values.
    v_audit_details := jsonb_build_object('changed_fields', to_jsonb(v_changed_fields));
    if v_before.status is distinct from v_status then
      v_audit_details := v_audit_details || jsonb_build_object(
        'previous_status', v_before.status, 'new_status', v_status
      );
    end if;
    insert into public.audit_events(actor_user_id, action, entity_type, entity_id, details)
    values (auth.uid(), 'customer.profile_updated', 'customer', p_customer_id, v_audit_details);
  else
    v_after := v_before;
  end if;

  return query
  select v_after.id, v_after.full_name, v_after.email, v_after.phone,
         v_after.status, v_after.auth_user_id is not null, v_after.updated_at;
end;
$$;

revoke all on function public.cbbs_owner_update_customer_profile(uuid, text, text, text, text)
  from public, anon;
grant execute on function public.cbbs_owner_update_customer_profile(uuid, text, text, text, text)
  to authenticated;
comment on function public.cbbs_owner_update_customer_profile(uuid, text, text, text, text) is
  'Owner-only customer contact and status update. Preserves consent and Auth fields, blocks email changes for linked accounts, and records changed field names without duplicating contact values.';
commit;
