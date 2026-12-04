#!/bin/sh
# Create a compressed PostgreSQL dump and verify its contents in R2.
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
for tool in pg_dump gzip aws sha256sum; do
    command -v "$tool" >/dev/null 2>&1 || fail "Required command is unavailable: $tool."
done

umask 077
backup_dir=$(mktemp -d "${TMPDIR:-/tmp}/fnb-backup.XXXXXXXX") || fail 'Could not create temporary directory.'
trap 'rm -rf -- "$backup_dir"' 0
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

backup_file="$backup_dir/fnb_pos.sql.gz"
verification_file="$backup_dir/verification.sql.gz"
timestamp=$(date -u +%Y%m%dT%H%M%SZ)
object_key="daily/${timestamp}-${backup_dir##*.}.sql.gz"
endpoint="https://${FNB_R2_ACCOUNT_ID}.r2.cloudflarestorage.com"
object_uri="s3://$FNB_R2_BACKUP_BUCKET/$object_key"

if ! PGPASSWORD="$POSTGRES_PASSWORD" pg_dump \
    --no-password --host "${POSTGRES_HOST:-postgres}" --username "${POSTGRES_USER:-postgres}" \
    --dbname "${POSTGRES_DB:-fnb_pos}" --no-owner --no-privileges --compress=6 \
    > "$backup_file" 2>/dev/null; then
    fail 'PostgreSQL dump failed.'
fi
unset POSTGRES_PASSWORD
[ -s "$backup_file" ] && gzip -t "$backup_file" 2>/dev/null || fail 'Local gzip validation failed.'
expected_checksum=$(sha256sum < "$backup_file") || fail 'Local SHA-256 could not be computed.'

export AWS_ACCESS_KEY_ID="$FNB_R2_ACCESS_KEY_ID" AWS_SECRET_ACCESS_KEY="$FNB_R2_SECRET_ACCESS_KEY"
export AWS_PAGER='' AWS_CLI_AUTO_PROMPT=off
unset AWS_SESSION_TOKEN
aws --region auto --endpoint-url "$endpoint" s3 cp --only-show-errors \
    "$backup_file" "$object_uri" >/dev/null 2>&1 || fail 'R2 upload failed.'

aws --region auto --endpoint-url "$endpoint" s3 cp --only-show-errors \
    "$object_uri" "$verification_file" >/dev/null 2>&1 || fail 'R2 object could not be downloaded for verification.'
remote_checksum=$(sha256sum < "$verification_file") || fail 'R2 object SHA-256 could not be computed.'
[ "$remote_checksum" = "$expected_checksum" ] || fail 'R2 object SHA-256 does not match the dump.'

printf 'Backup complete: %s\n' "$object_key"
