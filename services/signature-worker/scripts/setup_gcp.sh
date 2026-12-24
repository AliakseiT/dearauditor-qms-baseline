#!/usr/bin/env bash
# One-time (re-runnable) Google Cloud preparation for workflow 4.3.
set -euo pipefail

SERVICE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="${SERVICE_DIR}/.env.local"
PROJECT_ID=""
REGION=""
GH_REPO=""
DRY_RUN=0

SERVICE="signature-worker"
DATABASE="signature-worker"
COLLECTION="signature_credentials"
POOL="github-actions"
PROVIDER="qms-repo"

usage() {
  cat <<USAGE
Usage: $(basename "$0") --project <id> --region <region> --repo <owner/repo> [--env-file <path>] [--dry-run]

Creates in the project: Firestore database '${DATABASE}' with a TTL policy, an
Artifact Registry repository, a runtime and a deploy service account, Secret
Manager secrets, and a Workload Identity provider that trusts only the main
branch of <owner/repo>. Then prints the repository variables workflow 4.3 needs.

It does not deploy the service and does not change GitHub settings.
The Firestore location cannot be changed later: choose the region for data residency.

Secret values are read from the env file (default: services/signature-worker/.env.local):
  GITHUB_OAUTH_CLIENT_SECRET, QMS_BOT_APP_PRIVATE_KEY, SIGNATURE_STATE_SECRET, PIN_PEPPER
Existing secrets are left unchanged. --dry-run prints the changes without making them.
USAGE
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --project) PROJECT_ID="$2"; shift 2 ;;
    --region) REGION="$2"; shift 2 ;;
    --repo) GH_REPO="$2"; shift 2 ;;
    --env-file) ENV_FILE="$2"; shift 2 ;;
    --dry-run) DRY_RUN=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage >&2; exit 1 ;;
  esac
done

if [[ -z "$PROJECT_ID" || -z "$REGION" || -z "$GH_REPO" ]]; then
  usage >&2
  exit 1
fi
for cmd in gcloud gh; do
  command -v "$cmd" >/dev/null || { echo "Required command not found: $cmd" >&2; exit 1; }
done
[[ -f "$ENV_FILE" ]] || { echo "Missing env file: $ENV_FILE" >&2; exit 1; }

set -a
# shellcheck disable=SC1090
source "$ENV_FILE"
set +a

gc() { gcloud --project "$PROJECT_ID" --quiet "$@"; }
exists() { gc "$@" >/dev/null 2>&1; }
run() {
  if [[ "$DRY_RUN" -eq 1 ]]; then
    [[ "$*" == *--data-file=-* ]] && cat >/dev/null
    printf '[dry-run] gcloud'; printf ' %q' "$@"; printf '\n'
  else
    gc "$@" >/dev/null
  fi
}

secret_value() {
  local value="${!1:-}"
  case "$value" in
    ""|*...*|CHANGEME*|REPLACE_WITH_*|"<"*">")
      echo "Missing value for $1 in ${ENV_FILE}" >&2; return 1 ;;
  esac
  printf '%s' "$value"
}

create_secret() {
  local name="$1" key="$2" value
  if exists secrets describe "$name"; then
    echo "Secret ${name}: exists, left unchanged"
  else
    value="$(secret_value "$key")"
    # The value goes through stdin so it never appears in a process list or log.
    printf '%s' "$value" | run secrets create "$name" --replication-policy=user-managed \
      --locations="$REGION" --data-file=-
    echo "Secret ${name}: created"
  fi
  run secrets add-iam-policy-binding "$name" \
    --member="serviceAccount:${RUNTIME_SA}" --role=roles/secretmanager.secretAccessor
}

PROJECT_NUMBER="$(gc projects describe "$PROJECT_ID" --format='value(projectNumber)')"
REPO_ID="$(gh api "repos/${GH_REPO}" --jq .id)"
RUNTIME_SA="signature-worker-run@${PROJECT_ID}.iam.gserviceaccount.com"
DEPLOY_SA="signature-worker-deploy@${PROJECT_ID}.iam.gserviceaccount.com"
POOL_PATH="projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/${POOL}"

echo "== APIs"
run services enable run.googleapis.com firestore.googleapis.com artifactregistry.googleapis.com \
  secretmanager.googleapis.com iamcredentials.googleapis.com sts.googleapis.com

echo "== Firestore"
exists firestore databases describe --database="$DATABASE" ||
  run firestore databases create --database="$DATABASE" --location="$REGION" \
    --type=firestore-native --delete-protection
run firestore fields ttls update expires_at --database="$DATABASE" \
  --collection-group="$COLLECTION" --enable-ttl --async

echo "== Artifact Registry"
exists artifacts repositories describe "$SERVICE" --location="$REGION" ||
  run artifacts repositories create "$SERVICE" --location="$REGION" --repository-format=docker

echo "== Service accounts"
for account in "$RUNTIME_SA" "$DEPLOY_SA"; do
  exists iam service-accounts describe "$account" ||
    run iam service-accounts create "${account%%@*}"
done
# Runtime: only this service's database and secrets.
run projects add-iam-policy-binding "$PROJECT_ID" --member="serviceAccount:${RUNTIME_SA}" \
  --role=roles/datastore.user \
  --condition="title=signature-worker-db,expression=resource.name == \"projects/${PROJECT_ID}/databases/${DATABASE}\""
# Deployer: push images, deploy Cloud Run, and run as the runtime account.
run artifacts repositories add-iam-policy-binding "$SERVICE" --location="$REGION" \
  --member="serviceAccount:${DEPLOY_SA}" --role=roles/artifactregistry.writer
run projects add-iam-policy-binding "$PROJECT_ID" --member="serviceAccount:${DEPLOY_SA}" \
  --role=roles/run.admin --condition=None
run iam service-accounts add-iam-policy-binding "$RUNTIME_SA" \
  --member="serviceAccount:${DEPLOY_SA}" --role=roles/iam.serviceAccountUser

echo "== Secrets"
create_secret signature-oauth-client-secret GITHUB_OAUTH_CLIENT_SECRET
create_secret signature-app-private-key QMS_BOT_APP_PRIVATE_KEY
create_secret signature-state-secret SIGNATURE_STATE_SECRET
create_secret signature-pin-pepper PIN_PEPPER

echo "== Workload Identity"
exists iam workload-identity-pools describe "$POOL" --location=global ||
  run iam workload-identity-pools create "$POOL" --location=global
exists iam workload-identity-pools providers describe "$PROVIDER" --location=global --workload-identity-pool="$POOL" ||
  run iam workload-identity-pools providers create-oidc "$PROVIDER" --location=global \
    --workload-identity-pool="$POOL" --issuer-uri=https://token.actions.githubusercontent.com \
    --attribute-mapping="google.subject=assertion.sub,attribute.repository_id=assertion.repository_id" \
    --attribute-condition="assertion.repository_id == '${REPO_ID}' && assertion.ref == 'refs/heads/main'"
run iam service-accounts add-iam-policy-binding "$DEPLOY_SA" --role=roles/iam.workloadIdentityUser \
  --member="principalSet://iam.googleapis.com/${POOL_PATH}/attribute.repository_id/${REPO_ID}"

DEFAULT_URL="https://${SERVICE}-${PROJECT_NUMBER}.${REGION}.run.app"
cat <<NEXT

Google Cloud is prepared$([[ "$DRY_RUN" -eq 1 ]] && echo " (dry run: nothing was changed)" || true). Remaining steps:

1. Set the repository variables:
   gh variable set GCP_PROJECT_ID --repo ${GH_REPO} --body '${PROJECT_ID}'
   gh variable set GCP_REGION --repo ${GH_REPO} --body '${REGION}'
   gh variable set GCP_WORKLOAD_IDENTITY_PROVIDER --repo ${GH_REPO} --body '${POOL_PATH}/providers/${PROVIDER}'
   gh variable set GCP_DEPLOY_SERVICE_ACCOUNT --repo ${GH_REPO} --body '${DEPLOY_SA}'
   gh variable set SIGNATURE_OAUTH_CLIENT_ID --repo ${GH_REPO} --body '${GITHUB_OAUTH_CLIENT_ID:-<oauth client id>}'
   gh variable set GCP_SIGNATURE_BASE_URL --repo ${GH_REPO} --body '${DEFAULT_URL}'
   Use your custom domain in GCP_SIGNATURE_BASE_URL if you map one.
2. Set the GitHub OAuth App callback URL to <GCP_SIGNATURE_BASE_URL>/auth/callback.
3. Run workflow '4.3 Deploy Signature Service to GCP'.
4. After validation, set SIGNATURE_UI_BASE_URL to the same URL so new signing links use it.
NEXT
