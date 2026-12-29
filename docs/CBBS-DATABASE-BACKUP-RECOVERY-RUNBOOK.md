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

## 2. What the current Supabase recovery export contains

Supabase's current platform-to-self-hosted recovery guide (updated 16 December 2026) documents a three-part CLI export:

- **Roles:** `supabase db dump --role-only`.
- **Schema:** the default dump of application-owned schemas and database objects. Supabase-managed schema definitions, such as the definitions in `auth` and `storage`, are not recreated from this file.
- **Data:** an unscoped `--data-only --use-copy` dump, excluding the unsupported Storage vector/analytics tables listed in Supabase's guide.

The documented data dump includes Auth database state, including user password hashes, MFA factor secrets and active refresh tokens. It also includes database-stored Storage metadata. Treat this export as highly sensitive: it can contain credentials and active session material, even though it is SQL text.

Supabase also documents a separate `--schema auth,storage` export to inspect custom policies and triggers attached to platform-managed Auth and Storage tables. Do not restore that whole file: extract and review only the custom policies/triggers that belong to the application. Supabase creates and manages the underlying Auth and Storage service tables/functions.

**Important recovery boundary:** Supabase documents this full database export sequence for restoring a platform project to a self-hosted Supabase instance. This runbook does not treat that as proof that a database dump can be imported into a replacement managed Supabase project. A managed-to-managed Auth recovery procedure has not been demonstrated or tested for CBBS. The recovery destination and identity re-provisioning strategy must be settled before the first owner account or customer account is created.

The live CBBS database catalog contains **28 foreign-key constraints referencing `auth.users`**, including customer account links, owner-role assignments, appointment/event/payment attribution and audit records. Preserving the original Auth user IDs is therefore important to preserve the relationships between account identities and business/audit records. A simple CSV export followed by creating replacement users with new IDs would not preserve those relationships by itself; any managed-project reconstruction would need a carefully controlled and rehearsed ID-mapping procedure. The current live project still has zero Auth users, so this dependency has not yet accumulated customer identity data.

Supabase documentation:
- Platform-to-self-hosted database export and restore: https://supabase.com/docs/guides/self-hosting/restore-from-platform
- CLI backup and restore between Supabase projects: https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore
- User information export: https://supabase.com/docs/guides/auth/managing-user-data

## 3. Storage object files require a separate backup

A database export preserves Storage bucket/object metadata; it does not copy the binary file contents. A usable Storage recovery point therefore needs both:
1. the database metadata export; and
2. a verified off-site copy of the actual object bytes.

Supabase Storage exposes an S3-compatible API. Its generated S3 access keys are server-side credentials that provide access across all buckets and bypass Storage RLS. Keep them in trusted server-side secrets only; never expose them to a browser, commit them to Git, or reuse them as ordinary customer credentials.

A future object-copy job can use an S3-compatible transfer tool such as rclone, with Supabase as the source and the dedicated CBBS R2 bucket as the destination. The copy must preserve bucket/object keys and must be tested for the object metadata the application relies on (for example, content type and cache-control). A restore rehearsal must copy the files back through the Storage S3 interface, then compare object inventory, sizes and checksums and verify that the restored metadata/ownership policies behave as expected.

The current workflow deliberately stops when `storage.objects` contains any rows. This avoids creating a backup that appears complete while omitting file contents. Empty buckets and their database metadata can be captured by the database data export; actual object bytes cannot.

Supabase documentation:
- Storage S3 authentication and server-only key warning: https://supabase.com/docs/guides/storage/s3/authentication
- Download/copy Storage objects: https://supabase.com/docs/guides/storage/management/download-objects
- Supabase platform Storage copy using S3/rclone: https://supabase.com/docs/guides/self-hosting/copy-from-platform-s3

## 4. Gated GitHub Actions workflow

The preparatory workflow is committed at `.github/workflows/cbbs-application-database-backup.yml` on the Phase 2 pull-request branch. It is not operational and does not execute until the secrets/variables exist and `CBBS_BACKUP_ENABLED=true` is set deliberately on the default branch.

The workflow:
- Runs only on `refs/heads/main`, never on pull-request branches.
- Uses Supabase CLI **3.6.0**, following the current platform-to-self-hosted guide's minimum version, and verifies that Docker is available because the CLI runs `pg_dump` in a container.
- Checks the declared R2 endpoint matches the separately supplied CBBS Cloudflare account ID.
- Fails closed while any Storage object exists, because object bytes are not yet backed up.
- Exports application-owned schema, custom Auth/Storage policies/triggers for inspection, full database data (including Auth state and Storage metadata), and custom roles.
- Archives and encrypts all SQL files locally with `age` before upload.
- Uploads only the encrypted archive to a private R2 bucket, downloads it again and compares SHA-256.
- Removes temporary plaintext files and archives from the runner.

The database archive may include Auth password hashes, MFA factor secrets and active refresh tokens. The encryption private key must stay offline and outside GitHub and Cloudflare. The public `age1...` recipient is safe to store in a repository variable; the private key is required to decrypt the archive.

The workflow is **not a complete production recovery solution yet**. It does not copy Storage object bytes, does not prove a managed-to-managed Auth restore, does not configure retention, and has not been run against the live project or restored in an isolated target.

## 5. Workflow configuration prerequisites

GitHub repository **Settings → Secrets and variables → Actions**:

| Type | Name | Value |
|---|---|---|
| Variable | `CBBS_BACKUP_ENABLED` | Leave unset or `false` until all setup and recovery tests are approved |
| Variable | `CBBS_CLOUDFLARE_ACCOUNT_ID` | Account ID of the separately verified CBBS Cloudflare account |
| Variable | `CBBS_R2_BUCKET` | Name of the private bucket in the dedicated CBBS Cloudflare account |
| Variable | `CBBS_BACKUP_AGE_RECIPIENT` | Public `age1...` recipient derived from the offline recovery key |
| Secret | `CBBS_SUPABASE_DB_URL` | Supabase Session Pooler PostgreSQL connection string |
| Secret | `CBBS_R2_ENDPOINT` | `https://<account-id>.r2.cloudflarestorage.com` for the dedicated CBBS Cloudflare account |
| Secret | `CBBS_R2_ACCESS_KEY_ID` | Bucket-scoped R2 Object Read & Write access key |
| Secret | `CBBS_R2_SECRET_ACCESS_KEY` | Matching R2 secret access key |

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

## 7. Required isolated restore rehearsal

Before provisioning the first owner account or accepting customer data, complete and record all of the following:

1. Verify the GitHub Actions workflow has the correct CBBS Supabase Session Pooler connection, dedicated CBBS Cloudflare account ID, private bucket, age recipient and R2 token.
2. Create one encrypted backup from a trusted default-branch run. Confirm the local and downloaded encrypted object have identical SHA-256 hashes.
3. Decrypt the archive using the offline key in a controlled environment. Confirm the manifest and expected SQL files exist, then securely remove the plaintext copy.
4. Restore schema, roles and data into an isolated target following the current Supabase restore guide. Do not use the live CBBS project as a test target.
5. Verify row counts and representative business data; compare roles, grants, RLS, functions, triggers and migration history. Verify the Auth records/factors included in the export where applicable.
6. Record clearly whether the isolated restore was self-hosted or managed Supabase. A successful self-hosted restore must not be described as a managed-to-managed recovery test.
7. Once CBBS begins using Storage, implement the separate S3 object copy, run it, restore the objects, and verify object counts, sizes, checksums, metadata and access policies.
8. Record the recovery point, restore duration, missing items, and any manual reconfiguration needed for Auth providers, API keys, Edge Functions, schedules, secrets and domain settings.

The current project has no Auth users, Storage buckets or Storage objects. This is the right time to complete the design without exposing live customer data, but it is not evidence of a tested backup.

## 8. Current release gate

| Control | Verified state |
|---|---|
| Free-plan automatic daily backup | Not available |
| PITR | Not available on current Free plan |
| Existing manual backup inventory | Not confirmed |
| Updated database-state workflow source | Committed to PR branch; CI validation pending |
| Workflow secrets/variables | Not configured or confirmed |
| Dedicated CBBS Cloudflare R2 destination | Not verified |
| Backup export/upload | Not performed |
| Encrypted off-site copy | Not created |
| R2 retention/lifecycle | Not configured |
| Storage object bytes | None currently; future copy workflow not implemented |
| Managed-to-managed Auth recovery | Not demonstrated |
| Isolated restore rehearsal | Not performed |

**Production backup readiness remains blocked.** Keep `CBBS_BACKUP_ENABLED` unset or `false`. Do not provision the first owner Auth identity or accept customer data until the recovery destination, Auth strategy, Storage strategy, retention and isolated restore test have all been completed.

## References

- Supabase Database Backups: https://supabase.com/docs/guides/platform/backups
- Supabase CLI `db dump`: https://supabase.com/docs/reference/cli/supabase-db-dump
- Supabase platform-to-self-hosted restore: https://supabase.com/docs/guides/self-hosting/restore-from-platform
- Supabase Storage S3 authentication: https://supabase.com/docs/guides/storage/s3/authentication
- Cloudflare R2 API tokens: https://developers.cloudflare.com/r2/api/tokens/
