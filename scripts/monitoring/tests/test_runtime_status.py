"""No real Docker daemon or network is needed by these regression tests."""
import contextlib
import io
import json
import subprocess
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
try:
    import runtime_status as status
finally:
    sys.path.pop(0)

API = "sha256:" + "a" * 64
WEB = "sha256:" + "b" * 64
ARGS = ["--project", "lab", "--domain", "pos.test"]
ENV = {"FNB_EXPECTED_API_ID": API, "FNB_EXPECTED_WEB_ID": WEB}


class RuntimeStatusTests(unittest.TestCase):
    def setUp(self):
        self.services = ["api-server", "caddy", "postgres", "clamav", "biz-bot"]
        self.rows = [
            f"running healthy 0 {API}", f"running none 1 {WEB}",
            f"running healthy 0 {API}", f"running healthy 0 {API}", f"running none 0 {API}",
        ]
        self.requests = []
        self.body = json.dumps({"status": "ok", "database": "connected"})
        self.web_code = "200"
        self.api_code = "200"
        self.failure = None

    def fake_command(self, *args):
        if args[:2] == ("docker", "ps"):
            if self.failure == "ps":
                raise subprocess.CalledProcessError(1, args)
            self.assertIn("label=com.docker.compose.project=lab", args)
            self.assertIn("--all", args)
            return "\n".join(f"{name} {i:064x}" for i, name in enumerate(self.services))
        if args[:3] == ("docker", "container", "inspect"):
            self.assertIn("--format", args)
            self.assertNotIn(".Env", args[4])
            if self.failure == "inspect":
                raise subprocess.CalledProcessError(1, args)
            return self.rows[int(args[-1], 16)]
        self.assertEqual(args[:2], ("curl", "--disable"))
        self.assertFalse({"-k", "--insecure", "--data", "-X", "--request", "--upload-file"} & set(args))
        self.assertIn(args[-1], ("https://pos.test/", "https://pos.test/api/v1/health"))
        self.assertNotIn("--location", args)
        self.assertIn("--max-time", args)
        self.requests.append(args)
        if self.failure == "timeout" and "--resolve" in args:
            raise subprocess.TimeoutExpired(args, 10)
        if args[-1].endswith("/health"):
            return self.body + "\n" + self.api_code
        return "\n" + self.web_code

    def check(self, code=1, env=ENV, extra=()):
        with patch.dict(status.os.environ, env, clear=True), patch.object(
            status, "command", self.fake_command
        ), contextlib.redirect_stdout(io.StringIO()) as stream:
            result = status.main(ARGS + list(extra))
        self.assertEqual(result, code, stream.getvalue())
        return stream.getvalue()

    def test_valid_pair_and_both_https_routes(self):
        log = self.check(0)
        for value in (API, WEB, "restarts=1", "biz-bot", "clamav"):
            self.assertIn(value, log)
        self.assertEqual(len(self.requests), 4)
        self.assertEqual(sum("pos.test:443:127.0.0.1" in a for a in self.requests), 2)

    def test_no_baseline_is_not_verified(self):
        self.assertIn("UNVERIFIED", self.check(2, {}))

    def test_bad_pair_rejected_before_probes(self):
        for env in ({"FNB_EXPECTED_API_ID": API}, dict(ENV, FNB_EXPECTED_WEB_ID="short")):
            self.check(2, env)
        self.assertFalse(self.requests)

    def test_wrong_ids_even_when_health_ok(self):
        for key in ENV:
            self.check(env=dict(ENV, **{key: "sha256:" + "c" * 64}))
        self.assertEqual(len(self.requests), 8)

    def test_stopped_unhealthy_or_missing_probe(self):
        for state in ("exited healthy", "running unhealthy", "running starting", "running none"):
            self.rows[0] = f"{state} 0 {API}"
            self.check()

    def test_duplicate_and_missing_services(self):
        self.services[1] = "api-server"
        self.check()

    def test_optional_profiles_can_be_required(self):
        self.services = self.services[:3]
        self.check(0)
        self.check(extra=["--require", "biz-bot", "--require", "clamav"])

    def test_inventory_failure_overrides_unverified(self):
        self.failure = "ps"
        self.assertIn("FAIL docker ps", self.check(env={}))
        self.assertEqual(len(self.requests), 4)

    def test_duplicate_with_all_core_services_present(self):
        self.services.append("caddy")
        self.assertIn("FAIL caddy", self.check())

    def test_invalid_optional_health(self):
        self.rows[3] = f"running unhealthy 0 {WEB}"
        self.assertIn("FAIL clamav", self.check())

    def test_inspect_error_still_checks_https(self):
        self.failure = "inspect"
        self.check()
        self.assertEqual(len(self.requests), 4)

    def test_loopback_failure(self):
        self.failure = "timeout"
        self.check()

    def test_bad_health_body_is_not_logged(self):
        for body in ("secret", "[]", '{"status":"ok","database":"offline"}',
                     '{"status":"error","database":"connected"}'):
            self.body = body
            self.assertNotIn("secret", self.check())

    def test_redirect_and_http_errors(self):
        self.web_code = "302"
        self.check()
        self.web_code, self.api_code = "200", "503"
        self.check()

    def test_invalid_domain(self):
        with self.assertRaises(SystemExit), contextlib.redirect_stderr(io.StringIO()):
            status.main(["--project", "lab", "--domain", "user@pos.test/path"])
