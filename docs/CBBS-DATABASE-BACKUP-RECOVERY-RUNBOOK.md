# CBBS database backup and recovery runbook

**Review date:** 29 December 2026  
**Project:** Catchy Brows Beauty Studio Web  
**Supabase project:** `bvqelwkeoqfzdacaoerp`  
**Organization plan:** Free  
**Status:** **NOT OPERATIONAL — no backup export, off-site copy or restore rehearsal has been verified.**

## 1. Current verified position

The live Supabase organization is on the Free plan. Supabase's current backup guidance says automatic daily database backups are provided for Pro, Team and Enterprise projects. For Free projects, Supabase recommends regular logical exports using `supabase db dump` and off-site backups.

Point-in-Time Recovery (PITR) is a paid add-on for Pro, Team and Enterprise plans; it is not available on the current Free plan.

The connected Supabase tools expose project, database and migration operations but do not expose a backup inventory or restore-point listing. This review therefore cannot confirm whether manual exports already exist, their dates, completeness, or whether any restore point is usable.

The live project currently has no CBBS Auth users, no Storage buckets and no Storage objects. No owner or customer identity has been provisioned. That reduces the present recovery scope but does not replace a backup plan.

## 2. Supported managed-to-managed database recovery

Supabase's current **Backup and Restore using the CLI** guide (updated 23 November 2026) explicitly documents a logical restore into a new managed Supabase project. This is the recovery route to rehearse for CBBS; it is not restricted to self-hosting.

The export consists of three SQL files:

- **Roles:** `supabase db dump --remote="$OLD_DB_URL" --role-only --file roles.sql`
- **Schema:** `supabase db dump --remote="$OLD_DB_URL" --file schema.sql`
- **Data:** `supabase db dump --remote="$OLD_DB_URL" --data-only --use-copy -x storage.buckets_vectors -x storage.vector_indexes --file data.sql`

The unscoped data export includes database rows from managed schemas, including Auth users/identities/factors/sessions and Storage metadata. The separate Auth/Storage schema dump is for inspecting application-defined policies/triggers on managed tables; do not restore the entire managed schema definition. Supabase's platform-to-self-hosted guide explicitly confirms that the data export contains password hashes, MFA factor secrets and active refresh tokens; the managed-project guide uses the same data-export pattern. Treat the archive as highly sensitive.

Before encryption, the workflow also enumerates ordinary tables in `public`, `app_private`, `auth` and `storage` and checks that every non-empty relation has a corresponding `COPY` entry in `data.sql`. It excludes only the two vector-specific Storage tables that the documented managed-project restore command explicitly excludes. The `supabase_migrations` history is checked separately. This is a fail-closed completeness guard: if a non-empty source table is absent from its export, the backup job stops rather than uploading an incomplete archive. The inventory query was tested read-only against the live project; the full credentialed dump and content check have not yet run.

To restore to a new managed Supabase project, Supabase documents this command sequence after preparing the target project and connection string:

```sh
psql \
  --single-transaction \
  --variable ON_ERROR_STOP=1 \
  --file roles.sql \
  --file schema.sql \
  --command 'SET session_replication_role = replica' \
  --file data.sql \
  --dbname "$NEW_DB_URL"
```

This import preserves original Auth user UUIDs and the application rows that reference them when the complete source database dataset is restored together. The live CBBS schema has **28 foreign-key constraints referencing `auth.users`**, including customer account links, owner-role assignments, appointment/event/payment attribution and audit records. Restoring Auth and application data as one consistent database snapshot preserves those relationships; recreating users with new IDs would not. The project currently has zero Auth users, so no identity records need to be protected yet.

The Supabase guide also recommends separately preserving `supabase_migrations` schema and data if the project uses CLI-managed migration history. The current CBBS workflow now exports both migration-history files alongside roles/schema/data. CBBS has 56 applied migrations in its live project; the restore rehearsal must verify the migration history row count and confirm that subsequent `supabase db push` operations do not reapply already-deployed migrations.

### What the restore does not carry automatically

A managed-project restore is a database restore, not a complete project clone. Supabase identifies the following as requiring separate configuration or transfer:

- Storage object bytes (only bucket/object metadata is restored).
- Edge Functions.
- Auth settings and API keys, including provider setup and redirect configuration.
- Realtime settings/publications, database settings and extensions, integrations and other project settings.
- User-defined custom policies/triggers on `auth` and `storage` must be captured and recreated separately if they are not already managed by the CBBS migrations. Supabase recommends checking `supabase db diff --remote` for these customizations.

**CBBS managed-schema customization baseline — 29 December 2026:** A live catalogue review found no RLS policies in either `auth` or `storage`, and no non-internal triggers on Auth tables. The 11 non-internal triggers found on Storage tables all call functions in the `storage` schema owned by `supabase_storage_admin`; these are Supabase-managed Storage service triggers, not CBBS application triggers. No CBBS-specific Auth/Storage policy or trigger currently needs to be recreated. The workflow still retains the managed-schema dump for inspection, and this review must be repeated before any future restore because later application changes could add customizations.

A logical restore into a manually created target also has an encryption-key requirement when the source uses Supabase Vault or pgsodium: the target starts with a different root encryption key. Retrieve the source project's root key while the source is active and copy it to the target using the Supabase Management API before relying on restored Vault/column-encrypted data. Never place that key in the ordinary database archive. The alternative Supabase "Restore to a new project" and Branching flows copy the encryption root key automatically.

### CBBS Vault status

The live database has the `supabase_vault` extension at version `0.3.2`, but a current read-only query found **zero rows in `vault.secrets`**. Therefore, no Vault secret payload currently requires root-key recovery. The project must still preserve and document the root-key retrieval procedure before any Vault secrets or encrypted columns are introduced; the extension being installed is not itself proof that the key is backed up.

### Auth-specific implications

The documented platform restore includes Auth database records, and the self-hosted restore guide confirms that password hashes, MFA factors and refresh-token sessions are part of the data export. The managed-project restore rehearsal must verify that a restored user can authenticate and refresh a session, that the original UUID is retained, and that the MFA factor remains usable. Do not assume API keys, Auth provider settings or previously issued access tokens transfer unchanged; reconfigure project-level Auth settings and test token refresh against the replacement project.

If a database restore is not possible and a user-by-user migration is required, Supabase's Auth migration knowledge base documents `auth.admin.createUser` with an explicit existing UUID and supported bcrypt/Argon2 password hashes. It also warns that OAuth identities need a separate sign-in/linking path and TOTP MFA may require re-enrolment. That is a fallback migration method, not a substitute for the documented database restore.

Supabase documentation:
- Managed project backup and restore: https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore
- Platform-to-self-hosted restore and Auth data details: https://supabase.com/docs/guides/self-hosting/restore-from-platform
- Auth migration, custom IDs and password hashes: https://supabase.com/kb/guides/migrate-from-auth0
- Auth user export: https://supabase.com/docs/guides/auth/managing-user-data

## 3. Storage object files require a separate backup

A database export preserves Storage bucket/object metadata; it does not copy the binary file contents. A usable Storage recovery point therefore needs both:
1. the database metadata export; and
2. a verified off-site copy of the actual object bytes.

Supabase Storage exposes an S3-compatible API. Its generated S3 access keys are server-side credentials that provide access across all buckets and bypass Storage RLS. Keep them in trusted server-side secrets only; never expose them to a browser, commit them to Git, or reuse them as ordinary customer credentials. The workflow reads them from `CBBS_SUPABASE_STORAGE_ACCESS_KEY_ID` and `CBBS_SUPABASE_STORAGE_SECRET_ACCESS_KEY` only when the Storage object count is non-zero.

The backup workflow now includes a conditional object-copy path for non-empty Storage projects. When `storage.objects` contains rows, it uses a dedicated Supabase Storage S3 access-key pair and a pinned rclone 1.76.1 binary to copy each source bucket into a unique prefix in the dedicated CBBS R2 bucket:

```text
storage/<backup-id>/<bucket-name>/
```

The workflow uses `rclone copy --metadata` through an rclone crypt remote. This encrypts file contents and bucket/object names client-side before any bytes are sent to R2. The crypt password and salt are separate from the database archive's age key and from the R2 access key. Object metadata needed by the application, such as content type and Cache-Control, is copied using `--metadata`. The workflow compares the source bucket inventory to the database bucket list, checks object counts and total bytes through the decrypting crypt remote, and runs `rclone check --download` to compare actual file contents. This is more bandwidth-intensive, but stronger than relying on matching object sizes or provider-specific ETags.

The crypt password pair is stored as GitHub Actions secrets only so the scheduled workflow can encrypt new objects. Keep an offline recovery copy in a separate secure password manager or encrypted offline store. If either password is lost, the corresponding Storage backups cannot be decrypted. Do not store the passwords in the same R2 bucket as the encrypted files. The current encrypted object format is labelled `rclone-crypt-v1` in the encrypted manifest. Do not replace the V1 secret values while any V1 snapshots must remain restorable. A future rotation must introduce a new versioned secret pair and update the workflow/manifest version while keeping the previous pair offline until all backups encrypted with it have expired. Rclone's standard filename encryption has a practical maximum of about 143 characters per path segment; a longer bucket/object path can cause the copy to fail. Rclone crypt encrypts file contents and names, but does not hide file length or modification time, and `--metadata` preserves application metadata needed by CBBS. Keep the R2 bucket private and its access token narrowly scoped.

To protect against concurrent file uploads/replacements/deletions during a backup, the workflow fingerprints the complete `storage.objects` metadata and `storage.buckets` configuration before copying. After the database schema/data export, it calculates the same fingerprints again. If either changes during capture, the job aborts and does not publish the database archive. The fingerprint excludes `last_accessed_at`, because normal reads during copying can update that field without changing the file content. This is a conservative consistency guard; it does not lock customer uploads or replace a controlled maintenance window if the application later permits high-volume Storage writes.

The manifest records each logical source bucket, encrypted destination prefix, object count and byte total. Each scheduled run gets its own prefix, so it does not overwrite the prior backup. Old prefixes are retained until an explicit R2 lifecycle/retention policy is approved.

During a managed-project restore, restore the database first (so the Storage object metadata rows and ownership references exist), then copy each stored bucket snapshot back into its original bucket. Use `--metadata --ignore-times` because metadata rows already exist in the restored database and the target object store may not yet contain the object bytes:

```sh
# Use rclone 1.76.1 or a later compatible release.
# Configure the new managed Supabase project's Storage S3 access key pair.
export RCLONE_CONFIG_PLATFORM_TYPE=s3
export RCLONE_CONFIG_PLATFORM_PROVIDER=Other
export RCLONE_CONFIG_PLATFORM_ACCESS_KEY_ID="<TARGET_SUPABASE_S3_ACCESS_KEY>"
export RCLONE_CONFIG_PLATFORM_SECRET_ACCESS_KEY="<TARGET_SUPABASE_S3_SECRET_KEY>"
export RCLONE_CONFIG_PLATFORM_ENDPOINT="https://<NEW_PROJECT_REF>.storage.supabase.co/storage/v1/s3"
export RCLONE_CONFIG_PLATFORM_REGION="<NEW_PROJECT_REGION>"

# Configure the dedicated CBBS R2 backup bucket.
export RCLONE_CONFIG_R2_TYPE=s3
export RCLONE_CONFIG_R2_PROVIDER=Cloudflare
export RCLONE_CONFIG_R2_ACCESS_KEY_ID="<CBBS_R2_ACCESS_KEY>"
export RCLONE_CONFIG_R2_SECRET_ACCESS_KEY="<CBBS_R2_SECRET_KEY>"
export RCLONE_CONFIG_R2_REGION=auto
export RCLONE_CONFIG_R2_ENDPOINT="https://<CBBS_CLOUDFLARE_ACCOUNT_ID>.eu.r2.cloudflarestorage.com"

# Recreate the exact crypt v1 remote used by the backup job.
export RCLONE_CONFIG_CRYPT_TYPE=crypt
export RCLONE_CONFIG_CRYPT_REMOTE="r2:<CBBS_R2_BUCKET>/storage/<BACKUP_ID>"
export RCLONE_CONFIG_CRYPT_FILENAME_ENCRYPTION=standard
export RCLONE_CONFIG_CRYPT_DIRECTORY_NAME_ENCRYPTION=true
export RCLONE_CONFIG_CRYPT_PASSWORD="$(rclone obscure "$CBBS_STORAGE_BACKUP_CRYPT_PASSWORD_V1")"
export RCLONE_CONFIG_CRYPT_PASSWORD2="$(rclone obscure "$CBBS_STORAGE_BACKUP_CRYPT_PASSWORD2_V1")"

# Restore the bucket bytes after the database has been restored.
rclone copy "crypt:<BUCKET_NAME>" "platform:<BUCKET_NAME>" \
  --metadata --ignore-times

# Compare the decrypted backup against the restored plaintext bucket.
rclone check "crypt:<BUCKET_NAME>" "platform:<BUCKET_NAME>" --download
```

Run the restore in an isolated target, not the live project. Confirm the restored Storage bucket list, object count, file sizes, downloaded checksums, Cache-Control/content-type metadata and owner/authorization behavior. The backup workflow's CI validates YAML, syntax-checks each embedded Bash script, tests the fail-closed destination validator with valid and invalid fixture configurations, and runs a credential-free rclone crypt encrypt/decrypt round-trip against a temporary local backend. The configuration tests reject malformed account IDs, any bucket other than `cbbs-production-backups`, non-EU or account-mismatched endpoints, and missing required credentials. This validates the encryption configuration and file-content comparison logic, but not real Supabase/R2 S3 compatibility; no live S3 transfer or file-restore rehearsal has been completed.

Supabase documentation:
- Storage S3 authentication and server-only key warning: https://supabase.com/docs/guides/storage/s3/authentication
- Download/copy Storage objects: https://supabase.com/docs/guides/storage/management/download-objects
- Supabase platform Storage copy using S3/rclone: https://supabase.com/docs/guides/self-hosting/copy-from-platform-s3

## 4. Gated GitHub Actions workflow

The preparatory workflow is committed at `.github/workflows/cbbs-application-database-backup.yml` on the Phase 2 pull-request branch. It is not operational and does not execute until the secrets/variables exist, `CBBS_BACKUP_ENABLED=true` is deliberately set, and the separate `CBBS_BACKUP_GITHUB_RUNNER_APPROVED=true` gate is explicitly set on the default branch after contractual and POPIA review.

The workflow:
- Runs only on `refs/heads/main`, never on pull-request branches.
- Uses Supabase CLI **3.6.0**, follows the current restore guide, and verifies Docker is available because the CLI runs `pg_dump` in a container.
- Checks that the R2 endpoint matches the separately supplied CBBS Cloudflare account ID.
- Copies Storage object bytes to a unique backup-specific R2 prefix when objects exist, verifies object count/bytes and runs `rclone check --download`; it also stops if `vault.secrets` is non-empty because the project encryption root key is not included in the workflow.
- Exports the application-owned schema, full database data (including Auth state and Storage metadata), custom database roles and both `supabase_migrations` schema/data history files. Storage files are stored separately under `storage/<backup-id>/<bucket>/` in R2.
- Exports a separate Auth/Storage customisation SQL file for inspection; it is not a file to restore wholesale.
- Adds a manifest including the live migration-history row count.
- Archives and encrypts all SQL files locally with `age` before upload.
- Uploads only the encrypted archive to a private R2 bucket, downloads it again and compares SHA-256.
- Removes temporary plaintext files and archives from the runner.

The database archive may include Auth password hashes, MFA factor secrets and active refresh tokens. The encryption private key must stay offline and outside GitHub and Cloudflare. The public `age1...` recipient is safe to store in a repository variable; the private key is required to decrypt the archive.

### Additional processing boundary: GitHub-hosted runner

This workflow uses `runs-on: ubuntu-latest`, so GitHub provisions and operates the VM that runs the backup job. The database dump commands write SQL files to the runner's temporary filesystem; the workflow then creates the tar archive and encrypts it with age on that same VM. When Storage objects exist, rclone reads their source bytes and encrypts them through the rclone crypt remote on the runner before uploading ciphertext to R2.

Consequently, **GitHub-hosted compute temporarily processes plaintext CBBS database and Storage data**. The fact that R2 receives only encrypted backup material does not make the complete Supabase-to-runner-to-R2 path end-to-end encrypted against the runner operator. GitHub documents that a fresh VM is provisioned for each hosted job and decommissioned afterwards. This is a useful isolation/lifecycle control, but the `ubuntu-latest` label does not pin the job to a CBBS-approved geographic region. The runner location and the agreement/DPA applicable to this public, user-owned repository remain unverified.

No backup has been exported and this runner has not received live CBBS database or Storage content. Keep both `CBBS_BACKUP_ENABLED` and `CBBS_BACKUP_GITHUB_RUNNER_APPROVED` absent or false until the responsible party/Information Officer and legal adviser document acceptance of this additional provider and transfer path. The second variable is a software gate only; setting it is not a substitute for legal approval. If GitHub-hosted processing is not approved, choose and security-review another controlled backup execution environment before enabling the job. Do not attach a persistent self-hosted runner to this public repository without a dedicated isolation design, because untrusted workflow changes and pull requests must never gain access to production backup credentials.


The workflow is **not a complete production recovery solution yet**. The conditional Storage-copy code has not been executed against real Supabase/R2 credentials, and no file restore has been rehearsed. It does not configure Auth provider settings/API keys, Edge Functions, Realtime settings, Vault root-key handling, R2 retention or lifecycle rules, and has not been run against the live project or restored in an isolated managed target. The workflow's CI validates YAML and Bash syntax, exercises destination configuration validation with positive and negative cases, and self-tests the rclone crypt layer locally. It does not perform a live database export, Supabase-to-R2 transfer, or managed-project restore.

## 5. Workflow configuration prerequisites

## CBBS R2 destination — created 29 December 2026

The dedicated **CBBS** Cloudflare connection was used to create and verify this backup destination:

| Setting | Verified value |
|---|---|
| Cloudflare account nickname | `CBBS` |
| R2 bucket | `cbbs-production-backups` |
| Jurisdiction | `eu` (European Union) |
| Returned bucket location | `EEUR` |
| Location hint supplied at creation | `weur` (a best-effort placement hint, not a data-residency guarantee) |
| Default storage class | `Standard` |
| Managed `r2.dev` public domain | Disabled |
| Public access | Private by default; no public domain was enabled |

The EU jurisdiction is the data-residency control; Cloudflare states that jurisdictional restrictions guarantee data remains stored and processed in the selected jurisdiction. Location hints are best-effort performance hints only. Because the bucket has an EU jurisdiction, the S3 endpoint must include `.eu`:

```text
https://<CBBS_CLOUDFLARE_ACCOUNT_ID>.eu.r2.cloudflarestorage.com
```

Do not use the non-jurisdictional endpoint. The workflow now validates the `.eu` endpoint suffix together with the configured account ID.

A bucket-scoped R2 API token still needs to be created in the CBBS Cloudflare dashboard. Choose **Object Read & Write**, apply it to **this bucket only**, and save its Access Key ID and Secret Access Key directly into GitHub Actions secrets. These S3 credentials are for the GitHub backup runner, not the browser or application. Cloudflare documents bucket-scoped object tokens for S3-compatible object access; they are not account-wide REST API credentials.

GitHub repository **Settings → Secrets and variables → Actions**:

| Type | Name | Value |
|---|---|---|
| Variable | `CBBS_BACKUP_ENABLED` | Leave unset or `false` until all setup and recovery tests are approved |
| Variable | `CBBS_BACKUP_GITHUB_RUNNER_APPROVED` | Leave unset or `false` until GitHub runner processing, location, contractual applicability and the POPIA transfer ground are expressly approved |
| Variable | `CBBS_CLOUDFLARE_ACCOUNT_ID` | `2c1e767e1eb333b1125d2e8bad334db9` (verified CBBS account) |
| Variable | `CBBS_R2_BUCKET` | `cbbs-production-backups` |
| Variable | `CBBS_BACKUP_AGE_RECIPIENT` | Public `age1...` recipient derived from the offline recovery key |
| Secret | `CBBS_SUPABASE_DB_URL` | Supabase Session Pooler PostgreSQL connection string |
| Secret | `CBBS_R2_ENDPOINT` | `https://2c1e767e1eb333b1125d2e8bad334db9.eu.r2.cloudflarestorage.com` |
| Secret | `CBBS_R2_ACCESS_KEY_ID` | Bucket-scoped R2 Object Read & Write access key |
| Secret | `CBBS_R2_SECRET_ACCESS_KEY` | Matching R2 secret access key |
| Secret | `CBBS_SUPABASE_STORAGE_ACCESS_KEY_ID` | Supabase Storage S3 access key ID, required only when Storage objects exist |
| Secret | `CBBS_SUPABASE_STORAGE_SECRET_ACCESS_KEY` | Matching Supabase Storage S3 secret key, required only when Storage objects exist |
| Secret | `CBBS_STORAGE_BACKUP_CRYPT_PASSWORD_V1` | Strong rclone crypt password; required only when Storage objects exist |
| Secret | `CBBS_STORAGE_BACKUP_CRYPT_PASSWORD2_V1` | Separate strong rclone crypt salt/password; required only when Storage objects exist |

Generate both crypt secrets with a password manager using independently random values of at least 32 characters. Save each value in the matching GitHub secret and keep an offline recovery copy separately. These are not the database age decryption key and are not the R2 access keys.

Create the source S3 key pair in the dedicated CBBS Supabase project under **Storage → Configuration → S3**. These credentials can access all Storage buckets and bypass Storage RLS, so keep them in GitHub Actions secrets only and never expose them to website code. The workflow has no need for the Storage S3 key pair while the object inventory is empty. Revoke and rotate the source key if it is exposed.

Generate the age key pair on a trusted machine with:

```sh
age-keygen -o cbbs-backup.agekey
age-keygen -y cbbs-backup.agekey
```

Store only the public `age1...` recipient in GitHub. Keep `cbbs-backup.agekey` offline in a separate secure location. Do not upload it to GitHub or Cloudflare. If the private key is lost, the encrypted database archive cannot be decrypted.

The R2 endpoint/account-ID equality check is only a configuration consistency check. It does not independently prove account ownership. Verify the account ID inside the dedicated CBBS Cloudflare dashboard before adding it to GitHub. CBBS must remain in its own Cloudflare account; do not use the Swayphics Cloudflare account.

The R2 bucket must remain private and must not have public access enabled or an R2 public hostname attached. Limit the R2 access token to the backup bucket and the minimum required object permissions.

## 6. Retention and recovery controls still to decide

No R2 retention policy or bucket lock has been configured. Before enabling the workflow, decide:
- daily backup retention;
- whether a longer-lived weekly/monthly set is required;
- when old backups may be deleted;
- who can read, overwrite or delete backups;
- where the offline decryption key is held and how key loss is prevented.

Cloudflare R2 supports lifecycle expiration rules and bucket locks. Lifecycle rules can automatically delete older objects; bucket locks can prevent deletion/overwrite for a defined period. These are distinct controls and should only be configured after the retention period has been approved. Do not apply a lifecycle rule that could delete the only usable backup.

References:
- R2 object lifecycle rules: https://developers.cloudflare.com/r2/buckets/object-lifecycles/
- R2 bucket locks: https://developers.cloudflare.com/r2/buckets/bucket-locks/

## 7. Required isolated managed-project restore rehearsal

Before provisioning the first owner account or accepting customer data, complete and record all of the following using a separate temporary managed Supabase project. Do not use the live CBBS project as the test target.

1. Verify the GitHub Actions workflow has the correct CBBS Supabase Session Pooler connection, dedicated CBBS Cloudflare account ID, private bucket, age recipient and R2 token.
2. Create one encrypted backup from a trusted default-branch run. Confirm the encrypted object downloaded from R2 has the same SHA-256 as the local encrypted archive.
3. Decrypt the archive using the offline key in a controlled environment. Confirm the manifest and expected SQL files exist, then securely remove the plaintext copy.
4. Create a temporary managed Supabase project on a compatible Postgres version. Enable any non-default extensions and Database Webhooks required by the source project.
5. Restore roles, schema and data using Supabase's documented single-transaction `psql` sequence. Restore the `supabase_migrations` schema and data history as documented, then confirm exactly 56 migration records are present for this current CBBS snapshot.
6. Compare row counts for every application table, `auth.users`, `auth.identities`, `auth.mfa_factors`, `auth.sessions`, Storage bucket/object metadata and the migration history. Verify original Auth UUIDs and all 28 Auth foreign-key relationships.
7. Verify RLS flags/policies, grants, functions, triggers, sequence ownership, default privileges and representative business workflows. Test password sign-in, email/OTP sign-in as applicable, session refresh, MFA challenge/verification and the owner AAL2 protection against the restored Auth state.
8. Reconfigure Auth providers, email templates/SMTP, API keys, callback URLs, Edge Functions, Realtime publications, extensions, database settings and project integrations in the target. Do not copy service credentials or provider secrets into the database archive.
9. If `vault.secrets` or encrypted columns are used at restore time, retrieve the active source encryption root key and transfer it securely to the target through the documented Management API. Currently, the source has the Vault extension installed but zero Vault secret rows.
10. The workflow already contains a conditional S3-compatible Storage copy path for projects with non-empty `storage.objects`; it copies each bucket to a unique R2 prefix using client-side `rclone-crypt-v1`, checks object counts/bytes and downloads file contents for comparison. Before enabling the workflow, execute that path against a dedicated test bucket/project with real Supabase Storage and the separately verified CBBS R2 account, then rehearse restoring those files to an isolated managed Supabase project. Verify object counts, downloaded checksums, content-type/Cache-Control metadata and ownership/access behaviour. The current CBBS project has zero Storage buckets and objects, so this conditional path has not yet been exercised with live S3 credentials.
11. Record recovery point, restore duration, missing items, manual reconfiguration and sign-off. Destroy the temporary target securely after the rehearsal.

A self-hosted restore test alone is insufficient: CBBS needs a successful test on a new managed Supabase project because that is the intended recovery destination.

The current project has zero Auth users, Storage buckets and Storage objects. This is the right time to complete the design without exposing live customer data, but it is not evidence of a tested backup.

## 8. Current release gate

| Control | Verified state |
|---|---|
| Free-plan automatic daily backup | Not available |
| PITR | Not available on current Free plan |
| Managed-to-managed CLI restore procedure | Documented by Supabase; not yet rehearsed for CBBS |
| Database-state workflow source | Updated; latest required PR checks passed on `dc6065ec690c22da2cd23b99d1eaa676591edb8a` |
| Application schema/data export | Not performed |
| 56-row migration history export | Workflow code added; not executed |
| Workflow secrets/variables | Not configured or confirmed |
| GitHub-hosted runner transfer approval | Not established; source requires `CBBS_BACKUP_GITHUB_RUNNER_APPROVED=true`; no runner job has processed live CBBS data |
| Dedicated CBBS Cloudflare R2 destination | Created and API-verified: `cbbs-production-backups`, EU jurisdiction, Standard class, private, `r2.dev` disabled; scoped S3 API token still pending |
| Encrypted off-site copy | Not created |
| Storage object bytes | None currently; conditional rclone copy/check code committed but not tested with live S3 credentials |
| Auth provider/API-key reconfiguration | Not prepared for a replacement target |
| Vault root key | Extension present, zero Vault secrets; workflow fails closed if secrets appear; no export made |
| R2 retention/lifecycle | Not configured |
| Isolated managed-project restore rehearsal | Not performed |

**Production backup readiness remains blocked.** Keep both `CBBS_BACKUP_ENABLED` and `CBBS_BACKUP_GITHUB_RUNNER_APPROVED` unset or `false`. Do not provision the first owner Auth identity or accept customer data until an encrypted backup has been uploaded, Storage file recovery is implemented, a managed-target restore has been rehearsed, and the remaining project-level settings/retention controls are documented.
 
## References

- Supabase Database Backups: https://supabase.com/docs/guides/platform/backups
- Supabase CLI `db dump`: https://supabase.com/docs/reference/cli/supabase-db-dump
- Supabase platform-to-self-hosted restore: https://supabase.com/docs/guides/self-hosting/restore-from-platform
- Supabase Auth migration, custom UUID and password hash import: https://supabase.com/kb/guides/migrate-from-auth0
- Supabase Storage S3 authentication: https://supabase.com/docs/guides/storage/s3/authentication
- Cloudflare R2 API tokens: https://developers.cloudflare.com/r2/api/tokens/
