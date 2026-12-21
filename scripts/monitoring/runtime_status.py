"""Read-only POS snapshot. No Compose startup, state files or notifications."""
import argparse
import json
import os
import re
import subprocess
from datetime import datetime, timezone

IMAGE = re.compile(r"sha256:[0-9a-f]{64}")
CORE = ("api-server", "caddy", "postgres")
OPTIONAL = ("clamav", "biz-bot")
ERRORS = (OSError, subprocess.SubprocessError, ValueError)


def command(*args):
    return subprocess.run(args, check=True, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                          text=True, timeout=15).stdout.strip()


def containers(project, required, expected):
    # Include stopped containers and the systemd-managed Compose run for biz-bot.
    inventory = command("docker", "ps", "--all", "--no-trunc", "--filter",
                        "label=com.docker.compose.project=" + project, "--format",
                        '{{.Label "com.docker.compose.service"}} {{.ID}}')
    services = {name: [] for name in CORE + OPTIONAL}
    for line in inventory.splitlines():
        name, _, cid = line.partition(" ")
        if name in services:
            services[name].append(cid)
    ok = True
    for name, ids in services.items():
        if not ids and name not in required:
            print(f"{name} absent (optional)")
            continue
        if len(ids) != 1 or not re.fullmatch("[0-9a-f]{64}", ids[0]):
            print(f"FAIL {name} expected one container, count={len(ids)}")
            ok = False
            continue
        try:
            row = command("docker", "container", "inspect", "--format",
                          "{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}"
                          "{{else}}none{{end}} {{.RestartCount}} {{.Image}}", ids[0])
            state, health, restarts, image = row.split()
        except ERRORS:
            print(f"FAIL {name} inspect")
            ok = False
            continue
        healthy = health == "healthy" or (health == "none" and name in ("caddy", "biz-bot"))
        valid = state == "running" and healthy and bool(IMAGE.fullmatch(image))
        target = expected.get(name)
        if target and image != target:
            valid = False
        print(f"{'OK' if valid else 'FAIL'} {name} container={ids[0][:12]} state={state} "
              f"health={health} restarts={restarts} image={image}"
              + (f" expected={target}" if target else ""))
        ok &= valid
    return ok


def probe(domain, port, loopback, path):
    host = domain if port == 443 else f"{domain}:{port}"
    label = ("loopback" if loopback else "domain") + " " + path
    args = ["curl", "--disable", "--silent", "--noproxy", "*", "--max-time", "10",
            "--connect-timeout", "4", "--write-out", "\\n%{http_code}"]
    if loopback:
        args.extend(["--resolve", f"{domain}:{port}:127.0.0.1"])
    if path == "/":
        args.extend(["--output", os.devnull])
    else:
        args.extend(["--max-filesize", "65536"])
    try:
        response = command(*args, f"https://{host}{path}")
        body, _, code = response.rpartition("\n")
        if code != "200":
            print(f"FAIL {label} HTTP {code}")
            return False
        if path != "/":
            data = json.loads(body)
            if not isinstance(data, dict) or data.get("status") != "ok" or data.get("database") != "connected":
                print(f"FAIL {label} HTTP 200 invalid status/database")
                return False
    except ERRORS as exc:
        print(f"FAIL {label} {type(exc).__name__}")
        return False
    print(f"OK {label} HTTP 200" + (" status=ok database=connected" if path != "/" else ""))
    return True


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project", required=True, help="Compose project label")
    parser.add_argument("--domain", required=True, help="HTTPS hostname without scheme or path")
    parser.add_argument("--port", type=int, default=443)
    parser.add_argument("--require", action="append", choices=OPTIONAL, default=[])
    args = parser.parse_args(argv)
    if not re.fullmatch("[a-z0-9][a-z0-9_-]*", args.project):
        parser.error("Invalid Compose project")
    if not 1 <= args.port <= 65535 or len(args.domain) > 253 or not all(
        re.fullmatch("[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?", label)
        for label in args.domain.split(".")
    ):
        parser.error("Invalid HTTPS hostname or port")
    expected = {"api-server": os.getenv("FNB_EXPECTED_API_ID"),
                "caddy": os.getenv("FNB_EXPECTED_WEB_ID")}
    pinned = any(value is not None for value in expected.values())
    if pinned and not all(IMAGE.fullmatch(value or "") for value in expected.values()):
        print("Supply both FNB_EXPECTED_API_ID and FNB_EXPECTED_WEB_ID as full sha256 IDs")
        return 2
    print(datetime.now(timezone.utc).isoformat(), args.project, args.domain, args.port)
    if not pinned:
        print("UNVERIFIED image IDs: no approved pair supplied")
    try:
        ok = containers(args.project, set(CORE + tuple(args.require)), expected)
    except ERRORS:
        print("FAIL docker ps")
        ok = False
    for loopback in (False, True):
        for path in ("/", "/api/v1/health"):
            ok &= probe(args.domain, args.port, loopback, path)
    if not ok:
        return 1
    return 0 if pinned else 2


if __name__ == "__main__":
    raise SystemExit(main())
