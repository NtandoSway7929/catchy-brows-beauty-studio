# CBBS database backup and recovery runbook

**Review date:** 29 December 2026  
**Project:** Catchy Brows Beauty Studio Web  
**Supabase project:** `bvqelwkeoqfzdacaoerp`  
**Organization plan:** Free  
**Status:** **NOT OPERATIONAL — no backup export or restore rehearsal has been verified.**

## 1. Current verified position

The live Supabase organization is on the Free plan. Supabase's current backup guidance says automatic daily database backups are provided for Pro, Team and Enterprise projects. For Free projects, Supabase recommends regular logical exports using `supabase db dump` and keeping off-site backups.

Point-in-Time Recovery (PITR) is a paid add-on for Pro, Team and Enterprise plans; it is not available on the current Free plan.

The connected Supabase tools expose project, database and migration operations but do not expose a backup inventory or restore-point listing. Consequently, this review cannot confirm whether any manual exports already exist, their dates, their completeness, or whether any restore point is usable.

No CBBS Auth owner or customer users have been provisioned yet. That is useful because identity data has not yet been introduced, but it does not replace a backup plan.

## 2. Important limitations of the Supabase CLI dump

The current `supabase db dump` command runs `pg_dump` in a container and excludes Supabase-managed schemas, including `auth`, `storage`, and extension-managed schemas.

It also has two important modes:

- The default dump is schema-only; it does not include table rows or custom roles.
- `--data-only` exports table data for the included schemas. `--role-only` is a separate option for custom database roles.

Therefore, a pair of `public`/`app_private` schema and data dumps is **not a complete Supabase project backup**. It does not preserve Auth users, Auth factors/sessions, Storage objects, or all platform configuration. Storage files need a separate object export. Auth recovery needs a separately designed and tested process, or a managed backup feature that covers the relevant database state.

Do not treat a successful CLI dump as proof that a full project restore is possible.

## 3. Minimum manual application-database export

For a trusted runner, use a Supabase **Session Pooler** connection string supplied as the `SUPABASE_DB_URL` environment variable. GitHub-hosted runners support IPv4, while the project's direct database hostname is IPv6-only unless an IPv4 add-on is enabled. Do not paste a password into a committed file, workflow YAML, command literal or shell history.

Check the installed CLI version and flags first:

```powershell
supabase --version
supabase db dump --help
```

Then, after securely setting `SUPABASE_DB_URL` in the trusted execution environment, ensure any reserved characters in the database username/password are percent-encoded in the connection URL, and export schema, data and custom roles separately:

```powershell
supabase db dump --remote="$env:SUPABASE_DB_URL" --schema public,app_private --file "<SECURE_BACKUP_PATH>\cbbs-schema.sql"

supabase db dump --remote="$env:SUPABASE_DB_URL" --schema public,app_private --data-only --use-copy --file "<SECURE_BACKUP_PATH>\cbbs-data.sql"

supabase db dump --remote="$env:SUPABASE_DB_URL" --role-only --file "<SECURE_BACKUP_PATH>\cbbs-roles.sql"
```

The CLI runs `pg_dump` in a container, so the execution environment needs Docker compatibility. If the local Windows machine does not have that, use the gated GitHub Actions workflow after its secrets, dedicated CBBS R2 destination and recovery prerequisites have been configured. Do not install a heavy local stack solely for this task.

These are still application-schema exports only. The Supabase CLI excludes the managed `auth`, `storage` and extension schemas; a separate Auth/factor and Storage-object recovery path remains necessary. Encrypt the files before upload, keep the destination private, restrict access to the minimum necessary, and keep a separate decryption key outside the storage account. Do not commit dumps to this public GitHub repository or publish them as unencrypted workflow artifacts.

## 4. Recovery requirements before production

Before creating the first owner Auth identity or accepting customer data:

1. Choose an off-site backup destination and retention policy.
2. Execute both schema and data exports and verify non-zero file sizes.
3. Create checksums, encrypt the files client-side, upload them to private storage, and verify the uploaded copies.
4. Document the Auth identity/factor recovery process separately. The CLI dump excludes the `auth` schema.
5. Document and test a separate export/restore path for Storage objects if the application uses Supabase Storage.
6. Rehearse restoring the schema from the committed migrations and the data into an isolated replacement database/project. Do not rehearse on the live CBBS project.
7. Record the recovery point, restore duration, missing items, and successful verification of RLS, grants, functions, triggers and representative business records.

A restore to the existing project replaces its current database state and creates downtime. A restore rehearsal should use an isolated destination. When restoring schema dumps to another Supabase project, review default privileges carefully because the target project's defaults can grant more access than the source.

## 5. Open release gates

| Gate | Current result |
|---|---|
| Automatic daily backups | Not included on current Free plan |
| PITR | Not available on current Free plan |
| Existing manual backup inventory | Not confirmed |
| Schema export | Not performed |
| Application data export | Not performed |
| Auth identity/factor recovery | Not designed or tested |
| Storage object backup | Not confirmed |
| Encrypted off-site storage | Not configured |
| Restore rehearsal | Not performed |

**Production backup readiness remains blocked.** Do not provision the first owner identity or accept customer data until a complete recovery approach has been selected and tested.

## References

- Supabase Database Backups: https://supabase.com/docs/guides/platform/backups
- Supabase CLI `db dump`: https://supabase.com/docs/reference/cli/supabase-db-dump
- Supabase Restore to a New Project: https://supabase.com/docs/guides/platform/clone-project


## 6. Gated application-database backup workflow

A preparatory GitHub Actions workflow now exists at `.github/workflows/cbbs-application-database-backup.yml`. It is committed on the Phase 2 pull-request branch only. It is not currently active: the job requires the repository variable `CBBS_BACKUP_ENABLED=true`, runs only on the default `main` branch, and is not triggered by pull requests.

When deliberately enabled and configured, it is scheduled daily at 02:00 South African time and can also be run manually. The job:

- Uses the Supabase **Session Pooler** connection string (not the direct IPv6-only connection) stored as `CBBS_SUPABASE_DB_URL`.
- Checks that `auth.users`, `storage.buckets` and `storage.objects` are all empty. It stops if any Auth or Storage data exists.
- Dumps only the `public` and `app_private` schemas, their data, and a custom-role export.
- Encrypts the archive locally with `age`, before any transfer.
- Uploads to a private bucket in the **dedicated CBBS Cloudflare account**, then downloads the encrypted object again and compares its SHA-256 checksum.
- Does not upload plain database dumps as GitHub artifacts and does not run on pull-request branches.

### Configuration required before enabling

GitHub repository **Settings → Secrets and variables → Actions**:

| Type | Name | Value |
|---|---|---|
| Variable | `CBBS_BACKUP_ENABLED` | Leave unset or `false` until all configuration and recovery prerequisites are approved; set to `true` only when ready |
| Variable | `CBBS_CLOUDFLARE_ACCOUNT_ID` | Account ID of the separately verified CBBS Cloudflare account |
| Variable | `CBBS_R2_BUCKET` | Name of the private bucket created in the dedicated CBBS Cloudflare account |
| Variable | `CBBS_BACKUP_AGE_RECIPIENT` | Public `age1...` recipient generated from the offline recovery key |
| Secret | `CBBS_SUPABASE_DB_URL` | Supabase Session Pooler connection string for PostgreSQL |
| Secret | `CBBS_R2_ENDPOINT` | `https://<account-id>.r2.cloudflarestorage.com` from the dedicated CBBS Cloudflare account |
| Secret | `CBBS_R2_ACCESS_KEY_ID` | Bucket-scoped R2 Object Read & Write access key |
| Secret | `CBBS_R2_SECRET_ACCESS_KEY` | Matching R2 secret access key |

Keep the matching age **private** key offline, separate from GitHub and Cloudflare. Without it, the encrypted backup cannot be decrypted. Restrict the R2 token to this bucket and do not enable public bucket access or attach an R2 public hostname.

The workflow pins Supabase CLI 3.0.0 for reproducible `--remote=<database-url>` behavior. It requires the R2 endpoint hostname to exactly match the separately declared CBBS Cloudflare account ID; this is a configuration consistency check, not independent proof of account ownership. Verify the account ID in the dedicated CBBS Cloudflare dashboard before entering it.

Generate the encryption key pair on a trusted offline machine with `age-keygen -o cbbs-backup.agekey`, then derive the public recipient using `age-keygen -y cbbs-backup.agekey`. Put only the public `age1...` recipient in the GitHub variable. Keep `cbbs-backup.agekey` offline in a separate secure location; never upload it to GitHub or Cloudflare.

The workflow is intentionally an **application-schema/data snapshot only**. It excludes Supabase-managed Auth and Storage schemas and stops once an Auth user, Storage bucket or Storage object exists. It is not the complete recovery design required for production. A separate Auth/factor and Storage-object recovery method, backup retention policy, decryption check and isolated restore rehearsal remain mandatory.

**Current state:** the workflow is disabled, the required secrets/variables are not confirmed, no CBBS-specific R2 destination has been verified, and no backup export or upload has been performed. Do not change `CBBS_BACKUP_ENABLED` to `true` yet.

References:
- Supabase automated backup workflow and Session Pooler requirement: https://supabase.com/docs/guides/deployment/ci/backups
- Supabase CLI dump options and excluded schemas: https://supabase.com/docs/reference/cli/supabase-db-dump
- Cloudflare R2 API tokens: https://developers.cloudflare.com/r2/api/tokens/
