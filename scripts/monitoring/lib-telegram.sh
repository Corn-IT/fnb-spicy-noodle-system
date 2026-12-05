#!/usr/bin/env bash
# Shared Telegram notification and cooldown helpers for VPS monitoring scripts.

set -euo pipefail

MONITOR_ENV_FILE="${MONITOR_ENV_FILE:-/etc/fnb-monitor.env}"
if [[ -f "${MONITOR_ENV_FILE}" ]]; then
  while IFS= read -r raw_line || [[ -n "${raw_line}" ]]; do
    line="${raw_line#"${raw_line%%[![:space:]]*}"}"
    [[ -z "${line}" || "${line}" == \#* || "${line}" != *=* ]] && continue
    k="${line%%=*}"
    k="${k%"${k##*[![:space:]]}"}"
    v="${line#*=}"
    v="${v#"${v%%[![:space:]]*}"}"
    v="${v%"${v##*[![:space:]]}"}"
    if [[ "${v}" == \"*\" && "${v}" == *\" ]]; then
      v="${v#\"}"
      v="${v%\"}"
    elif [[ "${v}" == \'*\' && "${v}" == *\' ]]; then
      v="${v#\'}"
      v="${v%\'}"
    fi
    if [[ "${k}" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]]; then
      export "${k}=${v}"
    fi
  done < "${MONITOR_ENV_FILE}"
fi

FNB_ALERT_PROJECT_NAME="${FNB_ALERT_PROJECT_NAME:-Ăn Vặt Tran}"
FNB_DOMAIN="${FNB_DOMAIN:-pos.anvattran.com}"
FNB_PROJECT_DIR="${FNB_PROJECT_DIR:-/opt/fnb-pos}"
FNB_MONITOR_STATE_DIR="${FNB_MONITOR_STATE_DIR:-/run/fnb-monitor}"
FNB_TELEGRAM_API_BASE="${FNB_TELEGRAM_API_BASE:-https://api.telegram.org}"

mkdir -p "${FNB_MONITOR_STATE_DIR}"

vn_timestamp() {
  TZ="Asia/Ho_Chi_Minh" date "+%H:%M:%S · %d/%m/%Y"
}

vn_hour() {
  TZ="Asia/Ho_Chi_Minh" date "+%H"
}

escape_tg_html() {
  printf '%s' "${1:-}" | python3 -c 'import html, sys; sys.stdout.write(html.escape(sys.stdin.read(), quote=False))'
}

send_telegram_message() {
  local text="${1:-}"
  if [[ -z "${FNB_TELEGRAM_BOT_TOKEN:-}" || -z "${FNB_TELEGRAM_CHAT_ID:-}" || -z "${text}" ]]; then
    return 0
  fi

  python3 - "${FNB_TELEGRAM_BOT_TOKEN}" "${FNB_TELEGRAM_CHAT_ID}" "${text}" <<'PY' || true
import json, os, re, sys, urllib.error, urllib.request

token, chat_id, text = sys.argv[1], sys.argv[2], sys.argv[3]
api_base = os.environ.get("FNB_TELEGRAM_API_BASE", "https://api.telegram.org").rstrip("/")

def post(payload_dict):
    data = json.dumps(payload_dict).encode("utf-8")
    req = urllib.request.Request(
        f"{api_base}/bot{token}/sendMessage",
        data=data,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=8) as resp:
        resp.read()

try:
    post({
        "chat_id": chat_id,
        "text": text,
        "parse_mode": "HTML",
        "disable_web_page_preview": True,
    })
except urllib.error.HTTPError as err:
    # Fallback to plain text if Telegram rejects HTML entities for an unexpected character
    if err.code == 400:
        plain = re.sub(r"</?(?:b|code|pre|i)>", "", text)
        try:
            post({"chat_id": chat_id, "text": plain, "disable_web_page_preview": True})
            sys.exit(0)
        except Exception as err2:
            print(f"[telegram] plain fallback failed: {err2}", file=sys.stderr)
    else:
        print(f"[telegram] HTTP {err.code}: {err}", file=sys.stderr)
except Exception as err:
    print(f"[telegram] send failed: {err}", file=sys.stderr)
PY
}

# Returns 0 if cooldown expired (and records new timestamp), 1 if still within cooldown.
check_and_update_cooldown() {
  local key="$1"
  local cooldown_sec="${2:-300}"
  local safe_key
  safe_key="$(printf '%s' "${key}" | tr -c 'a-zA-Z0-9_.-' '_')"
  local stamp_file="${FNB_MONITOR_STATE_DIR}/cd_${safe_key}.ts"
  local count_file="${FNB_MONITOR_STATE_DIR}/cd_${safe_key}.cnt"
  local now
  now="$(date +%s)"

  if [[ -f "${stamp_file}" ]]; then
    local last
    last="$(cat "${stamp_file}" 2>/dev/null || echo 0)"
    if (( now - last < cooldown_sec )); then
      local cur
      cur="$(cat "${count_file}" 2>/dev/null || echo 0)"
      echo "$((cur + 1))" > "${count_file}"
      return 1
    fi
  fi

  echo "${now}" > "${stamp_file}"
  echo "0" > "${count_file}"
  return 0
}
