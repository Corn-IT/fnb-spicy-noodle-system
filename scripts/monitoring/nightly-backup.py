#!/usr/bin/env python3
"""
Hybrid nightly PostgreSQL backup for Ăn Vặt Tran POS.

Creates an atomic gzip-compressed pg_dump inside <FNB_PROJECT_DIR>/backups/daily/,
verifies gzip + SHA-256, rotates local daily dumps after N days (default 14) without
touching Day-0 or manual backups in backups/, optionally uploads to Cloudflare R2
via AWS SigV4 with GET SHA-256 round-trip verification, and sends a Telegram report.
"""

from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import hmac
import html
import json
import os
import re
import stat
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from contextlib import suppress
from pathlib import Path
from typing import Any
from uuid import uuid4

VN_TZ = dt.timezone(dt.timedelta(hours=7))
EMPTY_SHA256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
ENV_KEY_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")
DAILY_FILENAME_RE = re.compile(r"^fnb_pos_\d{8}_\d{6}_[0-9a-f]+\.sql\.gz$")
R2_ACCOUNT_RE = re.compile(r"^[a-zA-Z0-9-]+$")
R2_BUCKET_RE = re.compile(r"^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$")
R2_PREFIX_RE = re.compile(r"^[a-zA-Z0-9/_-]+$")

DEFAULT_LOCAL_RETENTION_DAYS = 14
DEFAULT_R2_LIFECYCLE_DAYS = 30
PG_DUMP_TIMEOUT_SEC = 180
GZIP_TEST_TIMEOUT_SEC = 30
R2_HTTP_TIMEOUT_SEC = 120


class BackupConfigError(Exception):
    """Raised when backup or R2 configuration is invalid or incomplete."""


class BackupExecutionError(Exception):
    """Raised when local dump or offsite R2 verification fails."""


def parse_env_file(env_path: Path) -> dict[str, str]:
    parsed: dict[str, str] = {}
    if not env_path.exists():
        return parsed
    for raw_line in env_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip()
        if len(value) >= 2 and (
            (value[0] == '"' and value[-1] == '"')
            or (value[0] == "'" and value[-1] == "'")
        ):
            value = value[1:-1]
        if ENV_KEY_RE.match(key):
            parsed[key] = value
    return parsed


def load_merged_env(
    monitor_env_path: str | None = None,
    backup_env_path: str | None = None,
) -> dict[str, str]:
    monitor_path = Path(monitor_env_path or os.environ.get("MONITOR_ENV_FILE", "/etc/fnb-monitor.env"))
    backup_path = Path(backup_env_path or os.environ.get("BACKUP_R2_ENV_FILE", "/etc/fnb-backup-r2.env"))

    merged: dict[str, str] = {}
    merged.update(parse_env_file(monitor_path))
    merged.update(parse_env_file(backup_path))
    merged.update(os.environ)
    return merged


def redact_secrets(text: str, env: dict[str, str]) -> str:
    cleaned = text
    for key in (
        "FNB_TELEGRAM_BOT_TOKEN",
        "FNB_R2_ACCESS_KEY_ID",
        "FNB_R2_SECRET_ACCESS_KEY",
        "POSTGRES_PASSWORD",
    ):
        secret = env.get(key, "").strip()
        if secret and len(secret) >= 4:
            cleaned = cleaned.replace(secret, "[REDACTED]")
    cleaned = re.sub(
        r"((?:Signature|Credential|token|password|secret|authorization)=?)([A-Za-z0-9/+=._-]{8,})",
        r"\1[REDACTED]",
        cleaned,
        flags=re.IGNORECASE,
    )
    return cleaned


def vn_now_str(now: dt.datetime | None = None) -> str:
    current = now or dt.datetime.now(VN_TZ)
    return current.strftime("%H:%M:%S · %d/%m/%Y")


def parse_retention_days(env: dict[str, str]) -> int:
    raw = env.get("FNB_BACKUP_LOCAL_RETENTION_DAYS", "").strip()
    if not raw:
        return DEFAULT_LOCAL_RETENTION_DAYS
    try:
        days = int(raw)
    except ValueError as err:
        raise BackupConfigError(
            f"FNB_BACKUP_LOCAL_RETENTION_DAYS không hợp lệ: {raw!r}"
        ) from err
    if days < 1 or days > 3650:
        raise BackupConfigError(
            f"FNB_BACKUP_LOCAL_RETENTION_DAYS phải nằm trong khoảng 1..3650 (nhận {days})."
        )
    return days


def resolve_r2_config(env: dict[str, str]) -> dict[str, str] | None:
    account_id = env.get("FNB_R2_ACCOUNT_ID", "").strip()
    bucket = env.get("FNB_R2_BACKUP_BUCKET", "").strip()
    access_key = env.get("FNB_R2_ACCESS_KEY_ID", "").strip()
    secret_key = env.get("FNB_R2_SECRET_ACCESS_KEY", "").strip()

    present = {
        "FNB_R2_ACCOUNT_ID": bool(account_id),
        "FNB_R2_BACKUP_BUCKET": bool(bucket),
        "FNB_R2_ACCESS_KEY_ID": bool(access_key),
        "FNB_R2_SECRET_ACCESS_KEY": bool(secret_key),
    }
    if not any(present.values()):
        return None
    missing = [name for name, ok in present.items() if not ok]
    if missing:
        raise BackupConfigError(
            f"Cấu hình Cloudflare R2 chưa đầy đủ (thiếu: {', '.join(missing)})."
        )

    if not R2_ACCOUNT_RE.match(account_id):
        raise BackupConfigError("FNB_R2_ACCOUNT_ID không hợp lệ.")
    if not R2_BUCKET_RE.match(bucket):
        raise BackupConfigError("FNB_R2_BACKUP_BUCKET không hợp lệ.")

    raw_prefix = env.get("FNB_R2_PREFIX", "daily").strip().strip("/")
    prefix = raw_prefix or "daily"
    if ".." in prefix or not R2_PREFIX_RE.match(prefix):
        raise BackupConfigError("FNB_R2_PREFIX không hợp lệ.")

    override = env.get("FNB_R2_ENDPOINT_OVERRIDE", "").strip().rstrip("/")
    if override:
        parsed = urllib.parse.urlparse(override)
        if parsed.scheme not in ("http", "https") or not parsed.netloc:
            raise BackupConfigError("FNB_R2_ENDPOINT_OVERRIDE không hợp lệ.")
        endpoint = override
    else:
        endpoint = f"https://{account_id}.r2.cloudflarestorage.com"

    return {
        "account_id": account_id,
        "bucket": bucket,
        "access_key": access_key,
        "secret_key": secret_key,
        "prefix": prefix,
        "endpoint": endpoint,
    }


def _hmac_sha256(key: bytes, msg: str) -> bytes:
    return hmac.new(key, msg.encode("utf-8"), hashlib.sha256).digest()


def sign_s3_v4_headers(
    *,
    method: str,
    host: str,
    canonical_uri: str,
    payload_sha256: str,
    access_key: str,
    secret_key: str,
    amz_dt: str,
    region: str = "auto",
    service: str = "s3",
    extra_headers: dict[str, str] | None = None,
) -> dict[str, str]:
    date_stamp = amz_dt[:8]
    encoded_uri = urllib.parse.quote(canonical_uri, safe="/-_.~")

    headers_to_sign: dict[str, str] = {
        "host": host,
        "x-amz-content-sha256": payload_sha256,
        "x-amz-date": amz_dt,
    }
    if extra_headers:
        for k, v in extra_headers.items():
            headers_to_sign[k.lower().strip()] = v.strip()

    sorted_keys = sorted(headers_to_sign.keys())
    canonical_headers = "".join(f"{k}:{headers_to_sign[k]}\n" for k in sorted_keys)
    signed_headers = ";".join(sorted_keys)

    canonical_request = "\n".join([
        method.upper(),
        encoded_uri,
        "",  # empty query string
        canonical_headers,
        signed_headers,
        payload_sha256,
    ])
    canonical_hash = hashlib.sha256(canonical_request.encode("utf-8")).hexdigest()
    scope = f"{date_stamp}/{region}/{service}/aws4_request"
    string_to_sign = "\n".join([
        "AWS4-HMAC-SHA256",
        amz_dt,
        scope,
        canonical_hash,
    ])

    k_date = _hmac_sha256(f"AWS4{secret_key}".encode("utf-8"), date_stamp)
    k_region = _hmac_sha256(k_date, region)
    k_service = _hmac_sha256(k_region, service)
    k_signing = _hmac_sha256(k_service, "aws4_request")
    signature = hmac.new(k_signing, string_to_sign.encode("utf-8"), hashlib.sha256).hexdigest()

    out_headers = dict(extra_headers or {})
    out_headers["Host"] = host
    out_headers["x-amz-date"] = amz_dt
    out_headers["x-amz-content-sha256"] = payload_sha256
    out_headers["Authorization"] = (
        f"AWS4-HMAC-SHA256 Credential={access_key}/{scope}, "
        f"SignedHeaders={signed_headers}, Signature={signature}"
    )
    return out_headers


def _open_owned_dir(path: Path, create: bool) -> int:
    if create:
        path.mkdir(mode=0o700, exist_ok=True)
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        st = os.fstat(fd)
        if not stat.S_ISDIR(st.st_mode):
            raise BackupExecutionError(f"Đường dẫn không phải thư mục: {path}")
        if st.st_uid != os.geteuid():
            raise BackupExecutionError(f"Thư mục sao lưu phải thuộc user hiện tại: {path}")
        if create:
            os.fchmod(fd, 0o700)
        return fd
    except Exception:
        os.close(fd)
        raise


def create_atomic_local_dump(
    project_dir: Path,
    now: dt.datetime | None = None,
) -> dict[str, Any]:
    backups_root = project_dir / "backups"
    daily_dir = backups_root / "daily"

    root_fd = _open_owned_dir(backups_root, create=True)
    os.close(root_fd)
    daily_fd = _open_owned_dir(daily_dir, create=True)

    current = now or dt.datetime.now(VN_TZ)
    ts = current.strftime("%Y%m%d_%H%M%S")
    filename = f"fnb_pos_{ts}_{uuid4().hex[:8]}.sql.gz"
    partial = f".{filename}.partial"

    try:
        file_fd = os.open(
            partial,
            os.O_CREAT | os.O_EXCL | os.O_RDWR | os.O_NOFOLLOW,
            0o600,
            dir_fd=daily_fd,
        )
        try:
            with os.fdopen(file_fd, "w+b") as output:
                os.fchmod(output.fileno(), 0o600)
                try:
                    dump = subprocess.run(
                        [
                            "docker",
                            "compose",
                            "exec",
                            "-T",
                            "-u",
                            "postgres",
                            "postgres",
                            "pg_dump",
                            "-U",
                            "postgres",
                            "-d",
                            "fnb_pos",
                            "--no-password",
                            "--no-owner",
                            "--no-privileges",
                            "--compress=6",
                        ],
                        cwd=str(project_dir),
                        stdout=output,
                        stderr=subprocess.PIPE,
                        timeout=PG_DUMP_TIMEOUT_SEC,
                    )
                except subprocess.TimeoutExpired as err:
                    raise BackupExecutionError("pg_dump quá thời gian (180s).") from err

                if dump.returncode != 0:
                    stderr_snippet = (dump.stderr or b"").decode("utf-8", errors="replace").strip()[:200]
                    detail = f" ({stderr_snippet})" if stderr_snippet else ""
                    raise BackupExecutionError(f"pg_dump trả mã lỗi {dump.returncode}{detail}.")

                output.flush()
                size_bytes = os.fstat(output.fileno()).st_size
                if size_bytes <= 0:
                    raise BackupExecutionError("File pg_dump trống (0 byte).")

                output.seek(0)
                try:
                    gzip_check = subprocess.run(
                        ["gzip", "-t"],
                        stdin=output,
                        stdout=subprocess.DEVNULL,
                        stderr=subprocess.DEVNULL,
                        timeout=GZIP_TEST_TIMEOUT_SEC,
                    )
                except subprocess.TimeoutExpired as err:
                    raise BackupExecutionError("Kiểm tra gzip -t quá thời gian.") from err

                if gzip_check.returncode != 0:
                    raise BackupExecutionError("File sao lưu không qua kiểm tra gzip -t.")

                output.seek(0)
                digest = hashlib.sha256()
                while True:
                    chunk = output.read(65536)
                    if not chunk:
                        break
                    digest.update(chunk)
                local_sha256 = digest.hexdigest()
                os.fsync(output.fileno())

            os.replace(partial, filename, src_dir_fd=daily_fd, dst_dir_fd=daily_fd)
            try:
                os.fsync(daily_fd)
            except OSError:
                with suppress(FileNotFoundError):
                    os.unlink(filename, dir_fd=daily_fd)
                raise
        finally:
            with suppress(FileNotFoundError):
                os.unlink(partial, dir_fd=daily_fd)
    finally:
        os.close(daily_fd)

    return {
        "filename": filename,
        "path": str(daily_dir / filename),
        "size_bytes": size_bytes,
        "sha256": local_sha256,
    }


def rotate_daily_backups(
    daily_dir: Path,
    retention_days: int,
    keep_filename: str,
    now_epoch: float | None = None,
) -> tuple[int, int]:
    now_ts = now_epoch if now_epoch is not None else time.time()
    cutoff = now_ts - retention_days * 86400

    dir_fd = _open_owned_dir(daily_dir, create=False)
    try:
        entries: list[tuple[str, float]] = []
        for entry_name in os.listdir(daily_dir):
            if not DAILY_FILENAME_RE.match(entry_name):
                continue
            try:
                st = os.lstat(entry_name, dir_fd=dir_fd)
            except FileNotFoundError:
                continue
            if not stat.S_ISREG(st.st_mode):
                continue
            entries.append((entry_name, st.st_mtime))

        # Sort newest first and always keep the newly created file + at least 1 newest file.
        entries.sort(key=lambda item: item[1], reverse=True)
        newest_name = entries[0][0] if entries else keep_filename

        deleted = 0
        kept = 0
        for name, mtime in entries:
            if name == keep_filename or name == newest_name or mtime >= cutoff:
                kept += 1
                continue
            os.unlink(name, dir_fd=dir_fd)
            deleted += 1
        return deleted, kept
    finally:
        os.close(dir_fd)


def upload_and_verify_r2(
    file_path: Path,
    local_sha256: str,
    r2_cfg: dict[str, str],
) -> dict[str, Any]:
    filename = file_path.name
    object_key = f"{r2_cfg['prefix']}/{filename}"
    canonical_uri = f"/{r2_cfg['bucket']}/{object_key}"
    parsed_endpoint = urllib.parse.urlparse(r2_cfg["endpoint"])
    host = parsed_endpoint.netloc
    base_path = parsed_endpoint.path.rstrip("/")
    url = f"{parsed_endpoint.scheme}://{host}{base_path}{urllib.parse.quote(canonical_uri, safe='/-_.~')}"

    file_bytes = file_path.read_bytes()
    amz_dt_put = dt.datetime.now(dt.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    put_headers = sign_s3_v4_headers(
        method="PUT",
        host=host,
        canonical_uri=canonical_uri,
        payload_sha256=local_sha256,
        access_key=r2_cfg["access_key"],
        secret_key=r2_cfg["secret_key"],
        amz_dt=amz_dt_put,
        extra_headers={
            "Content-Type": "application/gzip",
            "Content-Length": str(len(file_bytes)),
        },
    )
    put_req = urllib.request.Request(url, data=file_bytes, headers=put_headers, method="PUT")
    try:
        with urllib.request.urlopen(put_req, timeout=R2_HTTP_TIMEOUT_SEC) as resp:
            resp.read()
            if resp.status not in (200, 201):
                raise BackupExecutionError(f"R2 PUT trả HTTP {resp.status}.")
    except urllib.error.HTTPError as err:
        raise BackupExecutionError(f"R2 upload thất bại (HTTP {err.code}).") from err
    except (urllib.error.URLError, OSError) as err:
        raise BackupExecutionError(f"Không kết nối được R2 khi upload: {err}.") from err

    amz_dt_get = dt.datetime.now(dt.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    get_headers = sign_s3_v4_headers(
        method="GET",
        host=host,
        canonical_uri=canonical_uri,
        payload_sha256=EMPTY_SHA256,
        access_key=r2_cfg["access_key"],
        secret_key=r2_cfg["secret_key"],
        amz_dt=amz_dt_get,
    )
    get_req = urllib.request.Request(url, headers=get_headers, method="GET")
    remote_digest = hashlib.sha256()
    try:
        with urllib.request.urlopen(get_req, timeout=R2_HTTP_TIMEOUT_SEC) as resp:
            while True:
                chunk = resp.read(65536)
                if not chunk:
                    break
                remote_digest.update(chunk)
    except urllib.error.HTTPError as err:
        raise BackupExecutionError(f"R2 download xác minh thất bại (HTTP {err.code}).") from err
    except (urllib.error.URLError, OSError) as err:
        raise BackupExecutionError(f"Không kết nối được R2 khi xác minh SHA-256: {err}.") from err

    remote_sha256 = remote_digest.hexdigest()
    if remote_sha256 != local_sha256:
        raise BackupExecutionError("Đối chiếu SHA-256 trên Cloudflare R2 không khớp bản local.")

    return {
        "object_key": object_key,
        "remote_sha256": remote_sha256,
    }


def _format_size(size_bytes: int) -> str:
    if size_bytes >= 1024 * 1024:
        return f"{size_bytes / (1024 * 1024):.2f} MB"
    return f"{size_bytes / 1024.0:.1f} KB"


def format_telegram_report(
    *,
    project_name: str,
    local_result: dict[str, Any] | None,
    retention_days: int,
    kept_count: int,
    deleted_count: int,
    r2_status: str,
    r2_detail: str,
    error_message: str | None = None,
    now: dt.datetime | None = None,
) -> str:
    proj = html.escape(project_name)
    ts = vn_now_str(now)

    if error_message:
        lines = [
            f"🔴 <b>[{proj}] CẢNH BÁO SAO LƯU THẤT BẠI</b>",
            "────────────────",
        ]
        if local_result:
            lines.append(
                f"• Local VPS: ✅ <code>{html.escape(local_result['filename'])}</code> "
                f"(<b>{_format_size(local_result['size_bytes'])}</b>)"
            )
        else:
            lines.append("• Local VPS: ❌ Chưa tạo được bản sao")
        lines.append(f"• Chi tiết lỗi: <code>{html.escape(error_message)}</code>")
        lines.append(f"🕒 Lúc: {ts}")
        return "\n".join(lines)

    assert local_result is not None
    size_text = _format_size(local_result["size_bytes"])
    sha_short = local_result["sha256"][:12]

    if r2_status == "verified":
        r2_line = f"• Cloudflare R2: ✅ Đã đẩy &amp; khớp SHA-256 (tự xóa sau {DEFAULT_R2_LIFECYCLE_DAYS} ngày)"
    else:
        r2_line = f"• Cloudflare R2: ⏸ {html.escape(r2_detail)}"

    rotate_note = f"đang giữ {kept_count} bản · xoay vòng {retention_days} ngày"
    if deleted_count > 0:
        rotate_note += f" · đã dọn {deleted_count} bản cũ"

    return "\n".join([
        f"💾 <b>[{proj}] SAO LƯU TỰ ĐỘNG THÀNH CÔNG</b>",
        "────────────────",
        f"• File: <code>{html.escape(local_result['filename'])}</code>",
        f"• Dung lượng: <b>{size_text}</b> · SHA-256: <code>{sha_short}</code>",
        f"• Local VPS: ✅ Hợp lệ ({rotate_note})",
        r2_line,
        f"🕒 Lúc: {ts}",
    ])


def send_telegram_message(env: dict[str, str], text: str) -> bool:
    token = env.get("FNB_TELEGRAM_BOT_TOKEN", "").strip()
    chat_id = env.get("FNB_TELEGRAM_CHAT_ID", "").strip()
    if not token or not chat_id or not text:
        return False

    api_base = env.get("FNB_TELEGRAM_API_BASE", "https://api.telegram.org").strip().rstrip("/")
    url = f"{api_base}/bot{token}/sendMessage"

    def _post(payload: dict[str, Any]) -> None:
        data = json.dumps(payload).encode("utf-8")
        req = urllib.request.Request(
            url,
            data=data,
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=8) as resp:
            resp.read()

    try:
        _post({
            "chat_id": chat_id,
            "text": text,
            "parse_mode": "HTML",
            "disable_web_page_preview": True,
        })
        return True
    except urllib.error.HTTPError as err:
        if err.code == 400:
            plain = re.sub(r"</?(?:b|code|pre|i)>", "", text)
            try:
                _post({"chat_id": chat_id, "text": plain, "disable_web_page_preview": True})
                return True
            except Exception as err2:
                print(f"[nightly-backup] Telegram plain fallback failed: {redact_secrets(str(err2), env)}", file=sys.stderr)
                return False
        print(f"[nightly-backup] Telegram HTTP {err.code}", file=sys.stderr)
        return False
    except Exception as err:
        print(f"[nightly-backup] Telegram send failed: {redact_secrets(str(err), env)}", file=sys.stderr)
        return False


def inspect_backup_readiness(env: dict[str, str]) -> dict[str, Any]:
    project_dir = Path(env.get("FNB_PROJECT_DIR", "/opt/fnb-pos").strip() or "/opt/fnb-pos")
    retention_days = parse_retention_days(env)
    r2_cfg = resolve_r2_config(env)

    backups_root = project_dir / "backups"
    daily_dir = backups_root / "daily"
    if not project_dir.is_dir():
        raise BackupConfigError(f"FNB_PROJECT_DIR không tồn tại: {project_dir}")

    for path in (backups_root, daily_dir):
        if path.exists():
            fd = _open_owned_dir(path, create=False)
            os.close(fd)

    return {
        "project_dir": str(project_dir),
        "backups_root": str(backups_root),
        "daily_dir": str(daily_dir),
        "daily_dir_exists": daily_dir.exists(),
        "local_retention_days": retention_days,
        "r2_configured": r2_cfg is not None,
        "r2_bucket": r2_cfg["bucket"] if r2_cfg else None,
        "r2_prefix": r2_cfg["prefix"] if r2_cfg else None,
        "telegram_configured": bool(
            env.get("FNB_TELEGRAM_BOT_TOKEN", "").strip()
            and env.get("FNB_TELEGRAM_CHAT_ID", "").strip()
        ),
    }


def run_nightly_backup(
    env: dict[str, str],
    *,
    dry_run: bool = False,
    stdout_only: bool = False,
    no_telegram: bool = False,
) -> int:
    project_name = env.get("FNB_ALERT_PROJECT_NAME", "Ăn Vặt Tran").strip() or "Ăn Vặt Tran"
    retention_days = DEFAULT_LOCAL_RETENTION_DAYS
    local_result: dict[str, Any] | None = None
    deleted_count = 0
    kept_count = 0

    if dry_run:
        try:
            summary = inspect_backup_readiness(env)
            print(json.dumps(summary, ensure_ascii=False, indent=2))
            return 0
        except (BackupConfigError, BackupExecutionError) as err:
            print(json.dumps({"error": redact_secrets(str(err), env)}, ensure_ascii=False), file=sys.stderr)
            return 1

    try:
        project_dir = Path(env.get("FNB_PROJECT_DIR", "/opt/fnb-pos").strip() or "/opt/fnb-pos")
        if not project_dir.is_dir():
            raise BackupConfigError(f"FNB_PROJECT_DIR không tồn tại: {project_dir}")
        retention_days = parse_retention_days(env)
        r2_cfg = resolve_r2_config(env)

        local_result = create_atomic_local_dump(project_dir)
        deleted_count, kept_count = rotate_daily_backups(
            project_dir / "backups" / "daily",
            retention_days=retention_days,
            keep_filename=local_result["filename"],
        )

        if r2_cfg is None:
            r2_status = "unconfigured"
            r2_detail = "Chưa cấu hình (/etc/fnb-backup-r2.env)"
        else:
            r2_res = upload_and_verify_r2(
                Path(local_result["path"]),
                local_result["sha256"],
                r2_cfg,
            )
            r2_status = "verified"
            r2_detail = r2_res["object_key"]

        report = format_telegram_report(
            project_name=project_name,
            local_result=local_result,
            retention_days=retention_days,
            kept_count=kept_count,
            deleted_count=deleted_count,
            r2_status=r2_status,
            r2_detail=r2_detail,
        )
        if stdout_only:
            print(report)
        if not no_telegram:
            send_telegram_message(env, report)
        return 0
    except (BackupConfigError, BackupExecutionError) as err:
        safe_err = redact_secrets(str(err), env)
        report = format_telegram_report(
            project_name=project_name,
            local_result=local_result,
            retention_days=retention_days,
            kept_count=kept_count,
            deleted_count=deleted_count,
            r2_status="failed",
            r2_detail=safe_err,
            error_message=safe_err,
        )
        if stdout_only:
            print(report, file=sys.stderr)
        if not no_telegram:
            send_telegram_message(env, report)
        return 1
    except Exception as err:
        safe_err = redact_secrets(f"Lỗi không mong muốn: {type(err).__name__}: {err}", env)
        report = format_telegram_report(
            project_name=project_name,
            local_result=local_result,
            retention_days=retention_days,
            kept_count=kept_count,
            deleted_count=deleted_count,
            r2_status="failed",
            r2_detail=safe_err,
            error_message=safe_err,
        )
        if stdout_only:
            print(report, file=sys.stderr)
        if not no_telegram:
            send_telegram_message(env, report)
        return 1


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Hybrid nightly PostgreSQL backup (Local VPS + Cloudflare R2).")
    parser.add_argument("--dry-run", action="store_true", help="Validate configuration and directories without backing up.")
    parser.add_argument("--stdout", action="store_true", help="Print formatted notification message to stdout.")
    parser.add_argument("--no-telegram", action="store_true", help="Skip sending Telegram notification.")
    args = parser.parse_args(argv)

    env = load_merged_env()
    return run_nightly_backup(
        env,
        dry_run=args.dry_run,
        stdout_only=args.stdout,
        no_telegram=args.no_telegram,
    )


if __name__ == "__main__":
    sys.exit(main())
