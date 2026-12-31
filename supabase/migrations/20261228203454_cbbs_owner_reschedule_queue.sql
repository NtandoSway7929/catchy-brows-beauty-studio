-- Owner-only queue for reviewing customer appointment reschedule requests.
begin;

create or replace function public.cbbs_owner_list_appointment_reschedule_requests()
returns table (
  request_id uuid,
  appointment_id uuid,
  customer_name text,
  customer_email text,
  customer_phone text,
  appointment_status text,
  current_start_at timestamptz,
  current_end_at timestamptz,
  proposed_start_at timestamptz,
  proposed_end_at timestamptz,
  location_type text,
  customer_message text,
  request_created_at timestamptz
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
  select
    r.id,
    a.id,
    c.full_name,
    c.email,
    c.phone,
    a.status::text,
    a.requested_start_at,
    a.requested_end_at,
    r.proposed_start_at,
    r.proposed_end_at,
    a.location_type,
    r.customer_message,
    r.created_at
  from public.appointment_reschedule_requests r
  join public.appointments a on a.id = r.appointment_id
  join public.customers c on c.id = r.customer_id
  where r.status = 'pending'
  order by r.created_at asc, r.id asc;
end;
$$;

revoke all on function public.cbbs_owner_list_appointment_reschedule_requests() from public, anon;
grant execute on function public.cbbs_owner_list_appointment_reschedule_requests() to authenticated;

commit;
