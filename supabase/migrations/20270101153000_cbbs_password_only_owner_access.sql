-- CBBS owner access is password-authenticated and role-based.
-- The owner identity check remains authoritative; AAL2/TOTP is no longer required.

create or replace function app_private.is_owner()
returns boolean
language sql
stable
security definer
set search_path to 'pg_catalog'
as $function$
  select app_private.is_owner_identity();
$function$;

create or replace function public.cbbs_owner_mfa_status()
returns jsonb
language plpgsql
stable
security definer
set search_path to 'pg_catalog'
as $function$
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
    'required_aal', 'aal1',
    'access_granted', v_is_owner
  );
end;
$function$;
