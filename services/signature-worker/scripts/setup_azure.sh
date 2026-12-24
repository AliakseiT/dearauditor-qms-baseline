#!/usr/bin/env bash
# One-time (re-runnable) Azure preparation for workflow 4.5.
set -euo pipefail

SERVICE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck source=scripts/setup_common.sh
source "${SERVICE_DIR}/scripts/setup_common.sh"
ENV_FILE="${SERVICE_DIR}/.env.local"
SUBSCRIPTION=""
GROUP="signature-worker"
REGION=""
GH_REPO=""
DRY_RUN=0

NAME="signature-worker"
DATABASE="signature-worker"
CONTAINER="signature_credentials"

usage() {
  cat <<USAGE
Usage: $(basename "$0") --subscription <id> --region <region> --repo <owner/repo>
         [--resource-group <name>] [--env-file <path>] [--dry-run]

Creates in resource group '${GROUP}' (use one that holds nothing else): a serverless
Cosmos DB account, a Key Vault, a container registry, a runtime and a deploy identity,
and Container App '${NAME}' with a public URL. The app shows a placeholder until
workflow 4.5 deploys the service. Then prints the repository variables that workflow
4.5 needs. It does not change GitHub settings.

You need the Owner role on the subscription or resource group, because the script
grants access to the two identities.

Secret values are read from the env file (default: services/signature-worker/.env.local):
  GITHUB_OAUTH_CLIENT_SECRET, QMS_BOT_APP_PRIVATE_KEY, SIGNATURE_STATE_SECRET, PIN_PEPPER,
  ATTESTATION_SIGNING_KEY
Existing secrets are left unchanged. --dry-run prints the changes without making them.
USAGE
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --subscription) SUBSCRIPTION="$2"; shift 2 ;;
    --resource-group) GROUP="$2"; shift 2 ;;
    --region) REGION="$2"; shift 2 ;;
    --repo) GH_REPO="$2"; shift 2 ;;
    --env-file) ENV_FILE="$2"; shift 2 ;;
    --dry-run) DRY_RUN=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage >&2; exit 1 ;;
  esac
done

if [[ -z "$SUBSCRIPTION" || -z "$REGION" || -z "$GH_REPO" ]]; then
  usage >&2
  exit 1
fi
require_commands az gh jq openssl
load_env_file "$ENV_FILE"

ac() { az "$@" --subscription "$SUBSCRIPTION" --only-show-errors --output tsv; }
exists() { ac "$@" >/dev/null 2>&1; }
run() {
  if [[ "$DRY_RUN" -eq 1 ]]; then
    printf '[dry-run] az'; printf ' %q' "$@"; printf '\n'
  else
    ac "$@" >/dev/null
  fi
}
# Access grants take a while to apply, so the first use may need several attempts.
retry() {
  local attempt
  for attempt in $(seq 1 12); do
    if "$@"; then return 0; fi
    [[ "$attempt" -lt 12 ]] && sleep 10
  done
  return 1
}

WORK_DIR="$(mktemp -d)"
chmod 700 "$WORK_DIR"
trap 'rm -rf "$WORK_DIR"' EXIT

SUBJECT="$(github_main_subject "$GH_REPO")"
TENANT="$(ac account show --query tenantId)"
GROUP_ID="/subscriptions/${SUBSCRIPTION}/resourceGroups/${GROUP}"
# These names are global in Azure. A hash keeps them unique and the same on every run.
SUFFIX="$(printf '%s' "$GROUP_ID" | openssl dgst -sha256 -r | cut -c1-10)"
COSMOS="signature-${SUFFIX}"
VAULT="signature-${SUFFIX}"
REGISTRY="signature${SUFFIX}"
COSMOS_ID="${GROUP_ID}/providers/Microsoft.DocumentDB/databaseAccounts/${COSMOS}"
VAULT_ID="${GROUP_ID}/providers/Microsoft.KeyVault/vaults/${VAULT}"
REGISTRY_ID="${GROUP_ID}/providers/Microsoft.ContainerRegistry/registries/${REGISTRY}"
RUNTIME_ID="${GROUP_ID}/providers/Microsoft.ManagedIdentity/userAssignedIdentities/signature-worker-run"

# Runs a lookup. In a dry run the resource may not exist yet, so a placeholder stands in.
lookup() { # <placeholder> <command...>
  local value
  if value="$("${@:2}" 2>"${WORK_DIR}/error")" && [[ -n "$value" ]]; then
    printf '%s' "$value"
  elif [[ "$DRY_RUN" -eq 1 ]]; then
    printf '<%s>' "$1"
  else
    echo "Could not look up: $1" >&2; cat "${WORK_DIR}/error" >&2; return 1
  fi
}
identity() { lookup "$1 $2" ac identity show --name "$1" --resource-group "$GROUP" --query "$2"; }
grant() { # <principal id> <principal type> <role> <scope>
  run role assignment create --assignee-object-id "$1" --assignee-principal-type "$2" --role "$3" --scope "$4"
}

echo "== Providers"
for namespace in Microsoft.App Microsoft.ContainerRegistry Microsoft.DocumentDB Microsoft.KeyVault \
  Microsoft.ManagedIdentity Microsoft.OperationalInsights; do
  run provider register --namespace "$namespace" --wait
done
exists group show --name "$GROUP" || run group create --name "$GROUP" --location "$REGION"

echo "== Identities"
for name in signature-worker-run signature-worker-deploy; do
  exists identity show --name "$name" --resource-group "$GROUP" ||
    run identity create --name "$name" --resource-group "$GROUP" --location "$REGION"
done
RUNTIME_PRINCIPAL="$(identity signature-worker-run principalId)"
DEPLOY_PRINCIPAL="$(identity signature-worker-deploy principalId)"
# Create or replace, so a changed repository takes effect.
run identity federated-credential create --name github-main --identity-name signature-worker-deploy \
  --resource-group "$GROUP" --issuer https://token.actions.githubusercontent.com \
  --subject "$SUBJECT" --audiences api://AzureADTokenExchange

echo "== Cosmos DB"
if ! exists cosmosdb show --name "$COSMOS" --resource-group "$GROUP"; then
  run cosmosdb create --name "$COSMOS" --resource-group "$GROUP" --capabilities EnableServerless \
    --locations "regionName=${REGION}" --default-consistency-level Strong
fi
# Only identities may read data; account keys stop working.
run resource update --ids "$COSMOS_ID" --set properties.disableLocalAuth=true
exists cosmosdb sql database show --account-name "$COSMOS" --resource-group "$GROUP" --name "$DATABASE" ||
  run cosmosdb sql database create --account-name "$COSMOS" --resource-group "$GROUP" --name "$DATABASE"
# A default of -1 turns expiry on and leaves the time to each document.
exists cosmosdb sql container show --account-name "$COSMOS" --resource-group "$GROUP" --database-name "$DATABASE" --name "$CONTAINER" ||
  run cosmosdb sql container create --account-name "$COSMOS" --resource-group "$GROUP" \
    --database-name "$DATABASE" --name "$CONTAINER" --partition-key-path /id --ttl=-1
# 00000000-0000-0000-0000-000000000002 is the built-in Cosmos DB data contributor role.
COSMOS_SCOPE="${COSMOS_ID}/dbs/${DATABASE}/colls/${CONTAINER}"
granted="$(ac cosmosdb sql role assignment list --account-name "$COSMOS" --resource-group "$GROUP" \
  --query "[?principalId=='${RUNTIME_PRINCIPAL}'].id" 2>/dev/null || true)"
[[ -n "$granted" ]] || run cosmosdb sql role assignment create --account-name "$COSMOS" --resource-group "$GROUP" \
  --role-definition-id 00000000-0000-0000-0000-000000000002 --principal-id "$RUNTIME_PRINCIPAL" --scope "$COSMOS_SCOPE"

echo "== Key Vault"
exists keyvault show --name "$VAULT" --resource-group "$GROUP" ||
  run keyvault create --name "$VAULT" --resource-group "$GROUP" --location "$REGION" \
    --enable-rbac-authorization true --enable-purge-protection true
# This command knows no subscription, so it does not go through ac.
ME="$(lookup "your object id" az ad signed-in-user show --query id --only-show-errors --output tsv)"
grant "$ME" User "Key Vault Secrets Officer" "$VAULT_ID"
grant "$RUNTIME_PRINCIPAL" ServicePrincipal "Key Vault Secrets User" "$VAULT_ID"

list_secrets() { ac keyvault secret list --vault-name "$VAULT" --query '[].name' > "${WORK_DIR}/existing"; }
if [[ "$DRY_RUN" -eq 1 ]]; then
  list_secrets 2>/dev/null || true
else
  retry list_secrets
fi
create_secret() { # <secret name> <variable>
  if grep -qx "$1" "${WORK_DIR}/existing"; then
    echo "Secret $1: exists, left unchanged"
    return
  fi
  # A private file keeps the value out of process lists and logs.
  (umask 077; secret_value "$2" > "${WORK_DIR}/secret")
  run keyvault secret set --vault-name "$VAULT" --name "$1" --file "${WORK_DIR}/secret" --encoding utf-8
  rm -f "${WORK_DIR}/secret"
  echo "Secret $1: created"
}
create_secret oauth-client-secret GITHUB_OAUTH_CLIENT_SECRET
create_secret app-private-key QMS_BOT_APP_PRIVATE_KEY
create_secret state-secret SIGNATURE_STATE_SECRET
create_secret pin-pepper PIN_PEPPER
create_secret attestation-key ATTESTATION_SIGNING_KEY

echo "== Container registry"
exists acr show --name "$REGISTRY" --resource-group "$GROUP" ||
  run acr create --name "$REGISTRY" --resource-group "$GROUP" --location "$REGION" --sku Basic --admin-enabled false
grant "$RUNTIME_PRINCIPAL" ServicePrincipal AcrPull "$REGISTRY_ID"
grant "$DEPLOY_PRINCIPAL" ServicePrincipal AcrPush "$REGISTRY_ID"

echo "== Container App"
exists containerapp env show --name "$NAME" --resource-group "$GROUP" ||
  run containerapp env create --name "$NAME" --resource-group "$GROUP" --location "$REGION" \
    --logs-destination log-analytics
secrets=()
for secret in oauth-client-secret app-private-key state-secret pin-pepper; do
  secrets+=("${secret}=keyvaultref:https://${VAULT}.vault.azure.net/secrets/${secret},identityref:${RUNTIME_ID}")
done
# The placeholder image listens on port 80. Workflow 4.5 switches to the service's 8080.
create_app() {
  run containerapp create --name "$NAME" --resource-group "$GROUP" --environment "$NAME" \
    --image mcr.microsoft.com/k8se/quickstart:latest --user-assigned "$RUNTIME_ID" \
    --registry-server "${REGISTRY}.azurecr.io" --registry-identity "$RUNTIME_ID" \
    --ingress external --target-port 80 --min-replicas 0 --max-replicas 3 --cpu 0.5 --memory 1Gi \
    --secrets "${secrets[@]}"
}
exists containerapp show --name "$NAME" --resource-group "$GROUP" || retry create_app
# Deployer: change this Container App and run it as the runtime identity.
grant "$DEPLOY_PRINCIPAL" ServicePrincipal Contributor "${GROUP_ID}/providers/Microsoft.App/containerApps/${NAME}"
grant "$DEPLOY_PRINCIPAL" ServicePrincipal "Container Apps Contributor" "${GROUP_ID}/providers/Microsoft.App/managedEnvironments/${NAME}"
grant "$DEPLOY_PRINCIPAL" ServicePrincipal "Managed Identity Operator" "$RUNTIME_ID"

HOST="$(lookup "app host" ac containerapp show --name "$NAME" --resource-group "$GROUP" --query properties.configuration.ingress.fqdn)"
DEPLOY_CLIENT="$(identity signature-worker-deploy clientId)"
RUNTIME_CLIENT="$(identity signature-worker-run clientId)"
cat <<NEXT

Azure is prepared$([[ "$DRY_RUN" -eq 1 ]] && echo " (dry run: nothing was changed)" || true). Remaining steps:

1. Set the repository variables:
   gh variable set AZURE_TENANT_ID --repo ${GH_REPO} --body '${TENANT}'
   gh variable set AZURE_SUBSCRIPTION_ID --repo ${GH_REPO} --body '${SUBSCRIPTION}'
   gh variable set AZURE_RESOURCE_GROUP --repo ${GH_REPO} --body '${GROUP}'
   gh variable set AZURE_DEPLOY_CLIENT_ID --repo ${GH_REPO} --body '${DEPLOY_CLIENT}'
   gh variable set AZURE_RUNTIME_CLIENT_ID --repo ${GH_REPO} --body '${RUNTIME_CLIENT}'
   gh variable set AZURE_REGISTRY --repo ${GH_REPO} --body '${REGISTRY}'
   gh variable set AZURE_COSMOS_ENDPOINT --repo ${GH_REPO} --body 'https://${COSMOS}.documents.azure.com'
   gh variable set SIGNATURE_OAUTH_CLIENT_ID --repo ${GH_REPO} --body '${GITHUB_OAUTH_CLIENT_ID:-<oauth client id>}'
   gh variable set AZURE_SIGNATURE_BASE_URL --repo ${GH_REPO} --body 'https://${HOST}'
   Use your custom domain in AZURE_SIGNATURE_BASE_URL if you map one.
2. Set the GitHub OAuth App callback URL to <AZURE_SIGNATURE_BASE_URL>/auth/callback.
3. Run workflow '4.5 Deploy Signature Service to Azure'.
4. After validation, set SIGNATURE_UI_BASE_URL to the same URL so new signing links use it.
NEXT
