"""Unit tests for scripts/monitoring/nightly-backup.py."""

from __future__ import annotations

import gzip
import hashlib
import importlib.util
import json
import os
import subprocess
import tempfile
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from unittest import mock

MONITORING_DIR = Path(__file__).resolve().parents[1]
SCRIPT_PATH = MONITORING_DIR / "nightly-backup.py"


def _load_module():
    spec = importlib.util.spec_from_file_location("nightly_backup", SCRIPT_PATH)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


nb = _load_module()


class _MockR2AndTelegramState:
    def __init__(self, *, corrupt_get: bool = False) -> None:
        self.objects: dict[str, bytes] = {}
        self.put_headers: dict[str, str] = {}
        self.get_headers: dict[str, str] = {}
        self.telegram_messages: list[str] = []
        self.corrupt_get = corrupt_get


def _start_mock_server(state: _MockR2AndTelegramState) -> tuple[HTTPServer, threading.Thread]:
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: object) -> None:
            return

        def do_PUT(self) -> None:
            length = int(self.headers.get("Content-Length", "0"))
            body = self.rfile.read(length)
            state.objects[self.path] = body
            state.put_headers = {k.lower(): v for k, v in self.headers.items()}
            self.send_response(200)
            self.end_headers()

        def do_GET(self) -> None:
            state.get_headers = {k.lower(): v for k, v in self.headers.items()}
            payload = state.objects.get(self.path)
            if payload is None:
                self.send_response(404)
                self.end_headers()
                return
            if state.corrupt_get:
                payload = payload + b"corrupted"
            self.send_response(200)
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

        def do_POST(self) -> None:
            if self.path.endswith("/sendMessage"):
                length = int(self.headers.get("Content-Length", "0"))
                body = json.loads(self.rfile.read(length).decode("utf-8"))
                state.telegram_messages.append(str(body.get("text", "")))
                payload = b'{"ok":true}'
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)
                return
            self.send_response(404)
            self.end_headers()

    server = HTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server, thread


class NightlyBackupTests(unittest.TestCase):
    def test_sigv4_headers_format_and_determinism(self) -> None:
        headers_a = nb.sign_s3_v4_headers(
            method="PUT",
            host="acct123.r2.cloudflarestorage.com",
            canonical_uri="/fnb-backups/daily/fnb_pos_test.sql.gz",
            payload_sha256="a" * 64,
            access_key="AKIA_TEST_KEY",
            secret_key="SECRET_TEST_KEY",
            amz_dt="20261216T001500Z",
            extra_headers={"Content-Type": "application/gzip", "Content-Length": "123"},
        )
        headers_b = nb.sign_s3_v4_headers(
            method="PUT",
            host="acct123.r2.cloudflarestorage.com",
            canonical_uri="/fnb-backups/daily/fnb_pos_test.sql.gz",
            payload_sha256="a" * 64,
            access_key="AKIA_TEST_KEY",
            secret_key="SECRET_TEST_KEY",
            amz_dt="20261216T001500Z",
            extra_headers={"Content-Type": "application/gzip", "Content-Length": "123"},
        )
        self.assertEqual(headers_a, headers_b)
        self.assertIn(
            "AWS4-HMAC-SHA256 Credential=AKIA_TEST_KEY/20261216/auto/s3/aws4_request, "
            "SignedHeaders=content-length;content-type;host;x-amz-content-sha256;x-amz-date, "
            "Signature=",
            headers_a["Authorization"],
        )

    def test_resolve_r2_config_handles_unconfigured_and_partial(self) -> None:
        self.assertIsNone(nb.resolve_r2_config({}))
        with self.assertRaises(nb.BackupConfigError):
            nb.resolve_r2_config({
                "FNB_R2_ACCOUNT_ID": "abc123",
                "FNB_R2_BACKUP_BUCKET": "pos-backups",
            })

    def test_local_rotation_preserves_day0_manual_and_newest(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            backups_dir = root / "backups"
            daily_dir = backups_dir / "daily"
            backups_dir.mkdir(mode=0o700)
            daily_dir.mkdir(mode=0o700)

            day0 = backups_dir / "day0-clean-20261214_232439.sql.gz"
            manual = backups_dir / "backup_manual_20261215_120000_deadbeef.sql.gz"
            day0.write_bytes(b"day0")
            manual.write_bytes(b"manual")

            now = time.time()
            old_daily = daily_dir / "fnb_pos_20261101_001500_aaaaaaaa.sql.gz"
            recent_daily = daily_dir / "fnb_pos_20261210_001500_bbbbbbbb.sql.gz"
            newest_daily = daily_dir / "fnb_pos_20261216_001500_cccccccc.sql.gz"
            for p, age_days in ((old_daily, 20), (recent_daily, 6), (newest_daily, 0)):
                p.write_bytes(b"gz")
                os.utime(p, (now - age_days * 86400, now - age_days * 86400))

            deleted, kept = nb.rotate_daily_backups(
                daily_dir,
                retention_days=14,
                keep_filename=newest_daily.name,
                now_epoch=now,
            )
            self.assertEqual(deleted, 1)
            self.assertEqual(kept, 2)
            self.assertFalse(old_daily.exists())
            self.assertTrue(recent_daily.exists())
            self.assertTrue(newest_daily.exists())
            self.assertTrue(day0.exists())
            self.assertTrue(manual.exists())

    def test_atomic_dump_cleans_partial_on_failure(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            project_dir = Path(tmp)

            def fake_run(cmd, **kwargs):
                if cmd[0] == "docker":
                    kwargs["stdout"].write(b"partial-bytes")
                    return subprocess.CompletedProcess(cmd, 1, stderr=b"pg error")
                return subprocess.CompletedProcess(cmd, 0)

            with mock.patch.object(nb.subprocess, "run", side_effect=fake_run):
                with self.assertRaises(nb.BackupExecutionError):
                    nb.create_atomic_local_dump(project_dir)

            daily_dir = project_dir / "backups" / "daily"
            self.assertEqual(list(daily_dir.iterdir()), [])

    def test_hybrid_backup_r2_upload_roundtrip_and_telegram_redaction(self) -> None:
        state = _MockR2AndTelegramState(corrupt_get=False)
        server, thread = _start_mock_server(state)
        base_url = f"http://127.0.0.1:{server.server_port}"
        sample_gz = gzip.compress(b"-- PostgreSQL test dump\nSELECT 1;\n")
        expected_sha = hashlib.sha256(sample_gz).hexdigest()

        try:
            with tempfile.TemporaryDirectory() as tmp:
                project_dir = Path(tmp)

                def fake_run(cmd, **kwargs):
                    if cmd[0] == "docker":
                        kwargs["stdout"].write(sample_gz)
                        return subprocess.CompletedProcess(cmd, 0, stderr=b"")
                    if cmd == ["gzip", "-t"]:
                        return subprocess.CompletedProcess(cmd, 0)
                    raise AssertionError(f"Unexpected cmd: {cmd}")

                env = {
                    "FNB_PROJECT_DIR": str(project_dir),
                    "FNB_ALERT_PROJECT_NAME": "Ăn Vặt Tran",
                    "FNB_BACKUP_LOCAL_RETENTION_DAYS": "14",
                    "FNB_R2_ACCOUNT_ID": "acct123456",
                    "FNB_R2_BACKUP_BUCKET": "fnb-pos-backups",
                    "FNB_R2_ACCESS_KEY_ID": "R2_ACCESS_KEY_EXAMPLE",
                    "FNB_R2_SECRET_ACCESS_KEY": "R2_SUPER_SECRET_VALUE",
                    "FNB_R2_PREFIX": "daily",
                    "FNB_R2_ENDPOINT_OVERRIDE": base_url,
                    "FNB_TELEGRAM_BOT_TOKEN": "12345:BOT_SECRET",
                    "FNB_TELEGRAM_CHAT_ID": "-100999",
                    "FNB_TELEGRAM_API_BASE": base_url,
                }

                with mock.patch.object(nb.subprocess, "run", side_effect=fake_run):
                    rc = nb.run_nightly_backup(env)

                self.assertEqual(rc, 0)
                self.assertEqual(len(state.objects), 1)
                uploaded_bytes = next(iter(state.objects.values()))
                self.assertEqual(hashlib.sha256(uploaded_bytes).hexdigest(), expected_sha)
                self.assertIn("authorization", state.put_headers)
                self.assertIn("authorization", state.get_headers)
                self.assertEqual(len(state.telegram_messages), 1)
                msg = state.telegram_messages[0]
                self.assertIn("SAO LƯU TỰ ĐỘNG THÀNH CÔNG", msg)
                self.assertIn("khớp SHA-256", msg)
                self.assertIn("30 ngày", msg)
                self.assertNotIn("R2_SUPER_SECRET_VALUE", msg)
                self.assertNotIn("R2_ACCESS_KEY_EXAMPLE", msg)
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=2)

    def test_r2_sha256_mismatch_alerts_and_exits_nonzero(self) -> None:
        state = _MockR2AndTelegramState(corrupt_get=True)
        server, thread = _start_mock_server(state)
        base_url = f"http://127.0.0.1:{server.server_port}"
        sample_gz = gzip.compress(b"-- PostgreSQL test dump\nSELECT 2;\n")

        try:
            with tempfile.TemporaryDirectory() as tmp:
                project_dir = Path(tmp)

                def fake_run(cmd, **kwargs):
                    if cmd[0] == "docker":
                        kwargs["stdout"].write(sample_gz)
                        return subprocess.CompletedProcess(cmd, 0, stderr=b"")
                    if cmd == ["gzip", "-t"]:
                        return subprocess.CompletedProcess(cmd, 0)
                    raise AssertionError(f"Unexpected cmd: {cmd}")

                env = {
                    "FNB_PROJECT_DIR": str(project_dir),
                    "FNB_R2_ACCOUNT_ID": "acct123456",
                    "FNB_R2_BACKUP_BUCKET": "fnb-pos-backups",
                    "FNB_R2_ACCESS_KEY_ID": "R2_ACCESS_KEY_EXAMPLE",
                    "FNB_R2_SECRET_ACCESS_KEY": "R2_SUPER_SECRET_VALUE",
                    "FNB_R2_ENDPOINT_OVERRIDE": base_url,
                    "FNB_TELEGRAM_BOT_TOKEN": "12345:BOT_SECRET",
                    "FNB_TELEGRAM_CHAT_ID": "-100999",
                    "FNB_TELEGRAM_API_BASE": base_url,
                }

                with mock.patch.object(nb.subprocess, "run", side_effect=fake_run):
                    rc = nb.run_nightly_backup(env)

                self.assertEqual(rc, 1)
                self.assertEqual(len(state.telegram_messages), 1)
                msg = state.telegram_messages[0]
                self.assertIn("CẢNH BÁO SAO LƯU THẤT BẠI", msg)
                self.assertIn("SHA-256", msg)
                self.assertNotIn("R2_SUPER_SECRET_VALUE", msg)
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=2)

    def test_unconfigured_r2_succeeds_local_only_and_dry_run(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            project_dir = Path(tmp)
            sample_gz = gzip.compress(b"SELECT 1;")

            def fake_run(cmd, **kwargs):
                if cmd[0] == "docker":
                    kwargs["stdout"].write(sample_gz)
                    return subprocess.CompletedProcess(cmd, 0, stderr=b"")
                if cmd == ["gzip", "-t"]:
                    return subprocess.CompletedProcess(cmd, 0)
                raise AssertionError(f"Unexpected cmd: {cmd}")

            env = {"FNB_PROJECT_DIR": str(project_dir)}
            self.assertEqual(nb.run_nightly_backup(env, dry_run=True), 0)
            with mock.patch.object(nb.subprocess, "run", side_effect=fake_run):
                rc = nb.run_nightly_backup(env, no_telegram=True)
            self.assertEqual(rc, 0)
            daily_files = list((project_dir / "backups" / "daily").glob("fnb_pos_*.sql.gz"))
            self.assertEqual(len(daily_files), 1)


if __name__ == "__main__":
    unittest.main()
