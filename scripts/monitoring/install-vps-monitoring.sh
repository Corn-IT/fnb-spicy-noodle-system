#!/usr/bin/env bash
# Idempotent installer for VPS sysctl HTTP/3 tuning + systemd monitoring,
# Bot #1 (Infra Ops), PostgreSQL read-only role, and Bot #2 (@LonaAVT_Bot Business AI & Reports).

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="${FNB_PROJECT_DIR:-$(cd "${SCRIPT_DIR}/../.." && pwd)}"

chmod +x \
  "${SCRIPT_DIR}/lib-telegram.sh" \
  "${SCRIPT_DIR}/docker-events-watcher.sh" \
  "${SCRIPT_DIR}/health-probe.sh" \
  "${SCRIPT_DIR}/hourly-report.sh" \
  "${SCRIPT_DIR}/docker-prune.sh" \
  "${SCRIPT_DIR}/telegram-command-bot.py" \
  "${SCRIPT_DIR}/telegram-biz-bot.py" \
  "${SCRIPT_DIR}/biz_bot_common.py" \
  "${SCRIPT_DIR}/biz_bot_queries.py" \
  "${SCRIPT_DIR}/biz_bot_nlp.py" \
  "${SCRIPT_DIR}/biz_bot_local.py" \
  "${SCRIPT_DIR}/biz_bot_state.py" \
  "${SCRIPT_DIR}/biz_bot_kb.py" \
  "${SCRIPT_DIR}/biz_bot_guardrail.py" \
  "${SCRIPT_DIR}/biz_bot_ai.py" \
  "${SCRIPT_DIR}/daily-biz-report.py" \
  "${SCRIPT_DIR}/biz-alert-probe.py" \
  "${SCRIPT_DIR}/nightly-backup.py" \
  "${SCRIPT_DIR}/run_coverage.py"

# 1. Optimize UDP receive/send buffer sizes for Caddy HTTP/3 (QUIC)
cat <<'EOF' > /etc/sysctl.d/99-caddy-quic.conf
net.core.rmem_max=7500000
net.core.wmem_max=7500000
EOF
sysctl --system >/dev/null

# 2. Ensure monitoring & business bot env files exist with strict permissions
if [[ ! -f /etc/fnb-monitor.env ]]; then
  cat <<'EOF' > /etc/fnb-monitor.env
FNB_ALERT_PROJECT_NAME="Ăn Vặt Tran"
FNB_DOMAIN=pos.anvattran.com
FNB_PROJECT_DIR=/opt/fnb-pos
FNB_TELEGRAM_BOT_TOKEN=
FNB_TELEGRAM_CHAT_ID=
# Comma-separated Telegram user IDs allowed to run /backup in this group.
FNB_TELEGRAM_BACKUP_USER_IDS=
EOF
  chmod 600 /etc/fnb-monitor.env
fi

if [[ ! -f /etc/fnb-biz-bot.env ]]; then
  cp "${SCRIPT_DIR}/fnb-biz-bot.env.example" /etc/fnb-biz-bot.env
  chmod 600 /etc/fnb-biz-bot.env
fi

if [[ ! -f /etc/fnb-backup-r2.env ]]; then
  cp "${SCRIPT_DIR}/fnb-backup-r2.env.example" /etc/fnb-backup-r2.env
  chmod 600 /etc/fnb-backup-r2.env
fi

install -d -m 0700 -o 1000 -g 1000 /var/lib/fnb-biz-alerts /var/lib/fnb-biz-alert-probe
install -d -m 0700 -o 1000 -g 1000 /var/lib/fnb-biz-api
python3 - <<'PY'
import errno, os, shutil, stat

for name in ("biz-memory.json", "biz-qa-log.jsonl", "biz-token-stats.json", "tg-members.json", "state.json"):
    try:
        source = os.open(f"/var/lib/fnb-biz-alerts/{name}", os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    except OSError as err:
        if err.errno in (errno.ENOENT, errno.ELOOP):
            continue
        raise
    with os.fdopen(source, "rb") as reader:
        if not stat.S_ISREG(os.fstat(source).st_mode):
            continue
        if name != "state.json":
            os.fchmod(source, 0o600)
            os.fchown(source, 1000, 1000)
            continue
        try:
            dest = os.open("/var/lib/fnb-biz-alert-probe/state.json", os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        except FileExistsError:
            continue
        with os.fdopen(dest, "wb") as writer:
            shutil.copyfileobj(reader, writer)
            os.fchown(dest, 1000, 1000)
PY
if [[ ! -e /etc/fnb-biz-report.env ]]; then
  (
    umask 077
    awk '/^(FNB_ALERT_PROJECT_NAME|FNB_BIZ_BOT_TOKEN|FNB_BIZ_CHAT_ID|FNB_BIZ_HIGH_VOID_THRESHOLD)=/' \
      /etc/fnb-biz-bot.env > /etc/fnb-biz-report.env
  )
fi

# 3. Provision the restricted role only when all worker credentials are configured.
business_ready=true
for client in bot daily weekly alert; do
  cred="/etc/fnb-biz-api-${client}.env"
  if [[ ! -f "$cred" ]] || ! grep -Eq '^FNB_BIZ_API_SECRET=[0-9a-f]{64}$' "$cred"; then
    business_ready=false
  fi
done
if "$business_ready"; then
  FNB_BIZ_DB_PASSWORD="$(awk -F= '$1 == "FNB_BIZ_DB_PASSWORD" { print $2 }' /etc/fnb-biz-api-bot.env)"
  if [[ ! "$FNB_BIZ_DB_PASSWORD" =~ ^[0-9a-f]{64}$ ]]; then
    echo "[install-vps-monitoring] FNB_BIZ_DB_PASSWORD is missing or invalid in the bot credential file." >&2
    exit 1
  fi
  export FNB_BIZ_DB_PASSWORD
  (
    cd "${PROJECT_DIR}"
    docker compose -f docker-compose.yml -f scripts/monitoring/compose.business.yml build biz-bot
    docker compose exec -T -u postgres -e FNB_BIZ_DB_PASSWORD postgres psql -U postgres -d fnb_pos \
      < "${SCRIPT_DIR}/setup-bot-readonly-role.sql"
  )
  unset FNB_BIZ_DB_PASSWORD
fi

# 4. Install systemd units for Bot #1 (Infrastructure & Server Ops)
cat <<EOF > /etc/systemd/system/fnb-docker-watcher.service
[Unit]
Description=An Vat Tran Docker Events Realtime Watcher
After=docker.service
Requires=docker.service

[Service]
Type=simple
ExecStart=${SCRIPT_DIR}/docker-events-watcher.sh
Restart=always
RestartSec=5
MemoryMax=64M

[Install]
WantedBy=multi-user.target
EOF

cat <<EOF > /etc/systemd/system/fnb-health-probe.service
[Unit]
Description=An Vat Tran 1-Minute HTTPS Health & VPS Probe
After=network-online.target docker.service

[Service]
Type=oneshot
ExecStart=${SCRIPT_DIR}/health-probe.sh
EOF

cat <<'EOF' > /etc/systemd/system/fnb-health-probe.timer
[Unit]
Description=Run An Vat Tran Health Probe every 1 minute

[Timer]
OnBootSec=45s
OnUnitActiveSec=60s
AccuracySec=5s

[Install]
WantedBy=timers.target
EOF

cat <<EOF > /etc/systemd/system/fnb-hourly-report.service
[Unit]
Description=An Vat Tran Hourly Infrastructure Report (07:00-23:00 VN)
After=network-online.target docker.service

[Service]
Type=oneshot
ExecStart=${SCRIPT_DIR}/hourly-report.sh
EOF

cat <<'EOF' > /etc/systemd/system/fnb-hourly-report.timer
[Unit]
Description=Run An Vat Tran Hourly Infrastructure Report every hour on the hour

[Timer]
OnCalendar=*:00:00
AccuracySec=10s

[Install]
WantedBy=timers.target
EOF

cat <<EOF > /etc/systemd/system/fnb-docker-prune.service
[Unit]
Description=An Vat Tran Weekly Docker Build Cache Prune
After=docker.service

[Service]
Type=oneshot
ExecStart=${SCRIPT_DIR}/docker-prune.sh
EOF

cat <<'EOF' > /etc/systemd/system/fnb-docker-prune.timer
[Unit]
Description=Run An Vat Tran Weekly Docker Prune (Sundays 04:00)

[Timer]
OnCalendar=Sun *-*-* 04:00:00 Asia/Ho_Chi_Minh
Persistent=true

[Install]
WantedBy=timers.target
EOF

cat <<EOF > /etc/systemd/system/fnb-nightly-backup.service
[Unit]
Description=An Vat Tran Nightly Hybrid PostgreSQL Backup (Local 14d + Cloudflare R2 30d)
After=network-online.target docker.service
Requires=docker.service

[Service]
Type=oneshot
Environment=PYTHONUNBUFFERED=1
ExecStart=/usr/bin/python3 ${SCRIPT_DIR}/nightly-backup.py
EOF

cat <<'EOF' > /etc/systemd/system/fnb-nightly-backup.timer
[Unit]
Description=Run An Vat Tran Nightly PostgreSQL Backup at 00:15 Asia/Ho_Chi_Minh

[Timer]
OnCalendar=*-*-* 00:15:00 Asia/Ho_Chi_Minh
AccuracySec=15s
Persistent=false

[Install]
WantedBy=timers.target
EOF

cat <<EOF > /etc/systemd/system/fnb-telegram-bot.service
[Unit]
Description=An Vat Tran Telegram Infra Command Bot (POS_ServerNoti)
After=network-online.target docker.service
Requires=docker.service

[Service]
Type=simple
Environment=PYTHONUNBUFFERED=1
ExecStart=/usr/bin/python3 ${SCRIPT_DIR}/telegram-command-bot.py
Restart=always
RestartSec=5
MemoryMax=64M

[Install]
WantedBy=multi-user.target
EOF

# 5. Install systemd units for Bot #2 (@LonaAVT_Bot Business Stats, Reports & Alerts)
if "$business_ready"; then
cat <<EOF > /etc/systemd/system/fnb-biz-bot.service
[Unit]
Description=An Vat Tran Business Stats & Scoped AI Bot (@LonaAVT_Bot)
After=network-online.target docker.service
Requires=docker.service

[Service]
Type=simple
WorkingDirectory=${PROJECT_DIR}
ExecStartPre=-/usr/bin/docker rm -f fnb-pos-biz-bot
ExecStart=/usr/bin/docker compose -f docker-compose.yml -f scripts/monitoring/compose.business.yml run --rm --no-deps --name fnb-pos-biz-bot -T biz-bot
ExecStop=-/usr/bin/docker stop -t 10 fnb-pos-biz-bot
Restart=on-failure
RestartSec=5
MemoryMax=96M

[Install]
WantedBy=multi-user.target
EOF

cat <<EOF > /etc/systemd/system/fnb-daily-biz-report.service
[Unit]
Description=An Vat Tran Daily Close Business Report (23:00 VN)
After=network-online.target docker.service

[Service]
Type=oneshot
WorkingDirectory=${PROJECT_DIR}
ExecStart=/usr/bin/docker compose -f docker-compose.yml -f scripts/monitoring/compose.business.yml run --rm --no-deps -T biz-daily
EOF

cat <<'EOF' > /etc/systemd/system/fnb-daily-biz-report.timer
[Unit]
Description=Send Daily Close Business Report at 23:00 Asia/Ho_Chi_Minh

[Timer]
OnCalendar=*-*-* 23:00:00 Asia/Ho_Chi_Minh
AccuracySec=15s
Persistent=true

[Install]
WantedBy=timers.target
EOF

cat <<EOF > /etc/systemd/system/fnb-weekly-biz-report.service
[Unit]
Description=An Vat Tran Weekly Business Summary Report (Sunday 23:05 VN)
After=network-online.target docker.service

[Service]
Type=oneshot
WorkingDirectory=${PROJECT_DIR}
ExecStart=/usr/bin/docker compose -f docker-compose.yml -f scripts/monitoring/compose.business.yml run --rm --no-deps -T biz-weekly
EOF

cat <<'EOF' > /etc/systemd/system/fnb-weekly-biz-report.timer
[Unit]
Description=Send Weekly Business Summary Report Sundays 23:05 Asia/Ho_Chi_Minh

[Timer]
OnCalendar=Sun *-*-* 23:05:00 Asia/Ho_Chi_Minh
AccuracySec=15s
Persistent=true

[Install]
WantedBy=timers.target
EOF

cat <<EOF > /etc/systemd/system/fnb-biz-alert-probe.service
[Unit]
Description=An Vat Tran Business Alert Probe (QR limit, Pending edit, High-value Void)
After=network-online.target docker.service

[Service]
Type=oneshot
WorkingDirectory=${PROJECT_DIR}
ExecStart=/usr/bin/docker compose -f docker-compose.yml -f scripts/monitoring/compose.business.yml run --rm --no-deps -T biz-alert
EOF

cat <<'EOF' > /etc/systemd/system/fnb-biz-alert-probe.timer
[Unit]
Description=Run Business Alert Probe every 2 minutes

[Timer]
OnBootSec=60s
OnUnitActiveSec=120s
AccuracySec=10s

[Install]
WantedBy=timers.target
EOF
fi

systemctl daemon-reload
systemctl enable --now \
  fnb-docker-watcher.service \
  fnb-health-probe.timer \
  fnb-hourly-report.timer \
  fnb-docker-prune.timer \
  fnb-nightly-backup.timer \
  fnb-telegram-bot.service

if "$business_ready"; then
  systemctl enable fnb-biz-bot.service
  systemctl restart fnb-biz-bot.service
  systemctl enable --now fnb-daily-biz-report.timer fnb-weekly-biz-report.timer fnb-biz-alert-probe.timer
  echo "[install-vps-monitoring] Business monitoring units installed."
else
  echo "[install-vps-monitoring] Business monitoring units require four configured service credentials."
fi

echo "[install-vps-monitoring] Infrastructure monitoring units installed."
