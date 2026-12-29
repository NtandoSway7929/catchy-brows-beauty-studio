# CBBS Supabase release-readiness review

**Review date:** 29 December 2026  
**Target:** Catchy Brows Beauty Studio Web  
**Supabase project:** `bvqelwkeoqfzdacaoerp`  
**Region:** `eu-west-1`  
**PostgreSQL:** `17.12.0.010` (PostgreSQL 17)  
**Review mode:** Historical baseline below; see current-state notice for the post-migration update.

> **Current-state notice — 29 December 2026:** The historical baseline and advisor sections below describe the project before its first CBBS migration deployment. The live project now has all 56 repository migrations applied, 30 public application tables and all six internal `app_private` application tables with RLS enabled. The four unrouted owner SECURITY DEFINER functions no longer grant direct execution to `anon` or `authenticated`; 46 authenticated-executable SECURITY DEFINER functions remain for the approved owner/customer/MFA API surface. No Edge Functions, Cloudflare Worker, production secret, custom domain or Worker route has been deployed. See CBBS-POST-DEPLOYMENT-SECURITY-REVIEW.md for the verified live state and remaining gates.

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

The latest source head for this privilege-hardening milestone is `049b0e6a7750a045b0fef9520c2d697cb757e25a`. The complete required pull-request workflow completed successfully:

- [PostgreSQL 17 database migrations, Edge Function checks/tests and regressions](https://github.com/NtandoSway7929/catchy-brows-beauty-studio/actions/runs/52495343190)
- [All required pull-request checks, including Worker and GitHub Pages](https://github.com/NtandoSway7929/catchy-brows-beauty-studio/actions/runs/52495351901)

The database workflow uses disposable PostgreSQL 17 and mocked/local Edge Function tests. The Worker test uses the local Workers runtime with mocked Supabase calls. The website workflow tests lint and a static export. These are repository-source checks, not evidence that any managed migration, function, Worker, website, provider, DNS record or schedule has been deployed.

## Notification provider readiness

The current provider decision and technical controls are documented in [CBBS-NOTIFICATION-PROVIDER-READINESS.md](CBBS-NOTIFICATION-PROVIDER-READINESS.md).

The source includes independently gated email and WhatsApp release controls, owner backlog reconciliation, a Brevo transactional email adapter and delivery webhook/reconciliation. Both channels remain disabled until separately approved. Brevo account credentials, sender-domain DNS authentication and a webhook secret have not been configured. WhatsApp Cloud API is a candidate only; its provider adapter, approved utility templates and credentials are not implemented.

The raw event-quote bearer token is generated client-side and only its hash is stored in the database. Automatic delivery of quote links therefore remains manual until a secure one-time server-side handoff is designed and tested.



## Reachable Git-history secret scan — 29 December 2026

The dedicated [CBBS Git-history secret-pattern scan](CBBS-GIT-HISTORY-SECRET-SCAN.md) covers **635 distinct commits reachable from the ten branch heads** enumerated during this review. All 637 commit-diff retrievals completed successfully. No confirmed live credential was found. The Brevo-shaped value was the explicit synthetic test string `xkeysib-test-key-that-is-not-real`; long access/refresh-token and password assignments were confined to session-broker test fixtures.

The scan's scope and limitations are documented: tags could not be enumerated through the connected read interface, unreachable/deleted refs and binary objects were not scanned, and the result is not a substitute for a dedicated Gitleaks/TruffleHog full-ref scan. The GitHub connector did not expose native secret-scanning configuration or alert results. No secret rotation, Git rewrite or production change was made.

## Live security-advisor and public repository review — 29 December 2026

The latest live Supabase security check and the read-only privilege review are documented in [CBBS-LIVE-SUPABASE-SECURITY-REVIEW.md](CBBS-LIVE-SUPABASE-SECURITY-REVIEW.md).

The advisor reports 46 authenticated-executable `SECURITY DEFINER` functions and ten RLS-enabled tables without policies. The 46 functions were inspected: all deny `anon`, use `search_path = pg_catalog`, and are constrained as 43 owner RPCs with owner identity plus AAL2 checks, two customer identity-scoped functions, and one owner MFA-status endpoint. The ten tables have no direct table privileges for `anon` or `authenticated`; the no-policy configuration is a deliberate deny-by-default boundary. These generic lint warnings remain visible and must be re-reviewed when access grants or helper logic change.

The PR #25 patch scan covered all 235 changed-file patches. It found no confirmed live credential in the checked additions. The only key-shaped value was the synthetic Brevo test fixture `xkeysib-test-key-that-is-not-real`. Test recipient addresses and phone-like values were confined to test fixtures. One unnecessary connected-profile email was removed from the public provider review. This is not a complete scan of all repository history; a dedicated history scan remains recommended before production approval.

No live database access configuration, table grants, RLS policies, functions or provider resources were changed during this review. The review does not close the outstanding legal, cross-border, provider acceptance, owner provisioning, Worker deployment, backup/restore or notification activation gates.

## Cross-border and privacy controls

The dated [provider contractual and transfer review](CBBS-PROVIDER-CONTRACT-REVIEW.md) records the current public Supabase, Cloudflare and GitHub terms and separates them from account-specific evidence. A fresh live check reconfirmed the Supabase CBBS organisation and Free plan, its active `eu-west-1` project, and the dedicated authenticated Cloudflare connection. Neither connector exposes the contractual customer identity or accepted-agreement history. **The missing evidence does not prove that no DPA is in force:** Supabase’s published DPA is incorporated into the Terms of Service and takes effect with the underlying agreement, while the Supabase Terms may take effect through access/use; Cloudflare’s Self-Serve Agreement may also take effect through access/use, but its DPA states that its own effective date is when signed or otherwise agreed. The exact entity, authority, effective versions and dates therefore remain unverified. This remains a P0 gate.


Specific findings: Supabase's DPA uses a 48-hour notification target where feasible after it becomes aware of a defined/confirmed Security Incident, and permits up to 365 days for specified system-log retention after a Deletion Event. Cloudflare DPA v6.4 is effective 3 April 2026 if accepted under the applicable Main Agreement; its subprocessor objection period is ten days after notice. GitHub's repository is public and under a User account; GitHub DPA applicability to a CBBS legal entity is unverified. Do not treat these public templates as executed CBBS agreements or as section 72 legal approval.

Additional contractual controls: both the currently published Cloudflare Self-Serve terms and the version scheduled to take effect on 15 January 2027 restrict collection/processing of personal or business card information on Internet Properties receiving Cloudflare Free Services. CBBS must keep card entry off those properties and use a genuinely provider-hosted checkout unless Cloudflare gives express written permission. GitHub's Terms of Service section D.4 license repository content to GitHub and affiliates for service development/improvement, including AI training; section J.3's individual-account AI-input/output opt-out does not remove that D.4 licence for repository content. The CBBS repo is public, so all committed code/content is also publicly viewable and forkable. This is not evidence that Supabase customer rows are sent to GitHub. Keep customer Personal Information and secrets out of the repository, issues, PRs and CI logs.

The website source also includes optional Cloudflare Turnstile checks on guest intake. Production activation depends on configuration and is unverified. When enabled, Turnstile processes anti-bot signals (IP, TLS fingerprint, User-Agent, site key and origin), not the form contents. Cloudflare describes itself as processor for website protection and as a separate controller for improving Turnstile detection. The draft Privacy Policy now explains this distinction and links the Turnstile Privacy Addendum. Verify the deployed site key, applicable Free Services terms and processing locations before enabling online intake.

Additional execution-location and backup-runner findings have been added to the POPIA assessment and provider review. Supabase Edge Functions execute near the caller by default; the website requests `forceFunctionRegion=eu-west-1` for the three public intake/quote routes, and each handler now checks the runtime-injected `SB_REGION` value. A non-EU invocation receives HTTP 503 before body parsing, Turnstile, rate limiting or business RPCs. Unit tests simulate another region and verify no downstream calls occur. This enforces where the handler's business logic runs, but it does not guarantee that the global API gateway did not receive/route the request first, nor localise platform logs, telemetry or support. After deployment, verify `x-sb-edge-region: eu-west-1` for normal requests and non-EU rejection before live enquiries.

The prepared GitHub Actions backup job temporarily processes plaintext database exports and, where present, Storage object bytes on a GitHub-hosted `ubuntu-latest` runner before encrypting them for R2. The runner's geographic region is not pinned in workflow configuration and the applicable GitHub agreement/DPA and POPIA transfer ground remain unverified. The workflow now requires both `CBBS_BACKUP_ENABLED=true` and `CBBS_BACKUP_GITHUB_RUNNER_APPROVED=true`. Keep both unset or false; the second variable is an execution safeguard, not legal approval. No backup was run and no live customer data was processed by the runner.



The unsigned [CBBS–Swayphics Operator and Personal Information Processing Agreement draft](CBBS-SWAYPHICS-OPERATOR-AGREEMENT-DRAFT.md) is now available for legal and party review. It is not executed and does not authorise production processing. Exact legal identities, authority to sign, fees/liability terms, provider agreements, retention schedule and section 72 assessments remain open.

A separate [CBBS data retention and deletion decision register](CBBS-DATA-RETENTION-REGISTER.md) now maps the personal-data tables, current expiry behaviour and linked/append-only records. It deliberately assigns no fixed periods pending approval by the responsible party and review of tax/accounting/contract duties. There is no general customer deletion workflow, backup lifecycle rule or full notification-payload purge in production. No data was deleted and no retention automation was enabled.

A preliminary technical/legal issue register is documented in [CBBS-POPIA-CROSS-BORDER-ASSESSMENT.md](CBBS-POPIA-CROSS-BORDER-ASSESSMENT.md). It distinguishes Supabase's EU project region and out-of-region support/telemetry, Cloudflare's EU-restricted R2/Durable Object state from global Worker ingress, and GitHub Pages' sensitive-transaction warning. It is not legal sign-off; contracting-entity verification, written operator terms and a section 72 legal determination remain P0 release gates.


The Supabase project is in `eu-west-1`; the proposed Cloudflare Durable Object namespaces for session and authentication rate-limit storage are restricted to the EU jurisdiction in Worker source configuration. This is cross-border processing for a South African business and requires a CBBS-specific POPIA section 72 assessment and contractual safeguards. The Worker is source-only and has not been deployed.

Before production, review data location, provider DPAs/subprocessors, retention/deletion, data-subject request handling, breach response, minimum data disclosed to each provider, and the GitHub Pages sensitive-transaction guidance. No legal-compliance conclusion is made by this technical review.

## Updated production release gates — 29 December 2026

All 56 repository migrations have now been applied to the managed CBBS project. The two private notification tables have RLS enabled, and the four owner functions without Worker routes have had direct browser-role EXECUTE privileges revoked. The remaining order is:

1. Complete the approved encrypted backup and isolated managed-project restore rehearsal before any further production data or identity provisioning. PITR is not available on the current Free plan; the GitHub-hosted runner path must remain disabled until its separate contractual and POPIA transfer gate is approved.
2. Complete review and merge of PR #25; the branch is still draft and the website source migration is not on main.
3. Register and verify the CBBS first-party domain, then create its Cloudflare zone and DNS records. The requested catchybrowsbeautystudio.co.za domain was confirmed available, not registered, by the ZARC WHOIS lookup on 29 December 2026.
4. Deploy cbbs-session-broker, configure its origin, Supabase URL, publishable/anon API key and 32-byte encryption secret using secure secret provisioning, then attach the same-host /api/* route.
5. Deploy the six Edge Functions and configure only their individual required secrets. Verify `x-sb-edge-region: eu-west-1` on first-party appointment, event-enquiry and quote requests, and test that a non-EU invocation is rejected before any business processing. Obtain legal acceptance of the remaining gateway/logging/support processing before live enquiries. Keep scheduled jobs and external notifications disabled until their separate gates pass.
6. Provision the verified owner identity and TOTP factor only after the owner has been verified out-of-band.
7. Run end-to-end tests through the actual first-party HTTPS hostname for cookie issuance/expiry, sign-in, token refresh, TOTP, sign-out, CSRF/origin rejection, owner AAL2 and customer isolation.
8. Complete POPIA section 72 cross-border assessment, GitHub Pages sensitive-transaction review, production monitoring, restore rehearsal and incident-response approval.

No item above is considered complete solely because the repository workflow passed; live deployment verification is required.


### Private notification table RLS — 29 December 2026

Migration `20261229094535_cbbs_harden_private_notification_tables` has been applied and committed. Both `app_private.notification_channel_release_gates` and `app_private.notification_channel_backlog_decisions` now have RLS enabled. No direct API-role grants or RLS policies were added, and FORCE ROW LEVEL SECURITY was not enabled, preserving the intended postgres-owned internal function access path. Live checks confirmed the flags and grants.


### Backup and recovery status — 29 December 2026

The connected Supabase organization is confirmed to be on the Free plan. Supabase's current documentation limits automatic daily backups to Pro, Team and Enterprise plans; PITR is a paid add-on for those plans. The current Free project therefore needs manual exports and off-site copies.

Supabase's current CLI guide explicitly documents managed-to-managed logical backup and restore using roles, schema and full database data imported into a new Supabase project. The data export includes Auth records and Storage metadata; the self-hosted restore guide confirms that password hashes, MFA factor secrets and active refresh tokens are included. The project-specific schema export is followed by the full data export, roles, and a separate migration-history export to preserve the 56 applied migration records. The live application has 28 foreign-key constraints referencing `auth.users`; restoring Auth and application data together preserves UUID relationships.

The preparatory GitHub Actions workflow now pins Supabase CLI 3.6.0 and includes a conditional Storage object-copy path. When Storage objects exist, it uses separately stored Supabase S3 credentials and pinned rclone 1.76.1 to copy each bucket to a unique backup-specific prefix in the dedicated CBBS R2 bucket. It uses rclone crypt v1 so Storage file contents and object/bucket names are client-side encrypted before transfer; versioned secrets `CBBS_STORAGE_BACKUP_CRYPT_PASSWORD_V1` and `CBBS_STORAGE_BACKUP_CRYPT_PASSWORD2_V1` are required in GitHub Actions and must also be kept offline. Rclone crypt does not hide object length or modification time, and `--metadata` preserves required application metadata. It checks bucket inventory/counts/bytes through the decrypting remote and verifies file contents using `rclone check --download`, which compares downloaded plaintext bytes. Standard filename encryption has a practical per-segment limit of about 143 characters. It fingerprints all Storage bucket/object metadata before the copy and after the database dump; if metadata changes during the backup window, the workflow aborts. The fingerprint omits only `last_accessed_at`, which can change as objects are read. The encrypted database archive contains a manifest mapping each logical bucket to its encrypted R2 prefix. Restore requires restoring the database first, then copying files back through the same crypt v1 configuration using `--metadata --ignore-times` and verifying them again. CI parses the workflow YAML, syntax-checks each embedded Bash script with `bash -n`, and runs a credential-free rclone crypt encrypt/decrypt round-trip against a temporary local backend. This verifies the encryption configuration and byte-comparison logic, but no real Supabase/R2 S3 transfer or file restore has been performed.

The workflow fails closed when Vault secrets exist because the project's encryption root key is not exported in the backup. The live project has `supabase_vault` 0.3.2 installed but zero `vault.secrets` rows. Project-level Auth settings/API keys, Edge Functions, Realtime settings, extensions/integrations, and R2 retention still require separate recovery/reconfiguration work. No off-site backup or isolated managed-project restore has been completed. See [CBBS-DATABASE-BACKUP-RECOVERY-RUNBOOK.md](CBBS-DATABASE-BACKUP-RECOVERY-RUNBOOK.md).

No GitHub backup secrets/variables have been configured, no dedicated CBBS Cloudflare account/R2 destination has been verified, and no workflow export/upload has been performed. Keep `CBBS_BACKUP_ENABLED` unset or `false`. Do not provision the first owner Auth identity or accept customer data until a genuine encrypted backup and managed-project restore rehearsal succeed.

### Unrouted owner-function grants — 29 December 2026

The applied migration `20261229095500_cbbs_restrict_unrouted_owner_rpcs` removed `PUBLIC`, `anon` and `authenticated` EXECUTE on four owner SECURITY DEFINER functions that are not exposed by the Worker allowlist. Existing `service_role` grants and the postgres-owned internal helper call path remain intact. Live permission checks confirm the four functions deny direct browser-role execution; the supported verified-email wrapper remains callable by authenticated owners. The Security Advisor's authenticated-executable SECURITY DEFINER count is now 46, down from 50.

This is not a production-ready website deployment: the domain is unregistered, no Worker or Edge Functions are deployed, and the owner identity is not provisioned.
