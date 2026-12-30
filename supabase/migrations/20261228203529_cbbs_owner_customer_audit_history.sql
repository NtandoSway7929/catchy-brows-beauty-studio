-- Read-only customer audit history with an explicit, privacy-safe field projection.
begin;

create or replace function public.cbbs_owner_customer_audit_history(
  p_customer_id uuid,
  p_limit integer default 50
)
returns table (
  event_id bigint,
  event_action text,
  occurred_at timestamptz,
  changed_fields text[],
  previous_status text,
  new_status text,
  link_method text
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
    raise exception using errcode = '22023', message = 'Customer audit history limit must be between 1 and 100';
  end if;
  if not exists (select 1 from public.customers c where c.id = p_customer_id) then
    raise exception using errcode = 'P0002', message = 'Customer record not found';
  end if;

  return query
  select
    ae.id,
    ae.action,
    ae.occurred_at,
    case
      when ae.action = 'customer.profile_updated'
        and jsonb_typeof(ae.details -> 'changed_fields') = 'array'
      then coalesce((
        select array_agg(distinct item.field_name order by item.field_name)
        from jsonb_array_elements_text(ae.details -> 'changed_fields') as item(field_name)
        where item.field_name = any(array['full_name','email','phone','status']::text[])
      ), array[]::text[])
      else array[]::text[]
    end,
    case
      when ae.action = 'customer.profile_updated'
       and ae.details ->> 'previous_status' = any(array['active','inactive','archived']::text[])
      then ae.details ->> 'previous_status'
      else null
    end,
    case
      when ae.action = 'customer.profile_updated'
       and ae.details ->> 'new_status' = any(array['active','inactive','archived']::text[])
      then ae.details ->> 'new_status'
      else null
    end,
    case
      when ae.action = 'customer.account_linked'
       and ae.details ->> 'method' = 'owner_verified_email_match'
      then 'verified_email_match'
      else null
    end
  from public.audit_events ae
  where ae.entity_type = 'customer'
    and ae.entity_id = p_customer_id
    and ae.action = any(array[
      'customer.profile_updated',
      'customer.account_linked'
    ]::text[])
  order by ae.occurred_at desc, ae.id desc
  limit v_limit;
end;
$$;

revoke all on function public.cbbs_owner_customer_audit_history(uuid, integer)
  from public, anon;
grant execute on function public.cbbs_owner_customer_audit_history(uuid, integer)
  to authenticated;

comment on function public.cbbs_owner_customer_audit_history(uuid, integer) is
  'Owner-only customer profile and account-link audit timeline. Returns only whitelisted field names and status transitions; never returns raw audit JSON, contact values or Auth user IDs.';

commit;
