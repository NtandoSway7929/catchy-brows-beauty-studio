# CBBS Supabase release-readiness review

**Review date:** 28 December 2026  
**Target:** Catchy Brows Beauty Studio Web  
**Supabase project:** `bvqelwkeoqfzdacaoerp`  
**Region:** `eu-west-1`  
**PostgreSQL:** `17.12.0.010` (PostgreSQL 17)  
**Review mode:** Historical baseline below; see current-state notice for the post-migration update.

> **Current-state notice — 28 December 2026:** The historical baseline and advisor sections below describe the project before its first CBBS migration deployment. The live project now has all 54 repository migrations applied, 30 public application tables with RLS enabled, and the app_private schema. No Edge Functions, Cloudflare Worker, production secret, custom domain or Worker route has been deployed. See CBBS-POST-DEPLOYMENT-SECURITY-REVIEW.md for the verified live state and remaining gates.

## Historical baseline before the 28 December 2026 migration deployment

The connected CBBS project reports `ACTIVE_HEALTHY`. Direct catalogue inspection confirms:

- No CBBS application tables or views exist in `public`.
- The `app_private` and `supabase_migrations` schemas do not exist.
- The `supabase_migrations.schema_migrations` history table is absent and Supabase reports zero tracked migrations.
- No Supabase Edge Functions are deployed.
- Supabase Vault is installed (`0.3.2`). `pg_cron` and `pg_net` are available in the extension catalogue but are not installed.
- The existing `ensure_rls` event trigger is enabled and references `public.rls_auto_enable()`.

The CBBS application schema and functions in PR #25 are therefore source-only. The managed project is healthy but not application-release-ready.

## Historical Security Advisor findings before the 28 December 2026 migration deployment

The Security Advisor reports two warnings for the existing function:

1. `anon` can execute `public.rls_auto_enable()`.
2. `authenticated` can execute `public.rls_auto_enable()`.

The catalogue confirms this function is `SECURITY DEFINER`, has a pinned `search_path` of `pg_catalog`, and currently grants execution to `PUBLIC`, `anon` and `authenticated`. It is also registered as the enabled `ensure_rls` event trigger.

The initial migration, `20261221180000_cbbs_database_foundation.sql`, revokes direct execution from those API roles while retaining the event-trigger mechanism:

```sql
revoke all on function public.rls_auto_enable() from public, anon, authenticated;
```

This is a proposed remediation only. After applying the migration in an approved validation environment, verify the actual managed event trigger still functions and rerun the Security Advisor. Do not mark the finding resolved until the live advisor confirms it.

The read-only issue scan reported no additional performance or health findings at the time of review.

## Release order

1. **Complete source review of PR #25.** It is currently open and draft. It must be reviewed and merged before applying its migrations.
2. **Confirm recovery posture.** Verify the target is `bvqelwkeoqfzdacaoerp`, establish an approved backup/restore point and document the rollback/recovery plan. Backup/PITR entitlement and restore readiness have not yet been verified.
3. **Apply migrations in timestamp order** using the approved Supabase migration process. Do not edit applied migrations; any correction must be a new forward-only migration.
4. **Verify the deployed schema and permissions.** Check the expected public tables, `app_private` objects, RLS policies, indexes, sequence/function grants and migration history. Confirm API roles cannot access internal tables/functions directly.
5. **Resolve the existing trigger finding.** Verify that the real `ensure_rls` event trigger continues to work after revoking API execution of `public.rls_auto_enable()`; rerun Security, Performance and Health checks and review all new findings.
6. **Deploy the six Supabase Edge Functions** declared in `supabase/config.toml`:
   - `cbbs-public-appointment-intake`
   - `cbbs-public-event-enquiry`
   - `cbbs-public-event-quote`
   - `cbbs-notification-dispatch`
   - `cbbs-owner-summary-scheduler`
   - `cbbs-brevo-webhook`

   Configure each dedicated secret only after its migration and handler are present. Keep service-role keys and webhook/worker bearer secrets on trusted server-side paths only. The Cloudflare session broker is a separate Worker and is not one of these Supabase Edge Functions.
7. **Provision the first owner through the controlled runbook.** Verify the intended Auth identity out-of-band, complete TOTP, then assign the owner role with an administrator-only operation. Do not create a public self-elevation path.
8. **Run controlled smoke and access-isolation tests** for public appointment/event intake, customer registration and verified linking, owner sign-in/MFA, appointment/reschedule approval, training and event management, notification inbox, payment reconciliation and owner-only RPC/RLS boundaries.
9. **Keep the owner-summary schedule disabled** until its migration and Edge Function are deployed and `CBBS_OWNER_SUMMARY_WORKER_URL`, `CBBS_OWNER_SUMMARY_WORKER_SECRET` and `CBBS_OWNER_SUMMARIES_ENABLED=true` have been deliberately configured. Daily and weekly summaries run at 20:00 `Africa/Johannesburg`.
10. **Keep customer message delivery disabled** until a provider is approved, channel release gates have been reconciled by the owner, credentials and sender identity are configured, and customer consent/template requirements are tested. Email and WhatsApp are independent gates.
11. **Keep the deadline worker disabled** until its scheduler, service-role authentication, idempotency, missed-run recovery and notification handling are deployed and tested. Its database logic is present in the migrations; an operational schedule is not confirmed.
12. **Do not enable payment gateway activity** until the selected provider, webhook verification, checkout flow, EFT process, refund/reversal controls and operational reconciliation have been approved and tested.

## Scheduling and extension decision

The owner-summary implementation uses GitHub Actions at 18:00 UTC (20:00 SAST), with separate concurrency groups for Sunday's daily and weekly invocations. It does not require `pg_cron` or `pg_net`. Do not install extensions solely for these summaries.

The seven-day payment-deadline worker is a separate operational process. It requires its own approved schedule and monitored execution; do not assume that the owner-summary schedule runs it.

## Latest source verification

The latest pull-request head before the documentation-only close-out was `cab622059ed058d8cbaa6415535d71e12ad7ec8a`. All three pull-request workflows completed successfully:

- [PostgreSQL 17 database migrations, Edge Function checks/tests and regressions](https://github.com/NtandoSway7929/catchy-brows-beauty-studio/actions/runs/52371211346)
- [Cloudflare Worker build, TypeScript and synthetic tests](https://github.com/NtandoSway7929/catchy-brows-beauty-studio/actions/runs/52371211441)
- [Website lint and GitHub Pages static export](https://github.com/NtandoSway7929/catchy-brows-beauty-studio/actions/runs/52371211315)

The database workflow uses disposable PostgreSQL 17 and mocked/local Edge Function tests. The Worker test uses the local Workers runtime with mocked Supabase calls. The website workflow tests lint and a static export. These are repository-source checks, not evidence that any managed migration, function, Worker, website, provider, DNS record or schedule has been deployed.

## Notification provider readiness

The current provider decision and technical controls are documented in [CBBS-NOTIFICATION-PROVIDER-READINESS.md](CBBS-NOTIFICATION-PROVIDER-READINESS.md).

The source includes independently gated email and WhatsApp release controls, owner backlog reconciliation, a Brevo transactional email adapter and delivery webhook/reconciliation. Both channels remain disabled until separately approved. Brevo account credentials, sender-domain DNS authentication and a webhook secret have not been configured. WhatsApp Cloud API is a candidate only; its provider adapter, approved utility templates and credentials are not implemented.

The raw event-quote bearer token is generated client-side and only its hash is stored in the database. Automatic delivery of quote links therefore remains manual until a secure one-time server-side handoff is designed and tested.

## Cross-border and privacy controls

The Supabase project is in `eu-west-1`; the proposed Cloudflare Durable Object namespaces for session and authentication rate-limit storage are restricted to the EU jurisdiction in Worker source configuration. This is cross-border processing for a South African business and requires a CBBS-specific POPIA section 72 assessment and contractual safeguards. The Worker is source-only and has not been deployed.

Before production, review data location, provider DPAs/subprocessors, retention/deletion, data-subject request handling, breach response, minimum data disclosed to each provider, and the GitHub Pages sensitive-transaction guidance. No legal-compliance conclusion is made by this technical review.

## Updated production release gates — 28 December 2026

The first 55 migrations have now been applied to the managed CBBS project. The remaining order is:

1. Review whether to revoke the three uncalled authenticated-execution grants that are not represented in the Worker allowlist. The two private notification tables now have RLS enabled without browser-role policies.
2. Complete backup/PITR and restore-readiness verification before any further production data or identity provisioning.
3. Complete review and merge of PR #25; the branch is still draft and the website source migration is not on main.
4. Register and verify the CBBS first-party domain, then create its Cloudflare zone and DNS records. The requested catchybrowsbeautystudio.co.za domain was confirmed available, not registered, by the ZARC WHOIS lookup on 28 December 2026.
5. Deploy cbbs-session-broker, configure its origin, Supabase URL, publishable/anon API key and 32-byte encryption secret using secure secret provisioning, then attach the same-host /api/* route.
6. Deploy the six Edge Functions and configure only their individual required secrets. Keep scheduled jobs and external notifications disabled until their separate gates pass.
7. Provision the verified owner identity and TOTP factor only after the owner has been verified out-of-band.
8. Run end-to-end tests through the actual first-party HTTPS hostname for cookie issuance/expiry, sign-in, token refresh, TOTP, sign-out, CSRF/origin rejection, owner AAL2 and customer isolation.
9. Complete POPIA section 72 cross-border assessment, GitHub Pages sensitive-transaction review, production monitoring, restore rehearsal and incident-response approval.

No item above is considered complete solely because the repository workflow passed; live deployment verification is required.


### Private notification table RLS — 29 December 2026

Migration `20261229094535_cbbs_harden_private_notification_tables` has been applied and committed. Both `app_private.notification_channel_release_gates` and `app_private.notification_channel_backlog_decisions` now have RLS enabled. No direct API-role grants or RLS policies were added, and FORCE ROW LEVEL SECURITY was not enabled, preserving the intended postgres-owned internal function access path. Live checks confirmed the flags and grants.
