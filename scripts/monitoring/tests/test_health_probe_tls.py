"""Unit tests for internal TLS expiry monitoring inside scripts/monitoring/health-probe.sh."""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

MONITORING_DIR = Path(__file__).resolve().parents[1]
HEALTH_PROBE = MONITORING_DIR / "health-probe.sh"


def _make_self_signed_cert(cert_path: Path, key_path: Path, days: int) -> None:
    subprocess.run(
        [
            "openssl",
            "req",
            "-x509",
            "-newkey",
            "rsa:2048",
            "-nodes",
            "-keyout",
            str(key_path),
            "-out",
            str(cert_path),
            "-days",
            str(days),
            "-subj",
            "/CN=fnb-internal-test",
        ],
        check=True,
        capture_output=True,
    )


class _MockServerState:
    def __init__(self) -> None:
        self.telegram_messages: list[str] = []


def _start_mock_server(state: _MockServerState) -> tuple[HTTPServer, threading.Thread]:
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: object) -> None:
            return

        def do_GET(self) -> None:
            if self.path == "/api/v1/health":
                payload = json.dumps({"status": "ok", "database": "connected"}).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)
                return
            self.send_response(404)
            self.end_headers()

        def do_POST(self) -> None:
            length = int(self.headers.get("Content-Length", "0"))
            raw = self.rfile.read(length) if length > 0 else b"{}"
            body = json.loads(raw.decode("utf-8"))
            state.telegram_messages.append(str(body.get("text", "")))
            payload = json.dumps({"ok": True}).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

    server = HTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server, thread


class TestHealthProbeInternalTls(unittest.TestCase):
    def _run_probe(self, port: int, state_dir: Path, cert_dir: Path, bin_dir: Path, warn_days: int = 21) -> subprocess.CompletedProcess[str]:
        path_val = os.environ.get("PATH", "")
        if shutil.which("free") is None:
            path_val = f"{bin_dir}{os.pathsep}{path_val}"
        env = {
            **os.environ,
            "PATH": path_val,
            "MONITOR_ENV_FILE": str(state_dir / "nonexistent.env"),
            "FNB_MONITOR_STATE_DIR": str(state_dir),
            "FNB_HEALTH_URL": f"http://127.0.0.1:{port}/api/v1/health",
            "FNB_TELEGRAM_API_BASE": f"http://127.0.0.1:{port}",
            "FNB_TELEGRAM_BOT_TOKEN": "test-bot-token",
            "FNB_TELEGRAM_CHAT_ID": "-100123456",
            "FNB_INTERNAL_TLS_DIR": str(cert_dir),
            "FNB_INTERNAL_TLS_WARN_DAYS": str(warn_days),
            "FNB_INTERNAL_TLS_COOLDOWN_SEC": "43200",
            "FNB_DISK_WARN_PCT": "99",
            "FNB_RAM_WARN_PCT": "99",
        }
        return subprocess.run(["bash", str(HEALTH_PROBE)], env=env, capture_output=True, text=True, check=False)

    def test_healthy_certs_emit_no_alert_and_expiring_cert_alerts_once_with_cooldown(self) -> None:
        state = _MockServerState()
        server, thread = _start_mock_server(state)
        try:
            port = server.server_address[1]
            with tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                state_dir = root / "state"
                cert_dir = root / "certs"
                bin_dir = root / "bin"
                state_dir.mkdir()
                cert_dir.mkdir()
                bin_dir.mkdir()

                free_shim = bin_dir / "free"
                free_shim.write_text("#!/bin/sh\nprintf '              total        used        free\\nMem:           3891         988        1200\\n'\n")
                free_shim.chmod(0o755)

                _make_self_signed_cert(cert_dir / "api-server.crt", cert_dir / "api-server.key", days=60)
                _make_self_signed_cert(cert_dir / "postgres.crt", cert_dir / "postgres.key", days=60)
                _make_self_signed_cert(cert_dir / "ca.crt", cert_dir / "ca.key", days=365)

                healthy_res = self._run_probe(port, state_dir, cert_dir, bin_dir, warn_days=21)
                self.assertEqual(healthy_res.returncode, 0, healthy_res.stderr)
                self.assertEqual(state.telegram_messages, [])
                self.assertFalse((state_dir / "cd_internal_tls_expiry.ts").exists())

                # Rotate api-server.crt to 5 days left -> triggers warning alert
                _make_self_signed_cert(cert_dir / "api-server.crt", cert_dir / "api-server.key", days=5)
                warn_res = self._run_probe(port, state_dir, cert_dir, bin_dir, warn_days=21)
                self.assertEqual(warn_res.returncode, 0, warn_res.stderr)
                self.assertEqual(len(state.telegram_messages), 1)
                self.assertIn("CHỨNG CHỈ INTERNAL TLS SẮP HẾT HẠN", state.telegram_messages[0])
                self.assertIn("api-server.crt", state.telegram_messages[0])
                self.assertIn("provision-internal-tls.sh", state.telegram_messages[0])
                self.assertTrue((state_dir / "cd_internal_tls_expiry.ts").exists())

                # Second immediate run is suppressed by cooldown
                suppressed_res = self._run_probe(port, state_dir, cert_dir, bin_dir, warn_days=21)
                self.assertEqual(suppressed_res.returncode, 0, suppressed_res.stderr)
                self.assertEqual(len(state.telegram_messages), 1)
        finally:
            server.shutdown()
            server.server_close()
            thread.join(timeout=2)


if __name__ == "__main__":
    unittest.main()
