#!/usr/bin/env bash
set -euo pipefail
umask 077

if [[ $# != 2 ]]; then
    printf '%s\n' 'Usage: bash scripts/build-api-release.sh <git-revision> <new-output-directory>' >&2
    exit 1
fi

repo=$(git rev-parse --show-toplevel)
revision=$(git -C "$repo" rev-parse --verify --end-of-options "$1^{commit}")
output=$2
platform=${FNB_RELEASE_PLATFORM:-linux/amd64}
case "$platform" in
    linux/amd64|linux/arm64) ;;
    *) printf '%s\n' 'Choose linux/amd64 or linux/arm64.' >&2; exit 1 ;;
esac
syft_bin=${FNB_SYFT_BIN:-syft}
command -v "$syft_bin" >/dev/null
command -v python3 >/dev/null
mkdir -- "$output"
output=$(cd "$output" && pwd -P)
context=$(mktemp -d)
trap 'rm -rf -- "$context"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# Keep the temporary directory private and preserve ordinary file access inside the image.
git -C "$repo" archive "$revision" | (umask 022; tar -x -C "$context")
created=$(date -u +%Y-%m-%dT%H:%M:%SZ)
build_id="$(date -u +%Y%m%dT%H%M%SZ)-$RANDOM"
image="fnb-pos-api:${revision:0:12}-$build_id"
if docker image inspect "$image" >/dev/null 2>&1; then
    printf '%s\n' 'The proposed release image tag already exists.' >&2
    exit 1
fi

docker buildx build --pull --load --platform "$platform" --target runner \
    --label "org.opencontainers.image.revision=$revision" \
    --label "org.opencontainers.image.created=$created" \
    --label "vn.fnb.pos.build-id=$build_id" \
    --metadata-file "$output/api-build-metadata.json" \
    -f "$context/apps/api-server/Dockerfile" -t "$image" "$context"

image_id=$(docker image inspect --format '{{.Id}}' "$image")
image_revision=$(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$image")
image_build=$(docker image inspect --format '{{index .Config.Labels "vn.fnb.pos.build-id"}}' "$image")
[[ "$image_revision" == "$revision" && "$image_build" == "$build_id" ]]
bash "$repo/scripts/check-api-image.sh" "$image_id"
docker save "$image" -o "$output/api-image.tar"
"$syft_bin" scan "docker-archive:$output/api-image.tar" -o "cyclonedx-json=$output/api.sbom.cdx.json"

python3 - "$output" "$context" "$revision" "$created" "$platform" "$build_id" "$image" "$image_id" <<'PY'
import hashlib
import json
import sys
from pathlib import Path

output, context = map(Path, sys.argv[1:3])
revision, created, platform, build_id, image, image_id = sys.argv[3:]

def sha256(path):
    digest = hashlib.sha256()
    with path.open('rb') as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(chunk)
    return digest.hexdigest()

metadata = json.loads((output / 'api-build-metadata.json').read_text())
sbom = json.loads((output / 'api.sbom.cdx.json').read_text())
if not metadata.get('containerimage.digest') or sbom.get('bomFormat') != 'CycloneDX':
    raise SystemExit('Build metadata or CycloneDX SBOM is incomplete.')

artifacts = ('api-image.tar', 'api.sbom.cdx.json', 'api-build-metadata.json', 'compose.api-release.yml')
(output / 'compose.api-release.yml').write_text(f'services:\n  api-server:\n    image: "{image}"\n')
checksums = {name: sha256(output / name) for name in artifacts}
record = {
    'sourceRevision': revision,
    'lockfileSha256': sha256(context / 'pnpm-lock.yaml'),
    'createdAt': created,
    'buildId': build_id,
    'platform': platform,
    'image': image,
    'localImageId': image_id,
    'buildkitDigest': metadata['containerimage.digest'],
    'sha256': checksums,
}
(output / 'api-release.json').write_text(json.dumps(record, indent=2) + '\n')
checksums['api-release.json'] = sha256(output / 'api-release.json')
(output / 'SHA256SUMS').write_text(''.join(f'{value}  {name}\n' for name, value in checksums.items()))
PY

printf 'API release bundle: %s\n' "$output"
