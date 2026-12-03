#!/bin/sh
set -eu

echo "[api-server] Starting NestJS application..."
exec node --import tsx dist/main.js
