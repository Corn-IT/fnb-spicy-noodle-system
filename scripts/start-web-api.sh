#!/usr/bin/env bash
# Use the same Compose project and overlays for discovery and cutover.
set -euo pipefail
compose=(docker compose "$@")
image=$("${compose[@]}" config --no-env-resolution --format json | python3 -c '
import json, sys
config = json.load(sys.stdin)
api = config["services"]["api-server"]
if "user" in api:
    sys.exit("Remove the Compose user override so the API runs as the tested image user.")
print(api.get("image") or config["name"] + "-api-server")
')
id=$(docker image inspect --format '{{.Id}}' "$image")
bash "$(dirname "$0")/check-api-image.sh" "$id"
if [[ $(docker image inspect --format '{{.Id}}' "$image") != "$id" ]]; then
    echo 'API image changed during preflight. Retry with the approved image.' >&2
    exit 1
fi
"${compose[@]}" up -d --no-deps --no-build --pull never --wait api-server caddy
