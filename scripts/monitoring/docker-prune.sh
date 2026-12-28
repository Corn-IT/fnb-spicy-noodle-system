#!/usr/bin/env bash
# Weekly Docker cache, dangling image, and stale (>7d) unused image cleanup.

set -euo pipefail

docker image prune -f >/dev/null 2>&1 || true
docker image prune -a --filter "until=168h" -f >/dev/null 2>&1 || true
docker builder prune -a --reserved-space=1GB -f
