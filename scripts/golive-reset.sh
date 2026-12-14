#!/usr/bin/env bash
# Go-Live UAT cleanup, state reset, backup, and readiness verification script.
# Default mode is --dry-run (read-only preview). Use --execute to apply changes.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
SQL_DIR="${SCRIPT_DIR}/golive"

MODE="dry-run"
AUTO_YES=false
SKIP_HOST_CLEANUP=false
SKIP_BACKUP=false
DB_URL="${FNB_GOLIVE_DATABASE_URL:-}"
POSTGRES_DB_NAME="${POSTGRES_DB:-fnb_pos}"
POSTGRES_USER_NAME="${POSTGRES_USER:-postgres}"

API_WAS_STOPPED=false
BIZ_BOT_WAS_ACTIVE=false
BIZ_ALERT_TIMER_WAS_ACTIVE=false
RESET_EXECUTED=false

log_info() {
  printf '[golive] %s\n' "$*"
}

log_warn() {
  printf '[golive][WARN] %s\n' "$*" >&2
}

log_err() {
  printf '[golive][ERROR] %s\n' "$*" >&2
}

usage() {
  cat <<'EOF'
Usage: scripts/golive-reset.sh [OPTIONS]

Safely wipe UAT operational data & logs while keeping dining tables, menu,
active discounts, VietQR payment accounts, MDM, RBAC, store settings,
Super Admin, and active Manager/Cashier profiles.

Options:
  --dry-run             Show preview of records to wipe/keep without modifying data (default)
  --execute             Take pre-wipe backup, execute atomic DB reset, clean logs, verify & report
  --yes                 Skip interactive confirmation prompt (still requires --execute)
  --db-url <url>        Connect directly to PostgreSQL via psql/pg_dump (test/local mode;
                        skips Docker Compose / Lona Bot / systemd host operations)
  --skip-host-cleanup   Skip Lona Bot state & Docker container log truncation on VPS
  --skip-backup         Skip pre/post SQL backups (ONLY allowed together with --db-url)
  -h, --help            Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run)
      MODE="dry-run"
      shift
      ;;
    --execute)
      MODE="execute"
      shift
      ;;
    --yes)
      AUTO_YES=true
      shift
      ;;
    --db-url)
      if [[ $# -lt 2 ]]; then
        log_err "--db-url requires a value."
        exit 2
      fi
      DB_URL="$2"
      shift 2
      ;;
    --skip-host-cleanup)
      SKIP_HOST_CLEANUP=true
      shift
      ;;
    --skip-backup)
      SKIP_BACKUP=true
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      log_err "Unknown argument: $1"
      usage >&2
      exit 2
      ;;
  esac
done

for sql_file in preview.sql reset.sql readiness.sql; do
  if [[ ! -r "${SQL_DIR}/${sql_file}" ]]; then
    log_err "Missing SQL file: ${SQL_DIR}/${sql_file}"
    exit 1
  fi
done

USE_DOCKER=true
if [[ -n "$DB_URL" ]]; then
  USE_DOCKER=false
  SKIP_HOST_CLEANUP=true
fi

if [[ "$SKIP_BACKUP" == true && "$USE_DOCKER" == true ]]; then
  log_err "--skip-backup is forbidden in VPS Docker mode. Only allowed with --db-url."
  exit 2
fi

if [[ "$USE_DOCKER" == true ]]; then
  command -v docker >/dev/null 2>&1 || { log_err "docker command not found."; exit 1; }
  cd "$PROJECT_DIR"
else
  command -v psql >/dev/null 2>&1 || { log_err "psql command not found."; exit 1; }
  if [[ "$SKIP_BACKUP" == false ]]; then
    command -v pg_dump >/dev/null 2>&1 || { log_err "pg_dump command not found."; exit 1; }
  fi
fi

run_psql_file() {
  local file_path="$1"
  if [[ "$USE_DOCKER" == true ]]; then
    docker compose exec -T -u postgres postgres \
      psql -X -v ON_ERROR_STOP=1 -P pager=off -U "$POSTGRES_USER_NAME" -d "$POSTGRES_DB_NAME" < "$file_path"
  else
    psql "$DB_URL" -X -v ON_ERROR_STOP=1 -P pager=off < "$file_path"
  fi
}

run_psql_cmd() {
  local sql_text="$1"
  if [[ "$USE_DOCKER" == true ]]; then
    docker compose exec -T -u postgres postgres \
      psql -X -v ON_ERROR_STOP=1 -P pager=off -U "$POSTGRES_USER_NAME" -d "$POSTGRES_DB_NAME" -c "$sql_text"
  else
    psql "$DB_URL" -X -v ON_ERROR_STOP=1 -P pager=off -c "$sql_text"
  fi
}

take_verified_backup() {
  local label="$1"
  local backup_dir="${PROJECT_DIR}/backups"
  local ts
  ts="$(date '+%Y%m%d_%H%M%S')"
  local target_file="${backup_dir}/${label}-${ts}.sql.gz"
  local tmp_file="${backup_dir}/.${label}-${ts}.sql.gz.tmp"

  mkdir -p "$backup_dir"
  chmod 700 "$backup_dir" 2>/dev/null || true

  log_info "Taking verified PostgreSQL backup: ${target_file}" >&2
  if [[ "$USE_DOCKER" == true ]]; then
    docker compose exec -T -u postgres postgres \
      pg_dump -U "$POSTGRES_USER_NAME" -d "$POSTGRES_DB_NAME" --no-owner --no-privileges \
      | gzip -c > "$tmp_file"
  else
    pg_dump "$DB_URL" --no-owner --no-privileges | gzip -c > "$tmp_file"
  fi

  if [[ ! -s "$tmp_file" ]] || ! gzip -t "$tmp_file" 2>/dev/null; then
    rm -f "$tmp_file"
    log_err "Backup verification failed for ${target_file}"
    return 1
  fi

  chmod 600 "$tmp_file" 2>/dev/null || true
  mv "$tmp_file" "$target_file"

  if command -v sha256sum >/dev/null 2>&1; then
    log_info "Backup SHA-256: $(sha256sum "$target_file" | awk '{print $1}')" >&2
  elif command -v shasum >/dev/null 2>&1; then
    log_info "Backup SHA-256: $(shasum -a 256 "$target_file" | awk '{print $1}')" >&2
  fi

  printf '%s\n' "$target_file"
}

restore_services_on_exit() {
  local exit_code=$?
  if [[ "$USE_DOCKER" == false ]]; then
    return "$exit_code"
  fi

  if [[ "$API_WAS_STOPPED" == true ]]; then
    log_info "Ensuring api-server is running..."
    docker compose up -d api-server >/dev/null 2>&1 || log_warn "Could not automatically start api-server; check 'docker compose ps'."
  fi
  if [[ "$BIZ_BOT_WAS_ACTIVE" == true ]] && command -v systemctl >/dev/null 2>&1; then
    log_info "Restoring fnb-biz-bot.service..."
    systemctl start fnb-biz-bot.service >/dev/null 2>&1 || log_warn "Could not restart fnb-biz-bot.service."
  fi
  if [[ "$BIZ_ALERT_TIMER_WAS_ACTIVE" == true ]] && command -v systemctl >/dev/null 2>&1; then
    log_info "Restoring fnb-biz-alert-probe.timer..."
    systemctl start fnb-biz-alert-probe.timer >/dev/null 2>&1 || log_warn "Could not restart fnb-biz-alert-probe.timer."
  fi

  return "$exit_code"
}

wait_for_api_healthy() {
  local cid
  cid="$(docker compose ps -q api-server 2>/dev/null || true)"
  if [[ -z "$cid" ]]; then
    log_warn "api-server container ID not found after startup."
    return 1
  fi

  local attempt=0
  local status=""
  while [[ $attempt -lt 30 ]]; do
    status="$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$cid" 2>/dev/null || true)"
    if [[ "$status" == "healthy" || "$status" == "running" ]]; then
      if [[ "$status" == "healthy" ]]; then
        log_info "api-server container status: healthy"
        return 0
      fi
    fi
    attempt=$((attempt + 1))
    sleep 2
  done

  log_warn "api-server did not report 'healthy' within 60s (last status: ${status:-unknown})."
  return 1
}

clean_host_state_and_docker_logs() {
  log_info "Cleaning Lona Bot & Alert Probe UAT state files (preserving tg-members.json)..."
  local state_files=(
    "/var/lib/fnb-biz-alerts/biz-memory.json"
    "/var/lib/fnb-biz-alerts/biz-qa-log.jsonl"
    "/var/lib/fnb-biz-alerts/biz-token-stats.json"
    "/var/lib/fnb-biz-alerts/state.json"
    "/var/lib/fnb-biz-alert-probe/state.json"
  )
  local path
  for path in "${state_files[@]}"; do
    if [[ -e "$path" ]]; then
      if rm -f "$path" 2>/dev/null; then
        log_info "  Removed: $path"
      else
        log_warn "  Could not remove $path (permission denied — re-run with sudo if needed)."
      fi
    fi
  done

  log_info "Truncating Docker container JSON logs for FnB stack..."
  local services=(postgres api-server caddy clamav)
  local svc cid log_path
  for svc in "${services[@]}"; do
    cid="$(docker compose --profile media-scan ps -aq "$svc" 2>/dev/null || true)"
    if [[ -n "$cid" ]]; then
      log_path="$(docker inspect --format '{{.LogPath}}' "$cid" 2>/dev/null || true)"
      if [[ -n "$log_path" && -e "$log_path" ]]; then
        if : > "$log_path" 2>/dev/null; then
          log_info "  Truncated log for ${svc}: ${log_path}"
        else
          log_warn "  Could not truncate ${log_path} (permission denied — re-run with sudo if needed)."
        fi
      fi
    fi
  done

  if [[ -f "${PROJECT_DIR}/scripts/monitoring/compose.business.yml" ]]; then
    local biz_cid biz_log
    biz_cid="$(docker compose -f "${PROJECT_DIR}/docker-compose.yml" -f "${PROJECT_DIR}/scripts/monitoring/compose.business.yml" ps -aq biz-bot 2>/dev/null || true)"
    if [[ -n "$biz_cid" ]]; then
      biz_log="$(docker inspect --format '{{.LogPath}}' "$biz_cid" 2>/dev/null || true)"
      if [[ -n "$biz_log" && -e "$biz_log" ]]; then
        if : > "$biz_log" 2>/dev/null; then
          log_info "  Truncated log for biz-bot: ${biz_log}"
        else
          log_warn "  Could not truncate ${biz_log} (permission denied — re-run with sudo if needed)."
        fi
      fi
    fi
  fi
}

read_env_domain() {
  local env_file="${PROJECT_DIR}/.env"
  if [[ -r "$env_file" ]]; then
    awk -F= '$1 == "DOMAIN" { gsub(/^["'\'']|["'\'']$/, "", $2); print $2; exit }' "$env_file"
  fi
}

log_info "Running Go-Live Preview (READ-ONLY)..."
run_psql_file "${SQL_DIR}/preview.sql"

if [[ "$MODE" == "dry-run" ]]; then
  log_info "Dry-run completed. No database rows or host files were modified."
  log_info "To apply the reset, run: scripts/golive-reset.sh --execute"
  exit 0
fi

if [[ "$AUTO_YES" == false ]]; then
  printf '\n'
  log_warn "You are about to PERMANENTLY WIPE UAT operational data, schedules, audit logs, error logs, push subscriptions, and non-Manager/Cashier employees."
  printf 'Type RESET-GOLIVE to continue: '
  read -r confirm_input
  if [[ "$confirm_input" != "RESET-GOLIVE" ]]; then
    log_err "Confirmation did not match 'RESET-GOLIVE'. Aborted with zero changes."
    exit 1
  fi
fi

PRE_BACKUP_PATH=""
if [[ "$SKIP_BACKUP" == false ]]; then
  PRE_BACKUP_PATH="$(take_verified_backup "pre-golive-uat" | tail -n 1)"
fi

trap restore_services_on_exit EXIT

if [[ "$USE_DOCKER" == true ]]; then
  if command -v systemctl >/dev/null 2>&1; then
    if systemctl is-active --quiet fnb-biz-alert-probe.timer 2>/dev/null; then
      BIZ_ALERT_TIMER_WAS_ACTIVE=true
      log_info "Stopping fnb-biz-alert-probe.timer during reset..."
      systemctl stop fnb-biz-alert-probe.timer
    fi
    if systemctl is-active --quiet fnb-biz-bot.service 2>/dev/null; then
      BIZ_BOT_WAS_ACTIVE=true
      log_info "Stopping fnb-biz-bot.service during reset..."
      systemctl stop fnb-biz-bot.service
    fi
  fi

  if [[ -n "$(docker compose ps -q api-server 2>/dev/null || true)" ]]; then
    log_info "Stopping api-server container during reset (keeping postgres running)..."
    docker compose stop api-server
    API_WAS_STOPPED=true
  fi
fi

log_info "Executing atomic Go-Live database reset (reset.sql)..."
run_psql_file "${SQL_DIR}/reset.sql"
RESET_EXECUTED=true

log_info "Running VACUUM ANALYZE..."
run_psql_cmd "VACUUM ANALYZE;"

if [[ "$SKIP_HOST_CLEANUP" == false && "$USE_DOCKER" == true ]]; then
  clean_host_state_and_docker_logs
fi

if [[ "$USE_DOCKER" == true ]]; then
  if [[ "$API_WAS_STOPPED" == true ]]; then
    log_info "Starting api-server container..."
    docker compose up -d api-server
    API_WAS_STOPPED=false
    wait_for_api_healthy || true
  fi
  if [[ "$BIZ_BOT_WAS_ACTIVE" == true ]] && command -v systemctl >/dev/null 2>&1; then
    log_info "Starting fnb-biz-bot.service..."
    systemctl start fnb-biz-bot.service
    BIZ_BOT_WAS_ACTIVE=false
  fi
  if [[ "$BIZ_ALERT_TIMER_WAS_ACTIVE" == true ]] && command -v systemctl >/dev/null 2>&1; then
    log_info "Starting fnb-biz-alert-probe.timer..."
    systemctl start fnb-biz-alert-probe.timer
    BIZ_ALERT_TIMER_WAS_ACTIVE=false
  fi
fi

DAY0_BACKUP_PATH=""
if [[ "$SKIP_BACKUP" == false ]]; then
  DAY0_BACKUP_PATH="$(take_verified_backup "day0-clean" | tail -n 1)"
fi

log_info "Running Go-Live Readiness Report (readiness.sql)..."
run_psql_file "${SQL_DIR}/readiness.sql"

if [[ "$USE_DOCKER" == true ]]; then
  DOMAIN_VALUE="$(read_env_domain || true)"
  if [[ -n "$DOMAIN_VALUE" ]] && command -v curl >/dev/null 2>&1; then
    log_info "Checking HTTPS health endpoint: https://${DOMAIN_VALUE}/api/v1/health"
    if curl -fsS --max-time 10 "https://${DOMAIN_VALUE}/api/v1/health"; then
      printf '\n'
    else
      log_warn "HTTPS health probe to https://${DOMAIN_VALUE}/api/v1/health failed or timed out."
    fi
  fi

  if [[ -r /etc/fnb-monitor.env && -x "${PROJECT_DIR}/scripts/monitoring/health-probe.sh" ]]; then
    log_info "Running scripts/monitoring/health-probe.sh..."
    if ! "${PROJECT_DIR}/scripts/monitoring/health-probe.sh"; then
      log_warn "health-probe.sh exited non-zero; inspect monitoring output above."
    fi
  fi
fi

printf '\n'
log_info "=========================================================================="
log_info "GO-LIVE RESET COMPLETE"
log_info "=========================================================================="
if [[ -n "$PRE_BACKUP_PATH" ]]; then
  log_info "Pre-wipe UAT backup : ${PRE_BACKUP_PATH}"
fi
if [[ -n "$DAY0_BACKUP_PATH" ]]; then
  log_info "Day-0 clean backup  : ${DAY0_BACKUP_PATH}"
fi
if [[ "$USE_DOCKER" == true ]]; then
  cat <<'EOF'

[Optional] Upload Day-0 baseline backup to Cloudflare R2:
  set -a && source .env && set +a
  docker compose exec -T -e POSTGRES_PASSWORD="$POSTGRES_PASSWORD" -e FNB_R2_ACCOUNT_ID -e FNB_R2_BACKUP_BUCKET -e FNB_R2_ACCESS_KEY_ID -e FNB_R2_SECRET_ACCESS_KEY postgres sh < scripts/backup.sh

[2-Minute Counter Checklist before 08:30 Opening]:
  1. Re-login POS cashier terminal & manager devices (all UAT sessions were cleared).
  2. Re-enable Web Push notification permission on counter/manager browsers.
  3. Open /pos/printer -> test print 1 sample ticket via PC Local Bridge & verify cash drawer kick.
  4. Review Readiness Report sections 2..6 above (check any WARN_* flags for MFA, UAT discount codes, or unavailable menu items).
EOF
fi
