#!/usr/bin/env bash
# Starts the package that workflow 4.4 deploys in AWS's Lambda runtime image and checks that it serves.
set -euo pipefail
cd "$(dirname "$0")/.."
id="$(docker run -d -p 127.0.0.1::8080 \
  -v "$PWD/package.json:/var/task/package.json:ro" -v "$PWD/src:/var/task/src:ro" \
  -e PUBLIC_BASE_URL=https://sign.example.test -e WORKER_VERSION=ci \
  -e GITHUB_OAUTH_CLIENT_ID=x -e GITHUB_OAUTH_CLIENT_SECRET=x \
  -e QMS_BOT_APP_ID=1 -e QMS_BOT_APP_PRIVATE_KEY=x \
  -e SIGNATURE_STATE_SECRET=x -e PIN_PEPPER=x \
  -e PIN_STORE_DRIVER=dynamodb -e DYNAMODB_TABLE=x \
  public.ecr.aws/lambda/nodejs:24 src/node/lambda.handler)"
trap 'docker logs "$id"; docker rm -f "$id" >/dev/null' EXIT
address="$(docker port "$id" 8080 | head -n1)"
event='{"rawPath":"/health","rawQueryString":"","headers":{},"isBase64Encoded":false,"requestContext":{"http":{"method":"GET"}}}'
result="$(curl -sf --retry 15 --retry-delay 1 --retry-all-errors -d "$event" "http://${address}/2015-03-31/functions/function/invocations")"
echo "$result"
[[ "$(jq -r .body <<< "$result" | jq -r .version)" == ci ]]
