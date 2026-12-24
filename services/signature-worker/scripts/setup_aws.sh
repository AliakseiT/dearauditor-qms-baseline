#!/usr/bin/env bash
# One-time (re-runnable) AWS preparation for workflow 4.4.
set -euo pipefail

SERVICE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=scripts/setup_common.sh
source "${SERVICE_DIR}/scripts/setup_common.sh"
ENV_FILE="${SERVICE_DIR}/.env.local"
REGION=""
GH_REPO=""
DRY_RUN=0

NAME="signature-worker"
SECRET="signature-worker"
RUNTIME_ROLE="signature-worker-run"
DEPLOY_ROLE="signature-worker-deploy"
RUNTIME="nodejs24.x"

usage() {
  cat <<USAGE
Usage: $(basename "$0") --region <region> --repo <owner/repo> [--env-file <path>] [--dry-run]

Creates in the current AWS account: DynamoDB table '${NAME}' with TTL, one Secrets
Manager secret, a log group, a runtime and a deploy role, an identity provider for
GitHub Actions, and Lambda function '${NAME}' with a public URL. The function holds
a placeholder until workflow 4.4 deploys the service. Then prints the repository
variables that workflow 4.4 needs. It does not change GitHub settings.

Credentials and account come from your AWS CLI session (AWS_PROFILE is honored).
Secret values are read from the env file (default: services/signature-worker/.env.local):
  GITHUB_OAUTH_CLIENT_SECRET, QMS_BOT_APP_PRIVATE_KEY, SIGNATURE_STATE_SECRET, PIN_PEPPER,
  ATTESTATION_SIGNING_KEY
An existing secret is left unchanged. --dry-run prints the changes without making them.
USAGE
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --region) REGION="$2"; shift 2 ;;
    --repo) GH_REPO="$2"; shift 2 ;;
    --env-file) ENV_FILE="$2"; shift 2 ;;
    --dry-run) DRY_RUN=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage >&2; exit 1 ;;
  esac
done

if [[ -z "$REGION" || -z "$GH_REPO" ]]; then
  usage >&2
  exit 1
fi
require_commands aws gh jq zip
load_env_file "$ENV_FILE"

ac() { aws --region "$REGION" --no-cli-pager --output text "$@"; }
exists() { ac "$@" >/dev/null 2>&1; }
run() {
  if [[ "$DRY_RUN" -eq 1 ]]; then
    printf '[dry-run] aws'; printf ' %q' "$@"; printf '\n'
  else
    ac "$@" >/dev/null
  fi
}

WORK_DIR="$(mktemp -d)"
chmod 700 "$WORK_DIR"
trap 'rm -rf "$WORK_DIR"' EXIT

ACCOUNT="$(ac sts get-caller-identity --query Account)"
SUBJECT="$(github_main_subject "$GH_REPO")"
FUNCTION_ARN="arn:aws:lambda:${REGION}:${ACCOUNT}:function:${NAME}"
TABLE_ARN="arn:aws:dynamodb:${REGION}:${ACCOUNT}:table/${NAME}"
LOG_GROUP="/aws/lambda/${NAME}"
OIDC_HOST="token.actions.githubusercontent.com"
OIDC_ARN="arn:aws:iam::${ACCOUNT}:oidc-provider/${OIDC_HOST}"
echo "Account ${ACCOUNT}, region ${REGION}"

echo "== DynamoDB"
if ! exists dynamodb describe-table --table-name "$NAME"; then
  run dynamodb create-table --table-name "$NAME" --billing-mode PAY_PER_REQUEST \
    --attribute-definitions AttributeName=id,AttributeType=S --key-schema AttributeName=id,KeyType=HASH \
    --deletion-protection-enabled
  run dynamodb wait table-exists --table-name "$NAME"
fi
ttl="$(ac dynamodb describe-time-to-live --table-name "$NAME" --query TimeToLiveDescription.TimeToLiveStatus 2>/dev/null || true)"
[[ "$ttl" == ENABL* ]] || run dynamodb update-time-to-live --table-name "$NAME" \
  --time-to-live-specification Enabled=true,AttributeName=expires_at

echo "== Secret"
if exists secretsmanager describe-secret --secret-id "$SECRET"; then
  echo "Secret ${SECRET}: exists, left unchanged"
else
  for key in GITHUB_OAUTH_CLIENT_SECRET QMS_BOT_APP_PRIVATE_KEY SIGNATURE_STATE_SECRET PIN_PEPPER ATTESTATION_SIGNING_KEY; do
    secret_value "$key" >/dev/null
  done
  # A private file keeps the values out of process lists and logs.
  (umask 077; jq -n '{GITHUB_OAUTH_CLIENT_SECRET: env.GITHUB_OAUTH_CLIENT_SECRET,
    QMS_BOT_APP_PRIVATE_KEY: env.QMS_BOT_APP_PRIVATE_KEY,
    SIGNATURE_STATE_SECRET: env.SIGNATURE_STATE_SECRET, PIN_PEPPER: env.PIN_PEPPER,
    ATTESTATION_SIGNING_KEY: env.ATTESTATION_SIGNING_KEY}' > "${WORK_DIR}/secret.json")
  run secretsmanager create-secret --name "$SECRET" --secret-string "file://${WORK_DIR}/secret.json"
  rm -f "${WORK_DIR}/secret.json"
fi
# The ARN ends in random characters, so the policy below needs the real one.
SECRET_ARN="$(ac secretsmanager describe-secret --secret-id "$SECRET" --query ARN 2>/dev/null ||
  echo "arn:aws:secretsmanager:${REGION}:${ACCOUNT}:secret:${SECRET}-??????")"

echo "== Logs"
[[ -n "$(ac logs describe-log-groups --log-group-name-prefix "$LOG_GROUP" --query "logGroups[?logGroupName=='${LOG_GROUP}'].logGroupName")" ]] ||
  run logs create-log-group --log-group-name "$LOG_GROUP"
run logs put-retention-policy --log-group-name "$LOG_GROUP" --retention-in-days 90

echo "== Roles"
exists iam get-open-id-connect-provider --open-id-connect-provider-arn "$OIDC_ARN" ||
  run iam create-open-id-connect-provider --url "https://${OIDC_HOST}" --client-id-list sts.amazonaws.com

# Usage: put_role <name> <trust policy> <permission policy>
put_role() {
  if exists iam get-role --role-name "$1"; then
    run iam update-assume-role-policy --role-name "$1" --policy-document "$2"
  else
    run iam create-role --role-name "$1" --assume-role-policy-document "$2"
    [[ "$DRY_RUN" -eq 1 ]] || ac iam wait role-exists --role-name "$1"
  fi
  run iam put-role-policy --role-name "$1" --policy-name "$NAME" --policy-document "$3"
}

# Runtime: only this table, this secret, and this log group.
put_role "$RUNTIME_ROLE" \
  '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"lambda.amazonaws.com"},"Action":"sts:AssumeRole"}]}' \
  "$(jq -nc --arg table "$TABLE_ARN" --arg secret "$SECRET_ARN" --arg logs "arn:aws:logs:${REGION}:${ACCOUNT}:log-group:${LOG_GROUP}:*" \
    '{Version: "2012-10-17", Statement: [
      {Effect: "Allow", Action: ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:DeleteItem"], Resource: $table},
      {Effect: "Allow", Action: "secretsmanager:GetSecretValue", Resource: $secret},
      {Effect: "Allow", Action: ["logs:CreateLogStream", "logs:PutLogEvents"], Resource: $logs}]}')"
# Deployer: update this function from the main branch. It cannot change the role, the URL, or the secret.
put_role "$DEPLOY_ROLE" \
  "$(jq -nc --arg provider "$OIDC_ARN" --arg host "$OIDC_HOST" --arg subject "$SUBJECT" \
    '{Version: "2012-10-17", Statement: [{Effect: "Allow", Principal: {Federated: $provider},
      Action: "sts:AssumeRoleWithWebIdentity",
      Condition: {StringEquals: {($host + ":aud"): "sts.amazonaws.com", ($host + ":sub"): $subject}}}]}')" \
  "$(jq -nc --arg fn "$FUNCTION_ARN" \
    '{Version: "2012-10-17", Statement: [{Effect: "Allow", Action: ["lambda:GetFunction", "lambda:GetFunctionConfiguration",
      "lambda:UpdateFunctionCode", "lambda:UpdateFunctionConfiguration", "lambda:PublishVersion",
      "lambda:GetAlias", "lambda:UpdateAlias"], Resource: [$fn, ($fn + ":*")]}]}')"

echo "== Lambda"
if ! exists lambda get-function --function-name "$NAME"; then
  echo 'export const handler = async () => ({ statusCode: 503, body: "Not deployed yet." });' > "${WORK_DIR}/index.mjs"
  (cd "$WORK_DIR" && zip -q placeholder.zip index.mjs)
  # A new role can take several seconds to become usable by Lambda.
  for attempt in 1 2 3 4 5 6; do
    if run lambda create-function --function-name "$NAME" --runtime "$RUNTIME" --architectures arm64 \
      --role "arn:aws:iam::${ACCOUNT}:role/${RUNTIME_ROLE}" --handler index.handler \
      --timeout 30 --memory-size 512 --zip-file "fileb://${WORK_DIR}/placeholder.zip"; then break; fi
    [[ "$attempt" -lt 6 ]] || exit 1
    sleep 5
  done
  run lambda wait function-active --function-name "$NAME"
fi
# The public URL points at an alias, so a deployment or rollback is one atomic switch.
exists lambda get-alias --function-name "$NAME" --name live || {
  version='1'
  [[ "$DRY_RUN" -eq 1 ]] || version="$(ac lambda publish-version --function-name "$NAME" --query Version)"
  run lambda create-alias --function-name "$NAME" --name live --function-version "$version"
}
exists lambda get-function-url-config --function-name "$NAME" --qualifier live ||
  run lambda create-function-url-config --function-name "$NAME" --qualifier live --auth-type NONE
policy="$(ac lambda get-policy --function-name "$NAME" --qualifier live --query Policy 2>/dev/null || true)"
[[ "$policy" == *PublicUrl\"* ]] || run lambda add-permission --function-name "$NAME" --qualifier live \
  --statement-id PublicUrl --action lambda:InvokeFunctionUrl --principal '*' --function-url-auth-type NONE
[[ "$policy" == *PublicUrlInvoke\"* ]] || run lambda add-permission --function-name "$NAME" --qualifier live \
  --statement-id PublicUrlInvoke --action lambda:InvokeFunction --principal '*' --invoked-via-function-url

URL="$(ac lambda get-function-url-config --function-name "$NAME" --qualifier live --query FunctionUrl 2>/dev/null || echo '<function url>')"
cat <<NEXT

AWS is prepared$([[ "$DRY_RUN" -eq 1 ]] && echo " (dry run: nothing was changed)" || true). Remaining steps:

1. Set the repository variables:
   gh variable set AWS_REGION --repo ${GH_REPO} --body '${REGION}'
   gh variable set AWS_DEPLOY_ROLE_ARN --repo ${GH_REPO} --body 'arn:aws:iam::${ACCOUNT}:role/${DEPLOY_ROLE}'
   gh variable set SIGNATURE_OAUTH_CLIENT_ID --repo ${GH_REPO} --body '${GITHUB_OAUTH_CLIENT_ID:-<oauth client id>}'
   gh variable set AWS_SIGNATURE_BASE_URL --repo ${GH_REPO} --body '${URL%/}'
   Use your custom domain in AWS_SIGNATURE_BASE_URL if you map one.
2. Set the GitHub OAuth App callback URL to <AWS_SIGNATURE_BASE_URL>/auth/callback.
3. Run workflow '4.4 Deploy Signature Service to AWS'.
4. After validation, set SIGNATURE_UI_BASE_URL to the same URL so new signing links use it.
NEXT
