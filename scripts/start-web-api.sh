#!/usr/bin/env bash
# Use the same Compose project and overlays for discovery, cutover and verification.
set -euo pipefail
compose=(docker compose "$@")
refs=$("${compose[@]}" config --no-env-resolution --format json | python3 -c '
import json, sys
config = json.load(sys.stdin)
services = config["services"]
if "user" in services["api-server"]:
    sys.exit("Remove the Compose user override so the API runs as the tested image user.")
for service in ("api-server", "caddy"):
    print(services[service].get("image") or config["name"] + "-" + service)
')
api_ref=${refs%%$'\n'*}
web_ref=${refs#*$'\n'}

image_id() {
    local id
    id=$(docker image inspect --format '{{.Id}}' "$1") || return 1
    [[ $id =~ ^sha256:[0-9a-f]{64}$ ]] || { echo "Invalid image ID for $1" >&2; return 1; }
    printf '%s\n' "$id"
}

# Freeze both targets before the Handbook check. An approved pair can also be
# supplied to catch a stale tag that already pointed at the wrong build.
api_id=$(image_id "$api_ref")
web_id=$(image_id "$web_ref")
printf 'api-server expected=%s\ncaddy expected=%s\n' "$api_id" "$web_id"
if [[ ${FNB_EXPECTED_API_ID+x} || ${FNB_EXPECTED_WEB_ID+x} ]]; then
    if [[ ${FNB_EXPECTED_API_ID:-} != "$api_id" || ${FNB_EXPECTED_WEB_ID:-} != "$web_id" ]]; then
        echo 'Compose images do not match the approved API and Web image IDs.' >&2
        exit 1
    fi
fi
bash "$(dirname "$0")/check-api-image.sh" "$api_id"
if [[ $(image_id "$api_ref") != "$api_id" || $(image_id "$web_ref") != "$web_id" ]]; then
    echo 'API or Web image changed during preflight. Retry with the approved images.' >&2
    exit 1
fi

verify_service() {
    local service=$1 expected=$2 cid row
    if ! cid=$("${compose[@]}" ps --all --quiet "$service") ||
       [[ ! $cid =~ ^[0-9a-f]{12,64}$ ]]; then
        echo "$service: expected exactly one container" >&2
        return 1
    fi
    if ! row=$(docker container inspect --format '{{.State.Status}} {{.Image}}' "$cid"); then
        echo "$service: cannot inspect container $cid" >&2
        return 1
    fi
    printf '%s container=%s expected=%s actual=%s\n' "$service" "$cid" "$expected" "$row"
    [[ $row == "running $expected" ]]
}

"${compose[@]}" up -d --no-deps --no-build --pull never --wait api-server caddy
failed=0
verify_service api-server "$api_id" || failed=1
verify_service caddy "$web_id" || failed=1
if (( failed )); then
    echo 'Post-deployment verification failed. Inspect both services before retrying. No automatic rollback.' >&2
    exit 1
fi
