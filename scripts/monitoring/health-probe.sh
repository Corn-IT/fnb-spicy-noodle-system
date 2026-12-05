#!/usr/bin/env bash
# 1-minute production health, disk (>=85%), and VPS RAM (>=90%) probe with state-change & 15m reminder alerts.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=./lib-telegram.sh
source "${SCRIPT_DIR}/lib-telegram.sh"

HEALTH_URL="${FNB_HEALTH_URL:-https://${FNB_DOMAIN}/api/v1/health}"
DISK_WARN_PCT="${FNB_DISK_WARN_PCT:-85}"
RAM_WARN_PCT="${FNB_RAM_WARN_PCT:-90}"
DOWN_REMIND_SEC="${FNB_DOWN_REMIND_SEC:-900}"
INTERNAL_TLS_DIR="${FNB_INTERNAL_TLS_DIR:-${FNB_PROJECT_DIR}/certs/internal}"
INTERNAL_TLS_WARN_DAYS="${FNB_INTERNAL_TLS_WARN_DAYS:-21}"
INTERNAL_TLS_COOLDOWN_SEC="${FNB_INTERNAL_TLS_COOLDOWN_SEC:-43200}"

STATE_FILE="${FNB_MONITOR_STATE_DIR}/health_state"
DOWN_SINCE_FILE="${FNB_MONITOR_STATE_DIR}/health_down_since"
LAST_REMIND_FILE="${FNB_MONITOR_STATE_DIR}/health_last_remind"

check_health_once() {
  python3 - "${HEALTH_URL}" <<'PY'
import json, sys, time, urllib.request

url = sys.argv[1]
t0 = time.monotonic()
try:
    req = urllib.request.Request(url, headers={"User-Agent": "AnVatTran-HealthProbe/1.0"})
    with urllib.request.urlopen(req, timeout=8) as resp:
        ms = int((time.monotonic() - t0) * 1000)
        body = json.loads(resp.read().decode("utf-8"))
        if resp.status == 200 and body.get("status") == "ok" and body.get("database") == "connected":
            print(f"OK {ms}")
            sys.exit(0)
        print(f"HTTP {resp.status} · DB={body.get('database')} ({ms}ms)")
        sys.exit(1)
except Exception as err:
    ms = int((time.monotonic() - t0) * 1000)
    print(f"{err} ({ms}ms)")
    sys.exit(1)
PY
}

check_internal_tls_certs() {
  [[ -d "${INTERNAL_TLS_DIR}" ]] || return 0
  python3 - "${INTERNAL_TLS_DIR}" "${INTERNAL_TLS_WARN_DAYS}" <<'PY'
import datetime, math, os, subprocess, sys

cert_dir = sys.argv[1]
warn_days = int(sys.argv[2])
now_utc = datetime.datetime.now(datetime.timezone.utc)
vn_tz = datetime.timezone(datetime.timedelta(hours=7))
issues = []

for name in ("api-server.crt", "postgres.crt", "ca.crt"):
    cert_path = os.path.join(cert_dir, name)
    if not os.path.isfile(cert_path):
        continue
    proc = subprocess.run(
        ["openssl", "x509", "-in", cert_path, "-noout", "-enddate"],
        capture_output=True,
        text=True,
        timeout=5,
    )
    if proc.returncode != 0:
        issues.append(f"UNREADABLE|{name}|-999|N/A")
        continue
    raw = ""
    for line in proc.stdout.splitlines():
        if line.startswith("notAfter="):
            raw = line.split("=", 1)[1].strip()
            break
    try:
        clean = " ".join(raw.split())
        if clean.endswith(" GMT") or clean.endswith(" UTC"):
            clean = clean[:-4].strip()
        expiry_utc = datetime.datetime.strptime(clean, "%b %d %H:%M:%S %Y").replace(
            tzinfo=datetime.timezone.utc
        )
    except Exception:
        issues.append(f"UNREADABLE|{name}|-999|N/A")
        continue

    days_left = math.floor((expiry_utc - now_utc).total_seconds() / 86400)
    vn_date = expiry_utc.astimezone(vn_tz).strftime("%d/%m/%Y")
    if days_left <= 0:
        issues.append(f"EXPIRED|{name}|{days_left}|{vn_date}")
    elif days_left <= warn_days:
        issues.append(f"EXPIRING|{name}|{days_left}|{vn_date}")

if issues:
    print("\n".join(issues))
    sys.exit(1)
PY
}

probe_out=""
probe_ok=1
if probe_out="$(check_health_once)"; then
  probe_ok=0
else
  sleep 5
  if probe_out="$(check_health_once)"; then
    probe_ok=0
  fi
fi

prev_state="$(cat "${STATE_FILE}" 2>/dev/null || echo 'UP')"
now="$(date +%s)"
load_1m="$(cut -d ' ' -f1 /proc/loadavg 2>/dev/null || echo '0.00')"
mem_info="$(free -m | awk '/Mem:/ {printf "%d/%d MiB (%.0f%%)", $3, $2, ($3*100/$2)}')"
disk_pct="$(df -P / | awk 'NR==2 {gsub("%","",$5); print $5}')"

proj_html="$(escape_tg_html "${FNB_ALERT_PROJECT_NAME}")"
url_html="$(escape_tg_html "${HEALTH_URL}")"
probe_html="$(escape_tg_html "${probe_out}")"

if (( probe_ok == 0 )); then
  if [[ "${prev_state}" == "DOWN" ]]; then
    down_since="$(cat "${DOWN_SINCE_FILE}" 2>/dev/null || echo "${now}")"
    downtime_sec="$(( now - down_since ))"
    latency_ms="${probe_out#OK }"
    echo "UP" > "${STATE_FILE}"
    rm -f "${DOWN_SINCE_FILE}" "${LAST_REMIND_FILE}"

    send_telegram_message "🟢 <b>[${proj_html}] HỆ THỐNG ĐÃ HỒI PHỤC</b>
────────────────
<b>1. Trạng thái dịch vụ</b>
• Kiểm tra: <b>Ổn định</b> (${latency_ms}ms)
• Thời gian gián đoạn: <b>${downtime_sec} giây</b>
• Đường dẫn: <code>${url_html}</code>

<b>2. Tài nguyên VPS</b>
• RAM VPS: ${mem_info}
• Ổ đĩa (/): ${disk_pct}% | Load: ${load_1m}
• Lúc: $(vn_timestamp)"
  else
    echo "UP" > "${STATE_FILE}"
  fi
else
  if [[ "${prev_state}" != "DOWN" ]]; then
    echo "DOWN" > "${STATE_FILE}"
    echo "${now}" > "${DOWN_SINCE_FILE}"
    echo "${now}" > "${LAST_REMIND_FILE}"

    send_telegram_message "🔴 <b>[${proj_html}] MẤT KẾT NỐI HỆ THỐNG</b>
────────────────
<b>1. Chi tiết sự cố</b>
• Lỗi: <code>${probe_html}</code>
• Đường dẫn: <code>${url_html}</code>

<b>2. Tài nguyên VPS</b>
• RAM VPS: ${mem_info}
• Ổ đĩa (/): ${disk_pct}% | Load: ${load_1m}
• Lúc: $(vn_timestamp)"
  else
    last_rem="$(cat "${LAST_REMIND_FILE}" 2>/dev/null || echo 0)"
    if (( now - last_rem >= DOWN_REMIND_SEC )); then
      down_since="$(cat "${DOWN_SINCE_FILE}" 2>/dev/null || echo "${now}")"
      down_min="$(( (now - down_since) / 60 ))"
      echo "${now}" > "${LAST_REMIND_FILE}"

      send_telegram_message "🔴 <b>[${proj_html}] VẪN ĐANG GIÁN ĐOẠN (${down_min} phút)</b>
────────────────
<b>1. Chi tiết sự cố</b>
• Lỗi: <code>${probe_html}</code>
• Đường dẫn: <code>${url_html}</code>

<b>2. Tài nguyên VPS</b>
• RAM VPS: ${mem_info}
• Ổ đĩa (/): ${disk_pct}% | Load: ${load_1m}
• Lúc: $(vn_timestamp)"
    fi
  fi
fi

ram_pct="$(free -m | awk '/Mem:/ {printf "%d", ($3*100/$2)}')"
if (( disk_pct >= DISK_WARN_PCT )); then
  if check_and_update_cooldown "vps_disk_high" 1800; then
    send_telegram_message "⚠️ <b>[${proj_html}] Ổ ĐĨA VPS SẮP ĐẦY</b>
────────────────
• Ổ đĩa (/): <b>${disk_pct}%</b> (ngưỡng ${DISK_WARN_PCT}%)
• RAM VPS: ${mem_info} | Load: ${load_1m}
• Lúc: $(vn_timestamp)"
  fi
fi

if (( ram_pct >= RAM_WARN_PCT )); then
  if check_and_update_cooldown "vps_ram_high" 1800; then
    send_telegram_message "⚠️ <b>[${proj_html}] RAM VPS ĐANG CAO</b>
────────────────
• RAM VPS: <b>${mem_info}</b> (ngưỡng ${RAM_WARN_PCT}%)
• Ổ đĩa (/): ${disk_pct}% | Load: ${load_1m}
• Lúc: $(vn_timestamp)"
  fi
fi

tls_report=""
if ! tls_report="$(check_internal_tls_certs)"; then
  if check_and_update_cooldown "internal_tls_expiry" "${INTERNAL_TLS_COOLDOWN_SEC}"; then
    tls_icon="⚠️"
    tls_title="CHỨNG CHỈ INTERNAL TLS SẮP HẾT HẠN"
    if grep -qE '^(EXPIRED|UNREADABLE)\|' <<<"${tls_report}"; then
      tls_icon="🔴"
      tls_title="CHỨNG CHỈ INTERNAL TLS HẾT HẠN / LỖI"
    fi
    tls_lines=""
    while IFS='|' read -r status cert_name days_left expiry_date; do
      [[ -z "${status}" ]] && continue
      cert_html="$(escape_tg_html "${cert_name}")"
      date_html="$(escape_tg_html "${expiry_date}")"
      if [[ "${status}" == "EXPIRED" ]]; then
        tls_lines="${tls_lines}• <code>${cert_html}</code>: <b>Đã hết hạn</b> (${days_left} ngày · hạn ${date_html})\n"
      elif [[ "${status}" == "UNREADABLE" ]]; then
        tls_lines="${tls_lines}• <code>${cert_html}</code>: <b>Không đọc được chứng chỉ</b>\n"
      else
        tls_lines="${tls_lines}• <code>${cert_html}</code>: còn <b>${days_left} ngày</b> (hạn ${date_html})\n"
      fi
    done <<<"${tls_report}"
    tls_lines_rendered="$(printf '%b' "${tls_lines}")"
    send_telegram_message "${tls_icon} <b>[${proj_html}] ${tls_title}</b>
────────────────
${tls_lines_rendered}• Gia hạn: chạy <code>./scripts/provision-internal-tls.sh</code> rồi recreate <code>postgres api-server caddy</code>
• Lúc: $(vn_timestamp)"
  fi
fi
