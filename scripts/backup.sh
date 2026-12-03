#!/bin/sh
# Create a compressed PostgreSQL dump and confirm it is visible in R2.
set -eu

fail() {
    printf 'Backup failed: %s\n' "$1" >&2
    exit 1
}

[ -n "${POSTGRES_PASSWORD:-}" ] || fail 'POSTGRES_PASSWORD is required.'
[ -r "${PGSSLROOTCERT:-/etc/fnb-tls/ca.crt}" ] || fail 'PostgreSQL CA certificate is required.'
export PGSSLROOTCERT="${PGSSLROOTCERT:-/etc/fnb-tls/ca.crt}" PGSSLMODE=verify-full
[ -n "${FNB_R2_ACCOUNT_ID:-}" ] || fail 'FNB_R2_ACCOUNT_ID is required.'
[ -n "${FNB_R2_BACKUP_BUCKET:-}" ] || fail 'FNB_R2_BACKUP_BUCKET is required.'
[ -n "${FNB_R2_ACCESS_KEY_ID:-}" ] || fail 'FNB_R2_ACCESS_KEY_ID is required.'
[ -n "${FNB_R2_SECRET_ACCESS_KEY:-}" ] || fail 'FNB_R2_SECRET_ACCESS_KEY is required.'
case "$FNB_R2_ACCOUNT_ID" in
    *[!a-zA-Z0-9-]*) fail 'FNB_R2_ACCOUNT_ID is invalid.' ;;
esac
for tool in pg_dump gzip aws; do
    command -v "$tool" >/dev/null 2>&1 || fail "Required command is unavailable: $tool."
done

umask 077
backup_dir=$(mktemp -d "${TMPDIR:-/tmp}/fnb-backup.XXXXXXXX") || fail 'Could not create temporary directory.'
trap 'rm -rf -- "$backup_dir"' 0
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

backup_file="$backup_dir/fnb_pos.sql.gz"
timestamp=$(date -u +%Y%m%dT%H%M%SZ)
object_key="daily/${timestamp}-${backup_dir##*.}.sql.gz"
endpoint="https://${FNB_R2_ACCOUNT_ID}.r2.cloudflarestorage.com"

if ! PGPASSWORD="$POSTGRES_PASSWORD" pg_dump \
    --no-password --host "${POSTGRES_HOST:-postgres}" --username "${POSTGRES_USER:-postgres}" \
    --dbname "${POSTGRES_DB:-fnb_pos}" --no-owner --no-privileges --compress=6 \
    > "$backup_file" 2>/dev/null; then
    fail 'PostgreSQL dump failed.'
fi
unset POSTGRES_PASSWORD
[ -s "$backup_file" ] && gzip -t "$backup_file" 2>/dev/null || fail 'Local gzip validation failed.'
expected_size=$(wc -c < "$backup_file")

export AWS_ACCESS_KEY_ID="$FNB_R2_ACCESS_KEY_ID" AWS_SECRET_ACCESS_KEY="$FNB_R2_SECRET_ACCESS_KEY"
export AWS_PAGER='' AWS_CLI_AUTO_PROMPT=off
unset AWS_SESSION_TOKEN
aws --region auto --endpoint-url "$endpoint" s3 cp --only-show-errors \
    "$backup_file" "s3://$FNB_R2_BACKUP_BUCKET/$object_key" >/dev/null 2>&1 || fail 'R2 upload failed.'

remote_size=$(aws --region auto --endpoint-url "$endpoint" s3api head-object \
    --bucket "$FNB_R2_BACKUP_BUCKET" --key "$object_key" --query ContentLength --output text 2>/dev/null) \
    || fail 'R2 object could not be verified.'
[ "$remote_size" -eq "$expected_size" ] 2>/dev/null || fail 'R2 object size does not match the dump.'

printf 'Backup complete: %s\n' "$object_key"
