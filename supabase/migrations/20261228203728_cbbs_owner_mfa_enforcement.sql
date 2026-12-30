-- Require a verified Supabase Auth second factor for every CBBS owner operation.
-- The only operation available below AAL2 is an authenticated self-status RPC that reveals no studio data.
begin;

create or replace function app_private.is_owner_identity()
returns boolean
language sql
stable
security definer
set search_path = pg_catalog
as $cbbs_is_owner_identity$
  select exists (
    select 1
    from public.user_roles ur
    where ur.user_id = (select auth.uid())
      and ur.role = 'owner'
  );
$cbbs_is_owner_identity$;

revoke all on function app_private.is_owner_identity()
  from public, anon, authenticated, service_role;

create or replace function app_private.is_owner()
returns boolean
language sql
stable
security definer
set search_path = pg_catalog
as $cbbs_is_owner$
  select app_private.is_owner_identity()
    and coalesce(nullif((select auth.jwt() ->> 'aal'), ''), 'aal1') = 'aal2';
$cbbs_is_owner$;

revoke all on function app_private.is_owner()
  from public, anon, service_role;
grant execute on function app_private.is_owner() to authenticated;

-- A signed-in user can enrol MFA before an administrator assigns the owner role.
-- This function reports only that user's own role boolean and assurance level.
-- It returns no business, customer, booking, or other-user identity data.
create or replace function public.cbbs_owner_mfa_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog
as $cbbs_owner_mfa_status$
declare
  v_current_aal text;
  v_is_owner boolean;
begin
  if auth.uid() is null then
    raise exception using errcode = '42501', message = 'Authenticated session required';
  end if;

  v_is_owner := app_private.is_owner_identity();
  v_current_aal := coalesce(nullif(auth.jwt() ->> 'aal', ''), 'aal1');

  return jsonb_build_object(
    'is_owner', v_is_owner,
    'current_aal', v_current_aal,
    'required_aal', 'aal2',
    'access_granted', v_is_owner and v_current_aal = 'aal2'
  );
end;
$cbbs_owner_mfa_status$;

revoke all on function public.cbbs_owner_mfa_status()
  from public, anon, service_role;
grant execute on function public.cbbs_owner_mfa_status() to authenticated;

comment on function app_private.is_owner_identity() is
  'Internal role-only predicate. Not executable by API roles.';
comment on function app_private.is_owner() is
  'Owner authorization predicate. Requires a database owner role and Supabase Auth AAL2.';
comment on function public.cbbs_owner_mfa_status() is
  'Authenticated self-status endpoint: returns only the caller own owner-role boolean and MFA assurance; no studio data.';

commit;
