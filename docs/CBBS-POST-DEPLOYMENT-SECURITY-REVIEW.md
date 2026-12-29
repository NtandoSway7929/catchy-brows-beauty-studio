# CBBS post-deployment database security review

**Review date:** 28 December 2026  
**Project:** Catchy Brows Beauty Studio Web  
**Supabase project:** bvqelwkeoqfzdacaoerp  
**Region:** eu-west-1  
**PostgreSQL:** 17.12.0.010  
**Scope:** Post-deployment database security audit and subsequent private-table RLS hardening. This is a technical configuration review, not a legal compliance certification or penetration test.

## 1. Deployment state verified

All **55** SQL migrations in the PR #25 branch were applied successfully to the dedicated managed Supabase project. The migration history contains all 54 entries.

Catalogue checks then confirmed:

- 30 tables in the public schema; all 30 have row-level security (RLS) enabled.
- The app_private schema exists. Six application tables were found there; all six now have RLS enabled.
- The ensure_rls event trigger remains present after the initial migration revoked API-role execution of public.rls_auto_enable().
- The database contains the application functions, seed service catalogue and internal notification release-gate rows.
- No Supabase Edge Functions are deployed.
- No CBBS Cloudflare Worker or Worker route is deployed.
- The first-party domain remains unregistered, and no production Worker secret or binding is configured.
- The project has no owner or customer Auth users provisioned for CBBS at this point.

## 2. Private notification tables: RLS enabled

These two internal tables initially lacked RLS. With explicit approval, migration `20261229094535_cbbs_harden_private_notification_tables` was applied successfully. Both now have RLS enabled, are owned by `postgres`, and do not have FORCE ROW LEVEL SECURITY enabled:

- app_private.notification_channel_release_gates
- app_private.notification_channel_backlog_decisions

The first contains two internal release-gate rows; the second is currently empty.

A direct PostgreSQL privilege audit found:

| Check | anon | authenticated | service_role |
|---|---:|---:|---:|
| app_private schema USAGE | No | Yes | Not granted |
| Any table privilege on either table | No | No | No |
| Any column-level grant | No | No | No |

The anon role also has no schema USAGE on app_private. These actual grants do **not** support the inventory advisory's statement that the two tables are currently readable and writable by API roles. The API-role direct-access path was not demonstrated in this audit.

The post-change privilege check confirms that neither table has direct `anon`, `authenticated` or `service_role` table privileges. No RLS policies were added. The migration deliberately does not use FORCE ROW LEVEL SECURITY: the reviewed `postgres`-owned SECURITY DEFINER routines retain ordinary table-owner bypass, while any future non-owner access will be subject to RLS. The migration statements were:

    ALTER TABLE app_private.notification_channel_release_gates
      ENABLE ROW LEVEL SECURITY;

    ALTER TABLE app_private.notification_channel_backlog_decisions
      ENABLE ROW LEVEL SECURITY;

**These statements have not been executed.** Decide whether to add them as a forward-only migration after reviewing how these tables are used. With RLS enabled and no policies, direct non-owner table access is denied; PostgreSQL-owner SECURITY DEFINER functions continue to operate as table owner unless FORCE ROW LEVEL SECURITY is introduced. Do not add broad policies for anon or authenticated.

Reference: https://supabase.com/docs/guides/database/postgres/row-level-security

## 3. SECURITY DEFINER function grants

The live catalogue returned these counts for public-schema SECURITY DEFINER functions:

| Check | Count |
|---|---:|
| Total public SECURITY DEFINER functions | 65 |
| Executable by anon | 0 |
| Executable by authenticated | 50 |
| Authenticated-executable functions with search_path=pg_catalog | 50 |
| Owner functions containing the app_private.is_owner() guard | 47 |
| User-scoped functions containing an auth.uid() check | 31 |

The 50 authenticated-executable functions comprise:

- 47 owner functions guarded by app_private.is_owner(), which requires the owner role and AAL2 (verified MFA).
- Two customer self-service functions that require a signed-in identity and scope the operation to that identity.
- cbbs_owner_mfa_status(), which checks the caller's own identity and reports only that caller's owner/MFA status.

No public-schema SECURITY DEFINER function in this set is executable by anon. The locked search path and in-function authorization checks are important protections; the Supabase advisor's warnings still warrant individual source review and ongoing tests.

### Four authenticated grants not represented in the Worker allowlist

The Worker has 43 owner RPC names and two customer RPC names in its fixed allowlists, plus a separate handler for cbbs_owner_mfa_status(). Four additional functions are executable by authenticated but are not exposed through those allowlists:

| Function | Observed database callers | Current assessment |
|---|---|---|
| cbbs_owner_allocate_verified_checkout | None found in other database function bodies | Owner-only payment allocation operation; not routed by the Worker |
| cbbs_owner_delete_calendar_block | None found in other database function bodies | Owner-only calendar deletion operation; not routed by the Worker |
| cbbs_owner_link_verified_customer_account | cbbs_owner_link_customer_account_by_verified_email | Internal helper called by the verified-email linking wrapper |
| cbbs_owner_resolve_late_checkout | None found in other database function bodies | Owner-only late-payment resolution operation; not routed by the Worker |

These four still contain the owner guard. Their grants are not an identified anonymous-access vulnerability. However, three have no database-function callers and none is available through the browser's allowlisted first-party API. Decide whether to revoke direct authenticated EXECUTE for the unexposed operations. The verified-customer helper must retain the ability to be called internally by its SECURITY DEFINER wrapper; PostgreSQL ownership grants remain intact.

No grants were changed as part of this audit.

## 4. What has and has not been tested

Verified against the managed project:
- Migration history: 55 entries.
- Public table RLS: 30/30 enabled.
- Both private notification tables have RLS enabled, no FORCE RLS, and no direct table grants for `anon`, `authenticated` or `service_role`.
- Event-trigger presence.
- Public function execution grants, search-path settings and authorization-source markers.
- The current Supabase issue scan returned no findings at the critical severity threshold. The security scan still reports warnings for authenticated-executable SECURITY DEFINER functions. The two private-table RLS finding is addressed by the applied migration; advisor output should be refreshed independently if the old inventory advisory remains cached.

Not verified:
- Live browser-to-Worker authentication.
- HttpOnly cookie issuance, rotation, expiry or sign-out against a deployed Worker.
- Real TOTP enrollment/verification against a provisioned owner.
- Real owner/customer API isolation through the deployed route.
- Edge Function deployment, secrets, scheduler execution, provider delivery, backup restore or POPIA/legal compliance.

The repository CI tests use disposable PostgreSQL 17 and local/mocked Worker services. They are not a substitute for production end-to-end tests.

## 5. Recommended next actions

1. Decide whether the three uncalled, non-allowlisted authenticated function grants should be revoked. Keep the internal verified-customer helper's function-owner execution path intact.
2. Add regression tests for private-table API-role denials and internal notification function behaviour.
3. Complete the domain registration and Cloudflare Worker deployment; the domain lookup established that the hostname is available, not that it is owned or verified.
4. Deploy the six Supabase Edge Functions with independently provisioned secrets.
5. Provision the verified owner and TOTP, then complete browser end-to-end and isolation tests.

**Production activation remains blocked.** The migration application is complete, but the authenticated website is not connected to a deployed first-party Worker.


## 6. Private-table RLS hardening change

Migration `supabase/migrations/20261229094535_cbbs_harden_private_notification_tables.sql` was applied to the managed Supabase project and committed to PR #25. It enables RLS on both internal notification tables, adds no browser-role policies, and does not force RLS. Live verification confirms both flags are enabled and the `anon`, `authenticated` and `service_role` roles still have no direct table privileges. The six reviewed PostgreSQL-owned SECURITY DEFINER routines referencing these tables remain the approved internal access path.
