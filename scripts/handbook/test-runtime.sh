#!/usr/bin/env bash
# Exercise the real runtime reader against disposable, deliberately broken images.
set -euo pipefail
unset FNB_EXPECTED_API_ID FNB_EXPECTED_WEB_ID
image=${1:?Pass a local API image tag}
check="$(dirname "$0")/../check-api-image.sh"
bash "$check" "$image"
tmp=$(mktemp -d)
tag="fnb-handbook-negative:${tmp##*/}"
web_tag="$tag-web"
platform=$(docker image inspect --format '{{.Os}}/{{.Architecture}}' "$image")
project="handbook-test-$$"
cleanup() {
    docker compose -p "$project" -f "$tmp/compose.yml" down >/dev/null 2>&1 || true
    docker image rm "$tag" >/dev/null 2>&1 || true
    docker image rm "$web_tag" >/dev/null 2>&1 || true
    rm -rf -- "$tmp"
}
trap cleanup EXIT

cat > "$tmp/compose.yml" <<YAML
services:
  api-server:
    image: "$tag"
    network_mode: none
    healthcheck: { disable: true }
    entrypoint: ["sleep", "60"]
  caddy:
    image: "$web_tag"
    network_mode: none
    healthcheck: { disable: true }
    entrypoint: ["sleep", "60"]
YAML

# A distinct image ID makes swapped service mappings observable.
docker build -q --platform "$platform" --network none -t "$web_tag" - <<DOCKERFILE
FROM $image
LABEL fnb.test.service="caddy"
DOCKERFILE

for file in pos.json office.json images/guide-b-mdm-create-dark.webp; do
    docker build -q --platform "$platform" --network none -t "$tag" - <<DOCKERFILE
FROM $image
USER root
RUN chown root:root dist/modules/handbook/content/$file && chmod 0600 dist/modules/handbook/content/$file
USER node
DOCKERFILE
    if output=$(bash "$(dirname "$0")/../start-web-api.sh" -p "$project" -f "$tmp/compose.yml" 2>&1); then
        echo "Unexpected success for $file" >&2
        exit 1
    fi
    [[ "$output" == *EACCES* && "$output" == *"$file"* ]] || { echo "$output" >&2; exit 1; }
    [[ -z $(docker ps -aq --filter "label=com.docker.compose.project=$project") ]]
    echo "Blocked unreadable $file"
    docker image rm "$tag" >/dev/null
done

# A valid image must allow both isolated services to start.
docker tag "$image" "$tag"
FNB_EXPECTED_API_ID=$(docker image inspect --format '{{.Id}}' "$image")
FNB_EXPECTED_WEB_ID=$(docker image inspect --format '{{.Id}}' "$web_tag")
export FNB_EXPECTED_API_ID FNB_EXPECTED_WEB_ID
[[ $FNB_EXPECTED_API_ID != "$FNB_EXPECTED_WEB_ID" ]]
bash "$(dirname "$0")/../start-web-api.sh" -p "$project" -f "$tmp/compose.yml"
[[ $(docker ps -q --filter "label=com.docker.compose.project=$project" | wc -l) -eq 2 ]]
