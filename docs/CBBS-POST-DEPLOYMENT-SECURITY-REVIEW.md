# CBBS post-deployment database security review

**Review date:** 29 December 2026  
**Project:** Catchy Brows Beauty Studio Web  
**Supabase project:** bvqelwkeoqfzdacaoerp  
**Region:** eu-west-1  
**PostgreSQL:** 17.12.0.010  
**Scope:** Post-deployment database security audit and subsequent private-table RLS hardening. This is a technical configuration review, not a legal compliance certification or penetration test.

## 1. Deployment state verified

All **56** SQL migrations in the PR #25 branch were applied successfully to the dedicated managed Supabase project. The live migration history contains all 56 entries.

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

**Applied and verified.** Both tables now report `relrowsecurity=true` and `relforcerowsecurity=false`. No broad policies were added for `anon` or `authenticated`. With RLS enabled and no policies, direct non-owner table access is denied; the reviewed PostgreSQL-owner SECURITY DEFINER functions retain ordinary table-owner access because FORCE ROW LEVEL SECURITY was not enabled.

Reference: https://supabase.com/docs/guides/database/postgres/row-level-security

## 3. SECURITY DEFINER function grants

The live catalogue returned these counts for public-schema SECURITY DEFINER functions:

| Check | Count |
|---|---:|
| Total public SECURITY DEFINER functions | 65 |
| Executable by anon | 0 |
| Executable by authenticated | 46 |
| Authenticated-executable functions with search_path=pg_catalog | 46 |
| Owner functions containing the app_private.is_owner() guard | 47 |
| User-scoped functions containing an auth.uid() check | 31 |

The 46 authenticated-executable functions comprise:

- 43 owner-facing functions guarded by app_private.is_owner(), which requires the owner role and AAL2 (verified MFA).
- Two customer self-service functions that require a signed-in identity and scope the operation to that identity.
- cbbs_owner_mfa_status(), which checks the caller's own identity and reports only that caller's owner/MFA status.

No public-schema SECURITY DEFINER function in this set is executable by anon. The locked search path and in-function authorization checks are important protections; the Supabase advisor's warnings still warrant individual source review and ongoing tests.

### Four unrouted owner-function grants removed

The Worker exposes 43 owner RPC names and two customer RPC names through fixed allowlists, plus a dedicated handler for cbbs_owner_mfa_status(). Four additional database functions had authenticated execution grants but no direct Worker route:

| Function | Observed database callers | Result |
|---|---|---|
| cbbs_owner_allocate_verified_checkout | None found in other database function bodies | Direct anon/authenticated execution revoked |
| cbbs_owner_delete_calendar_block | None found in other database function bodies | Direct anon/authenticated execution revoked |
| cbbs_owner_link_verified_customer_account | cbbs_owner_link_customer_account_by_verified_email | Direct anon/authenticated execution revoked; remains callable by its postgres-owned SECURITY DEFINER wrapper |
| cbbs_owner_resolve_late_checkout | None found in other database function bodies | Direct anon/authenticated execution revoked |

Migration `20261229095500_cbbs_restrict_unrouted_owner_rpcs` removes EXECUTE for `PUBLIC`, `anon` and `authenticated` on all four functions. It leaves existing `service_role` grants unchanged, and the `postgres` function owner retains execution. Each function continues to enforce `app_private.is_owner()` (owner role plus AAL2).

The supported customer-linking path remains `cbbs_owner_link_customer_account_by_verified_email(uuid)`. Its owner-only SECURITY DEFINER wrapper calls the helper as `postgres`, so the helper's direct browser grant is unnecessary. The customer self-service and owner-linking regression tests now exercise the supported wrapper path.

Live verification confirms all four functions deny EXECUTE to `anon` and `authenticated`, while `service_role` and `postgres` retain EXECUTE. The wrapper remains executable by `authenticated`.

## 4. What has and has not been tested

Verified against the managed project:
- Migration history: 56 entries.
- Public table RLS: 30/30 enabled.
- Both private notification tables have RLS enabled, no FORCE RLS, and no direct table grants for `anon`, `authenticated` or `service_role`.
- Event-trigger presence.
- Public function execution grants, search-path settings and authorization-source markers.
- The four restricted owner functions deny direct `anon` and `authenticated` EXECUTE while preserving `service_role` and owner execution; the verified-email wrapper remains executable by authenticated owners.
- The current Security Advisor scan reports 46 authenticated-executable SECURITY DEFINER functions, down from 50 before this migration. It still reports warnings for the 46 functions intentionally used for owner/customer/MFA operations. The two private-table RLS findings no longer appear.

Not verified:
- Live browser-to-Worker authentication.
- HttpOnly cookie issuance, rotation, expiry or sign-out against a deployed Worker.
- Real TOTP enrollment/verification against a provisioned owner.
- Real owner/customer API isolation through the deployed route.
- Edge Function deployment, secrets, scheduler execution, provider delivery, backup restore or POPIA/legal compliance.

The repository CI tests use disposable PostgreSQL 17 and local/mocked Worker services. They are not a substitute for production end-to-end tests.

## 5. Recommended next actions

1. Verify backup/PITR entitlement and complete a restore rehearsal before owner identity provisioning or production traffic.
2. Register and verify the CBBS domain, create its Cloudflare zone, deploy the session broker and configure its production secrets and `/api/*` route.
3. Deploy the six Supabase Edge Functions and configure only their individually required secrets; keep providers and scheduled jobs disabled until their release gates are approved.
4. Provision the verified owner identity and TOTP through a controlled runbook.
5. Test actual first-party HTTPS sign-in, session rotation/expiry, AAL2, CSRF/origin protections, owner workflows, customer isolation and notification delivery.
6. Complete the POPIA section 72 cross-border assessment, sensitive-transaction review, monitoring, incident response and recovery sign-off.

**Production activation remains blocked.** The migration application is complete, but the authenticated website is not connected to a deployed first-party Worker.


## 6. Private-table RLS hardening change

Migration `supabase/migrations/20261229094535_cbbs_harden_private_notification_tables.sql` was applied to the managed Supabase project and committed to PR #25. It enables RLS on both internal notification tables, adds no browser-role policies, and does not force RLS. Live verification confirms both flags are enabled and the `anon`, `authenticated` and `service_role` roles still have no direct table privileges. The six reviewed PostgreSQL-owned SECURITY DEFINER routines referencing these tables remain the approved internal access path.


## 7. Unrouted owner RPC grant restriction — 29 December 2026

Migration `supabase/migrations/20261229095500_cbbs_restrict_unrouted_owner_rpcs.sql` was applied to the managed project and committed to PR #25. It revokes direct `PUBLIC`, `anon` and `authenticated` execution on the four unrouted owner functions listed above. It does not remove `service_role` privileges or the postgres owner execution path.

Verification after application:
- All four functions report `anon_exec=false` and `authenticated_exec=false`.
- All four retain `service_role_exec=true` and `postgres_exec=true`.
- `cbbs_owner_link_customer_account_by_verified_email(uuid)` remains executable by `authenticated`.
- Supabase Security Advisor count for authenticated-executable SECURITY DEFINER functions fell from 50 to 46.
- The full PostgreSQL 17 database workflow passed, including privilege boundaries, wrapper-based customer linking, owner checkout allocation, calendar-block RPCs and the concurrency suites.

This is database privilege hardening, not production deployment. No CBBS Worker, domain, Edge Function or owner identity has been provisioned.


## 8. API schema, function and direct-grant boundary review — 29 December 2026

A second live privilege audit reviewed all public and private application functions and relations after the private-table RLS and unrouted-RPC migrations.

| Control | Verified result |
|---|---:|
| Public application relations | 30; all 30 tables have RLS enabled |
| Private application relations | 6; all 6 tables have RLS enabled |
| Public functions executable by anon | 0 |
| `app_private` functions | 23 |
| `app_private` functions executable by anon | 0 |
| `app_private` functions executable by authenticated | 1 |
| `app_private` functions executable by service_role | 0 |
| `app_private` tables with direct anon/authenticated/service_role privileges | 0 |
| `app_private` schema USAGE | anon: no; authenticated: yes; service_role: no |

The only authenticated-executable helper in `app_private` is `app_private.is_owner()`. It is used by authenticated-role RLS policies to enforce the owner role and AAL2 requirement; removing its EXECUTE grant would break those policy checks. Its source calls the separate owner-identity check and verifies the JWT assurance level. The schema is not granted to anon or service_role.

The five relations with anon table privileges are the public service catalogue only: `service_categories`, `services`, `service_price_versions`, `service_addons` and `service_addon_price_versions`. The grants are SELECT-only; their RLS policies expose only published categories, active services/add-ons and currently valid prices. No anon INSERT, UPDATE or DELETE privileges were found.

The 46 authenticated-executable public SECURITY DEFINER functions remain the intentionally supported API surface: 43 owner functions with `app_private.is_owner()`, two customer functions scoped to `auth.uid()`, and the caller-specific `cbbs_owner_mfa_status()`. All 46 pin `search_path=pg_catalog`. Four other owner functions were removed from direct browser-role execution by migration `20261229095500_cbbs_restrict_unrouted_owner_rpcs`.

No additional database privilege change was indicated by this audit. The result is a live privilege/configuration review, not a penetration test or deployed browser end-to-end test.


## 9. Database performance and health review — 29 December 2026

The managed Supabase performance and health checks were reviewed after the security hardening.

| Finding | Count / result | Assessment |
|---|---:|---|
| Health checks | No findings | No health issue was returned by the completed check |
| Multiple permissive RLS policies | 5 | Limited to the five public service-catalogue tables |
| Unindexed foreign keys | 28 | Informational; candidate for workload-led review |
| Unused indexes | 36 | Informational; not a basis for removal without production workload evidence |

The five multiple-policy warnings arise because the authenticated role receives both owner-management access and public catalogue-read access on the service catalogue. The anonymous role has only the catalogue-read policy. Removing one policy without replacing its semantics could either block signed-in customers from reading the catalogue or weaken owner-only writes/deletes. The policies were therefore left unchanged.

Database statistics at review time showed:

- Database size: approximately 14 MB.
- Estimated live rows across the 36 application tables: approximately 30.
- Statistics reset timestamp: 17 December 2026.
- 90 of 97 tracked application indexes had zero recorded scans since the statistics reset.

This is not a representative production workload. The application has no provisioned owner/customer Auth accounts and no real customer booking history. An index showing zero scans in this state is not evidence that it is safe to drop. Likewise, adding all 28 suggested foreign-key indexes without reviewing actual query paths would add write and storage overhead without a demonstrated benefit.

**Decision:** no performance DDL was applied. Preserve the existing indexes and policy semantics until production query volume, query plans and table growth provide evidence for selective tuning. Reassess the foreign-key candidates and catalogue policy plan after end-to-end smoke tests and initial real usage.
