#!/usr/bin/env bash
set -euo pipefail

for name in SUPABASE_DB_URL CBBS_R2_ENDPOINT CBBS_R2_BUCKET \
            CBBS_R2_ACCESS_KEY_ID CBBS_R2_SECRET_ACCESS_KEY \
            CBBS_BACKUP_AGE_RECIPIENT CBBS_CLOUDFLARE_ACCOUNT_ID; do
  if [[ -z "\${!name:-}" ]]; then
    echo "::error::Required backup setting $name is empty."
    exit 1
  fi
done

if [[ ! "$CBBS_CLOUDFLARE_ACCOUNT_ID" =~ ^[a-f0-9]{32}$ ]]; then
  echo "::error::CBBS_CLOUDFLARE_ACCOUNT_ID must be a 32-character Cloudflare account ID."
  exit 1
fi

if [[ "$CBBS_R2_BUCKET" != "cbbs-production-backups" ]]; then
  echo "::error::CBBS_R2_BUCKET must exactly match the verified dedicated CBBS backup bucket."
  exit 1
fi

expected_endpoint="https://$CBBS_CLOUDFLARE_ACCOUNT_ID.eu.r2.cloudflarestorage.com"
if [[ "$CBBS_R2_ENDPOINT" != "$expected_endpoint" ]]; then
  echo "::error::CBBS_R2_ENDPOINT must match the declared CBBS account ID and the EU jurisdiction endpoint."
  exit 1
fi

command -v aws >/dev/null
echo "Backup destination and required settings are present."
