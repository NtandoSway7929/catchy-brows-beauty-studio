-- Restrict four owner SECURITY DEFINER functions that are not exposed
-- through the first-party Worker RPC allowlist.
--
-- Three operations have no database callers and no Worker route. The fourth,
-- cbbs_owner_link_verified_customer_account, is an internal helper called by
-- the allowlisted SECURITY DEFINER wrapper
-- cbbs_owner_link_customer_account_by_verified_email. Both functions are
-- owned by postgres, so the wrapper retains its owner execution path.
--
-- Keep the explicit service_role grants for trusted server-side operations.
-- These functions continue to enforce app_private.is_owner() (owner + AAL2).

begin;

revoke execute on function public.cbbs_owner_allocate_verified_checkout(uuid,numeric)
  from public, anon, authenticated;

revoke execute on function public.cbbs_owner_delete_calendar_block(uuid)
  from public, anon, authenticated;

revoke execute on function public.cbbs_owner_link_verified_customer_account(uuid,uuid)
  from public, anon, authenticated;

revoke execute on function public.cbbs_owner_resolve_late_checkout(uuid)
  from public, anon, authenticated;

commit;
