#!/usr/bin/env bash
# Starts a built image with placeholder configuration and checks that it serves.
# Usage: start_image.sh <image> [docker run options...]
set -euo pipefail
image="$1"; shift
id="$(docker run -d --read-only \
  -e PUBLIC_BASE_URL=https://sign.example.test -e WORKER_VERSION=ci \
  -e GITHUB_OAUTH_CLIENT_ID=x -e GITHUB_OAUTH_CLIENT_SECRET=x \
  -e QMS_BOT_APP_ID=1 -e QMS_BOT_APP_PRIVATE_KEY=x \
  -e SIGNATURE_STATE_SECRET=x -e PIN_PEPPER=x \
  -e PIN_STORE_DRIVER=firestore -e FIRESTORE_PROJECT_ID=x \
  -e PORT=8080 -p 127.0.0.1::8080 "$@" "$image")"
trap 'docker logs "$id"; docker rm -f "$id" >/dev/null' EXIT
address="$(docker port "$id" 8080 | head -n1)"
health="$(curl -sf --retry 15 --retry-delay 1 --retry-all-errors "http://${address}/health")"
echo "$health"
[[ "$health" == *'"version":"ci"'* ]]
