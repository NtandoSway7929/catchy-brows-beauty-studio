#!/usr/bin/env bash
set -euo pipefail

validator="$(dirname "$0")/validate-backup-config.sh"
test_bin="$(mktemp -d)"
trap 'rm -rf "$test_bin"' EXIT

cat > "$test_bin/aws" <<'AWS'
#!/usr/bin/env bash
exit 0
AWS
chmod +x "$test_bin/aws"

run_case() {
  local account_id="\${1:-2c1e767e1eb333b1125d2e8bad334db9}"
  local bucket="\${2:-cbbs-production-backups}"
  local endpoint="\${3:-https://2c1e767e1eb333b1125d2e8bad334db9.eu.r2.cloudflarestorage.com}"
  local db_url="\${4:-postgresql://backup-test.invalid/cbbs}"
  local age_recipient="\${5:-age1testrecipient}"
  local access_key="\${6:-test-access-key}"
  local secret_key="\${7:-test-secret-key}"

  env -i \
    PATH="$test_bin:/usr/bin:/bin" \
    SUPABASE_DB_URL="$db_url" \
    CBBS_CLOUDFLARE_ACCOUNT_ID="$account_id" \
    CBBS_R2_ENDPOINT="$endpoint" \
    CBBS_R2_BUCKET="$bucket" \
    CBBS_R2_ACCESS_KEY_ID="$access_key" \
    CBBS_R2_SECRET_ACCESS_KEY="$secret_key" \
    CBBS_BACKUP_AGE_RECIPIENT="$age_recipient" \
    bash "$validator"
}

expect_pass() {
  if ! run_case "$@" >/dev/null 2>&1; then
    echo "::error::Valid backup configuration was rejected."
    exit 1
  fi
}

expect_fail() {
  if run_case "$@" >/dev/null 2>&1; then
    echo "::error::Invalid backup configuration was accepted."
    exit 1
  fi
}

expect_pass
expect_fail "invalid-account-id"
expect_fail "2c1e767e1eb333b1125d2e8bad334db9" "another-bucket"
expect_fail "2c1e767e1eb333b1125d2e8bad334db9" "cbbs-production-backups" "https://2c1e767e1eb333b1125d2e8bad334db9.r2.cloudflarestorage.com"
expect_fail "2c1e767e1eb333b1125d2e8bad334db9" "cbbs-production-backups" "https://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.eu.r2.cloudflarestorage.com"
expect_fail "2c1e767e1eb333b1125d2e8bad334db9" "cbbs-production-backups" "https://2c1e767e1eb333b1125d2e8bad334db9.eu.r2.cloudflarestorage.com" ""
expect_fail "2c1e767e1eb333b1125d2e8bad334db9" "cbbs-production-backups" "https://2c1e767e1eb333b1125d2e8bad334db9.eu.r2.cloudflarestorage.com" "postgresql://backup-test.invalid/cbbs" "age1testrecipient" ""

echo "Backup configuration validator passed positive and negative test cases."
