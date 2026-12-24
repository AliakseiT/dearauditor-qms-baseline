# shellcheck shell=bash
# Shared by the setup_*.sh scripts: secret values and the GitHub identity.

# Prints a secret from the environment, refusing the sample placeholders.
secret_value() {
  local value="${!1:-}"
  case "$value" in
    ""|*...*|CHANGEME*|REPLACE_WITH_*|"<"*">")
      echo "Missing value for $1 in ${ENV_FILE}" >&2; return 1 ;;
  esac
  printf '%s' "$value"
}

# Prints the OIDC subject of workflow runs on the main branch of owner/repo.
# Repositories created since July 2026 have numeric IDs in it, so GitHub is asked.
github_main_subject() {
  local settings
  settings="$(gh api "repos/$1/actions/oidc/customization/sub")"
  if [[ "$(jq -r .use_default <<< "$settings")" != "true" ]]; then
    echo "$1 uses a customized OIDC subject. Reset it to the default, or adapt this script." >&2
    return 1
  fi
  printf '%s:ref:refs/heads/main' "$(jq -r --arg fallback "repo:$1" '.sub_claim_prefix // $fallback' <<< "$settings")"
}

load_env_file() {
  [[ -f "$1" ]] || { echo "Missing env file: $1" >&2; return 1; }
  set -a
  # shellcheck disable=SC1090
  source "$1"
  set +a
}

require_commands() {
  local cmd
  for cmd in "$@"; do
    command -v "$cmd" >/dev/null || { echo "Required command not found: $cmd" >&2; return 1; }
  done
}
