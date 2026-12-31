# CBBS managed Supabase preflight — 27 December 2026

**Review type:** Read-only production inspection  
**Project:** Catchy Brows Beauty Studio Web (`bvqelwkeoqfzdacaoerp`)  
**Region:** `eu-west-1`  
**Database:** PostgreSQL 17.12  
**Application release status:** Not installed; draft implementation remains in PR #25.

## Observed production state

The Supabase project reported `ACTIVE_HEALTHY`.

Read-only inventory returned:

- Application migration history: zero entries.
- Tables in `public` and `app_private`: zero.
- Deployed Edge Functions: zero.
- Supabase security/performance/health checks: all three categories reported `complete`.

This means the CBBS application schema in PR #25 has not been applied to this project. Passing GitHub CI validates the disposable PostgreSQL 17 test database, not production schema installation or a live application integration.

## Existing Security Advisor finding

The current Security Advisor reported two warning checks for the same function:

- `anon_security_definer_function_executable`
- `authenticated_security_definer_function_executable`

Both identify `public.rls_auto_enable()`.

A read-only catalogue inspection confirmed:

- Function owner: `postgres`.
- Function type: `SECURITY DEFINER`.
- Function search path: `pg_catalog`.
- Existing event trigger: `ensure_rls`, on `ddl_command_end`, enabled.
- Direct `EXECUTE` grants currently include `PUBLIC`, `anon`, `authenticated`, `postgres`, and `service_role`.

The function's purpose is to enable RLS on new tables in the `public` schema when the database event trigger fires. It is not intended to be a callable customer-facing RPC.

The first CBBS foundation migration in PR #25 includes:

```sql
revoke all on function public.rls_auto_enable()
  from public, anon, authenticated;
```

It does not drop or disable the platform's `ensure_rls` event trigger. The disposable PostgreSQL regression suite applies that revocation, creates a new `public` table, and asserts that the event trigger still enabled RLS. The same suite also rejects exposed SECURITY DEFINER functions outside explicit allowlists.

This is consistent with Supabase's event-trigger guidance and its API security guidance to narrow function EXECUTE grants. It still requires a post-migration confirmation in the managed project; do not mark the live warnings resolved before that check is run.

References:

- [Supabase: Event Triggers](https://supabase.com/docs/guides/database/postgres/event-triggers)
- [Supabase: Securing your API](https://supabase.com/docs/guides/api/securing-your-api)
- [Supabase: Database functions](https://supabase.com/docs/guides/database/functions)
- [Supabase Security Advisor finding: anonymous SECURITY DEFINER execution](https://supabase.com/docs/guides/database/database-linter?lint=0028_anon_security_definer_function_executable)

## Public appointment intake release position

The current draft implementation introduces a server-side Edge Function and revokes direct `anon` and `authenticated` execution of the appointment-creation RPC. The Edge Function requires an exact configured Origin, Cloudflare Turnstile Siteverify success for the configured hostname and action, then a service-role-only HMAC rate-limit check before appointment creation.

The new function has not been deployed. The new database migration has not been applied. The live project has no Edge Functions.

Before activation:

1. Configure the Cloudflare Turnstile widget for the intended public website hostname and action `cbbs_appointment_request`.
2. Add the Turnstile public site key as the GitHub Actions repository variable `NEXT_PUBLIC_TURNSTILE_SITE_KEY`.
3. Configure the function-only secrets in the CBBS Supabase project: `TURNSTILE_SECRET_KEY`, `CBBS_ALLOWED_ORIGIN`, `CBBS_TURNSTILE_EXPECTED_HOSTNAME`, and a new random `CBBS_RATE_LIMIT_HMAC_SECRET`.
4. After the managed migration review and approved installation, deploy the Edge Function.
5. Verify that the hosted Edge Function receives the genuine visitor IP in `cf-connecting-ip`. The handler intentionally fails closed if that header is absent; it does not trust caller-supplied `X-Forwarded-For` or `X-Real-IP`.
6. Exercise real hosted requests for success, expired/replayed challenge, wrong host/action, invalid service, short-notice date, rate limit and database outage.
7. Confirm the Security Advisor no longer reports the two `rls_auto_enable()` EXECUTE findings, and that the `ensure_rls` event trigger remains enabled and still activates RLS on new public tables.

Cloudflare receives the challenge token and visitor IP for Siteverify. The database stores only a keyed HMAC fingerprint rather than the raw IP. Treat that fingerprint as pseudonymous data and update CBBS's privacy/data-flow documentation before activation.

## Release decision

**Do not deploy the application yet.** The live project is currently healthy but has no CBBS application schema or functions. The pre-existing `rls_auto_enable()` privilege finding is expected to remain visible until the reviewed foundation migration is applied and verified. Managed compatibility, post-migration security checks, Edge Function secrets, Turnstile provisioning and a real hosted end-to-end booking test are still release gates.

No changes were made to the managed Supabase project during this review. No branches were created, no migrations were applied, and no live settings or credentials were changed.
