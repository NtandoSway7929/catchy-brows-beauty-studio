# CBBS Supabase release-readiness review

**Review date:** 28 December 2026  
**Target:** Catchy Brows Beauty Studio Web  
**Supabase project:** `bvqelwkeoqfzdacaoerp`  
**Region:** `eu-west-1`  
**PostgreSQL:** `17.12.0.010` (PostgreSQL 17)  
**Review mode:** Read-only; no production schema, deployment, secret or schedule changes were made.

## Live project baseline

The connected CBBS project reports `ACTIVE_HEALTHY`. Direct catalogue inspection confirms:

- No application tables or views exist in `public`.
- The `app_private` and `supabase_migrations` schemas do not exist.
- The `supabase_migrations.schema_migrations` history table is absent and Supabase reports zero tracked migrations.
- No Edge Functions are currently deployed.
- Supabase Vault is installed (`0.3.2`). `pg_cron` and `pg_net` are available in the extension catalogue but are not installed.
- The existing `ensure_rls` event trigger is enabled and references `public.rls_auto_enable()`.

This establishes that the CBBS application schema and functions in PR #25 have not yet been installed in this project. The project is healthy but not application-release-ready.

## Current Security Advisor findings

The Security Advisor currently reports two warnings for the same existing function:

1. `anon` can execute `public.rls_auto_enable()`.
2. `authenticated` can execute `public.rls_auto_enable()`.

The catalogue confirms the function is `SECURITY DEFINER`, its `search_path` is pinned to `pg_catalog`, and its current ACL grants execution to `PUBLIC`, `anon` and `authenticated`. The function is also registered as the enabled `ensure_rls` event trigger.

The initial migration, `20261221180000_cbbs_database_foundation.sql`, contains:

```sql
revoke all on function public.rls_auto_enable() from public, anon, authenticated;
```

That is the intended remediation and preserves the PostgreSQL event-trigger mechanism. After applying the initial migration, rerun the Security Advisor and verify that both warnings have cleared. Do not mark this item resolved until the live advisor confirms it.

The current `get_issues` scan reports no additional performance or health findings; security checks are complete and show the two warnings above.

## Release order

1. **Review and merge PR #25.** It is currently open, draft and mergeable. Do not apply its migrations while it remains an unmerged draft.
2. **Capture a pre-release backup/restore point** and confirm the target project ID is `bvqelwkeoqfzdacaoerp`.
3. **Apply the repository migrations in timestamp order.** The initial migration creates the CBBS database foundation and removes the direct API grants on `rls_auto_enable()`. Subsequent migrations add the business workflows, policies, notification queues and owner operations.
4. **Verify the deployed schema.** Check that the expected public tables, `app_private` objects, RLS policies, indexes and function grants exist; confirm migration history is populated and direct table access remains closed to API roles.
5. **Rerun Supabase Security, Performance and Health checks.** Confirm both `rls_auto_enable()` warnings are resolved and review any newly surfaced findings rather than suppressing them.
6. **Deploy the Edge Functions** declared in `supabase/config.toml`: `cbbs-public-appointment-intake`, `cbbs-notification-dispatch` and `cbbs-owner-summary-scheduler`. Configure their dedicated secrets only after their associated migrations are present. Never put a service-role key in GitHub Pages or browser code.
7. **Run controlled smoke tests** for public appointment intake, owner sign-in and RLS boundaries, notification inbox, training management and the summary scheduler. Confirm that internal owner inbox records cannot be claimed by the external email/WhatsApp worker.
8. **Keep scheduled owner summaries disabled** until the summary migration and Edge Function are deployed and GitHub's `CBBS_OWNER_SUMMARY_WORKER_URL` and `CBBS_OWNER_SUMMARY_WORKER_SECRET` secrets plus `CBBS_OWNER_SUMMARIES_ENABLED=true` are configured. The schedule runs daily and weekly at 20:00 South Africa time.
9. **Keep email/WhatsApp provider delivery and payment gateways disabled** until the relevant provider, secrets, delivery-consent configuration and independent tests are approved.

## Scheduling and extension decision

The owner summary implementation uses GitHub Actions at 18:00 UTC (20:00 SAST), with separate concurrency groups for the Sunday daily and weekly invocations. It does not require `pg_cron` or `pg_net`. Do not install extensions solely for these summaries.

## Verification evidence

PR #25 commit `b98e185a634ea92c8d44ce0f8b28453b6eb3d19b` passed:

- [PostgreSQL 17 database foundation and regression suite](https://github.com/NtandoSway7929/catchy-brows-beauty-studio/actions/runs/52317135927)
- [Website lint and GitHub Pages static export](https://github.com/NtandoSway7929/catchy-brows-beauty-studio/actions/runs/52317136041)

These runs validate the repository implementation against disposable PostgreSQL 17 and the website build. They do not indicate that the live CBBS Supabase project has been migrated or deployed.


## Notification provider readiness

The current provider decision and technical release gates are documented in [CBBS-NOTIFICATION-PROVIDER-READINESS.md](CBBS-NOTIFICATION-PROVIDER-READINESS.md).

The research recommends Brevo Transactional Email as the first email candidate (free tier with 300 sends/day, with a visible provider sticker) and Meta direct WhatsApp Cloud API as the WhatsApp candidate (per-delivered-message pricing, approved utility templates and explicit recipient opt-in). This is not a provider account approval or deployment instruction.

The current dispatcher remains disabled. It has one all-or-nothing transport-ready flag, and the event quote raw bearer token cannot be recovered from the database because only its hash is stored. Both issues must be addressed before automated provider delivery is enabled. POPIA section 72 and provider DPAs/subprocessors require an independent review.
