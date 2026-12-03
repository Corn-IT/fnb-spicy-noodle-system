"""Private business report client and read-only SQL executor (fnb_bot_ro)."""

from __future__ import annotations

import http.client
import json
import os
import re
import socket
import subprocess
import urllib.parse
from typing import Any

from .config import get_biz_config
from .sql_guard import validate_readonly_sql
from .vi_text import strip_vi

def get_staff_telegram_map(cfg: dict[str, str] | None = None) -> dict[str, str]:
    """Parse optional FNB_BIZ_STAFF_TELEGRAM_MAP JSON into {norm_name: '@handle'}."""
    raw = ((cfg or get_biz_config()).get("staff_tg_map_raw") or "").strip()
    if not raw:
        return {}
    try:
        parsed = json.loads(raw)
    except Exception:
        return {}
    if not isinstance(parsed, dict):
        return {}
    mapping: dict[str, str] = {}
    for k, v in parsed.items():
        nk = strip_vi(str(k or ""))
        handle = str(v or "").strip()
        if nk and handle:
            mapping[nk] = handle if handle.startswith("@") else f"@{handle}"
    return mapping


_REPORT_PATHS = {
    "/internal/biz/overview", "/internal/biz/daily-items", "/internal/biz/payroll",
    "/internal/biz/schedule", "/internal/biz/cashflow/preview", "/internal/biz/cashflow/settlements",
    "/internal/biz/void-alerts",
}


class _ReportConnection(http.client.HTTPConnection):
    def __init__(self, socket_path: str):
        super().__init__("localhost", timeout=15)
        self.socket_path = socket_path

    def connect(self) -> None:
        sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        try:
            sock.settimeout(self.timeout)
            sock.connect(self.socket_path)
        except OSError:
            sock.close()
            raise
        self.sock = sock


def call_internal_biz(endpoint: str, params: dict[str, Any] | None = None, cfg: dict[str, str] | None = None) -> dict[str, Any]:
    cfg_eff = {**get_biz_config(), **(cfg or {})}
    clean_ep = "/" + endpoint.lstrip("/")
    if clean_ep not in _REPORT_PATHS:
        raise ValueError("Unsupported internal report endpoint")

    client = cfg_eff["report_client"]
    secret = cfg_eff["report_secret"]
    if client not in {"bot", "daily", "weekly", "alert"} or not re.fullmatch(r"[a-f0-9]{64}", secret):
        raise RuntimeError("Internal report service credential is missing or invalid")
    qs = urllib.parse.urlencode({k: v for k, v in (params or {}).items() if v is not None and v != ""})
    conn = _ReportConnection(cfg_eff["report_socket"])
    try:
        conn.request("GET", f"{clean_ep}?{qs}" if qs else clean_ep, headers={"Authorization": f"Bearer {client}.{secret}"})
        with conn.getresponse() as response:
            if response.status != 200:
                raise RuntimeError(f"Internal API {clean_ep} returned HTTP {response.status}")
            return json.load(response)
    finally:
        conn.close()


def run_readonly_sql_json(sql: str, max_rows: int = 50, cfg: dict[str, str] | None = None) -> list[dict[str, Any]]:
    cfg_eff = {**get_biz_config(), **(cfg or {})}
    ok, cleaned_or_err = validate_readonly_sql(sql)
    if not ok:
        raise ValueError(cleaned_or_err)

    password = cfg_eff["ro_db_password"]
    if cfg_eff["report_client"] != "bot" or not re.fullmatch(r"[a-f0-9]{64}", password):
        raise RuntimeError("Internal PostgreSQL service credential is missing or invalid")

    bounded_limit = max(1, min(int(max_rows), 50))
    wrapped_sql = (
        f"SELECT COALESCE(json_agg(t), '[]'::json)::text "
        f"FROM (SELECT * FROM ({cleaned_or_err}) AS _bot_q LIMIT {bounded_limit}) AS t;"
    )

    proc = subprocess.run(
        [
            "/usr/bin/psql", "-h", "postgres", "-U", "fnb_bot_ro", "-d", "fnb_pos",
            "-X", "-w", "-At", "-v", "ON_ERROR_STOP=1",
        ],
        input=wrapped_sql,
        env={
            "PGPASSWORD": password, "PGCONNECT_TIMEOUT": "3", "PGAPPNAME": "fnb-biz-bot",
            "PGSSLMODE": "verify-full", "PGSSLROOTCERT": os.environ.get("PGSSLROOTCERT", "/etc/fnb-tls/ca.crt"),
        },
        capture_output=True,
        text=True,
        timeout=8,
        shell=False,
    )
    if proc.returncode != 0:
        raise RuntimeError("Không thể đọc báo cáo từ PostgreSQL")

    raw_json = (proc.stdout or "").strip()
    if not raw_json:
        return []
    return json.loads(raw_json)
