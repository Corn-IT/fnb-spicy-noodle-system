#!/usr/bin/env bash
set -euo pipefail
if [[ $# != 1 || -z "$1" ]]; then
    echo 'Usage: bash scripts/check-api-image.sh <local-api-image>' >&2
    exit 2
fi
image_id=$(docker image inspect --format '{{.Id}}' "$1")
echo "Checking API image $image_id"
docker run --rm -i --pull never --network none --read-only --entrypoint node "$image_id" \
    --import tsx --input-type=module < "$(dirname "$0")/handbook/check-runtime.mjs"
