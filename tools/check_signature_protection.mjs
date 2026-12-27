#!/usr/bin/env node
// Checks how well a repository on GitHub protects its electronic signatures.
//
// Usage: node tools/check_signature_protection.mjs [owner/repo]
//
// Reads settings with your `gh` login and changes nothing. You need admin rights
// on the repository. Reads the trust file and the signer registry of its default
// branch. Exit code: 0 if nothing is open, 1 if something is.
//
// services/signature-worker/README.md, "Protect the Repository", explains how to
// close each point.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const EVIDENCE_SECRETS = ["QMS_BOT_APP_ID", "QMS_BOT_APP_PRIVATE_KEY"];
const DEPLOY_SECRETS = ["CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID"];
const REQUIRED_CHECKS = ["test", "test_scripts"];

/** Calls the GitHub API. A missing resource is null, any other error stops the point it belongs to. */
function github(path) {
  const { status, stdout, stderr } = spawnSync("gh", ["api", path], { encoding: "utf8" });
  if (status === 0) return stdout ? JSON.parse(stdout) : {};
  if (/HTTP 404/.test(stderr)) return null;
  throw new Error((stderr || "gh is not available").trim().split("\n")[0]);
}

/**
 * Each check returns what is open, as text, or "" if nothing is.
 * `read` and `fetchJson` are parameters so that the tests can replace them.
 */
export function createChecks(repo, read, fetchJson) {
  const once = new Map();
  const get = (path) => {
    if (!once.has(path)) once.set(path, read(path));
    return once.get(path);
  };
  const branch = () => get(`repos/${repo}`).default_branch;
  const file = (path) => {
    const found = get(`repos/${repo}/contents/${path}`);
    return found ? JSON.parse(Buffer.from(found.content, "base64").toString("utf8")) : {};
  };
  const trust = () => {
    const entries = Object.entries(file("matrices/signature_trust.json").repositories || {});
    return entries.find(([name]) => name.toLowerCase() === repo.toLowerCase())?.[1] || {};
  };
  const names = (path) => (get(path)?.secrets || []).map(({ name }) => name);
  const onlyDefaultBranch = (environment) => {
    const settings = get(`repos/${repo}/environments/${environment}`);
    if (!settings) return `The environment "${environment}" does not exist.`;
    if (!settings.deployment_branch_policy?.custom_branch_policies) return `Any branch can use the environment "${environment}".`;
    const allowed = get(`repos/${repo}/environments/${environment}/deployment-branch-policies`).branch_policies.map(({ name }) => name);
    return allowed.length === 1 && allowed[0] === branch() ? "" : `The environment "${environment}" allows ${allowed.join(", ") || "no branch"}, not only ${branch()}.`;
  };

  return {
    "Signing key": async () => {
      const now = Date.now();
      const current = (trust().signing_keys || []).filter((key) => Date.parse(key.valid_from) <= now && !(Date.parse(key.valid_until) <= now));
      if (current.length === 0) return "No current signing key is listed, so everyone who can use the GitHub App can write attestations.";
      const url = get(`repos/${repo}/actions/variables/SIGNATURE_UI_BASE_URL`)?.value;
      if (!url) return "The variable SIGNATURE_UI_BASE_URL is not set, so the key of the service is unknown.";
      const { keys } = await fetchJson(`${url.replace(/\/+$/, "")}/.well-known/signature-keys.json`);
      return keys.some(({ kid }) => current.some((key) => key.kid === kid)) ? "" : "The service signs with another key than the listed one.";
    },
    "Signer accounts": async () => {
      const problems = Object.entries(file("matrices/signer_registry.json")).flatMap(([login, { github_id: id }]) => {
        if (!id) return [`@${login} has no github_id`];
        const account = get(`users/${login}`);
        return account?.id === Number(id) ? [] : [`@${login} is another account now`];
      });
      return problems.join(", ");
    },
    "Evidence app": async () => {
      const missing = EVIDENCE_SECRETS.filter((name) => !names(`repos/${repo}/environments/qms-evidence/secrets`).includes(name));
      const problem = onlyDefaultBranch("qms-evidence") || (missing.length > 0 ? `Not in the environment "qms-evidence": ${missing.join(", ")}.` : "");
      if (problem || !names(`repos/${repo}/actions/secrets?per_page=100`).includes("QMS_BOT_APP_PRIVATE_KEY")) return problem;
      // Every branch can still use the app in the repository secrets, so it must be another one.
      const evidenceApp = get(`repos/${repo}/actions/variables/QMS_SIGNATURE_APP_ID`)?.value;
      if (!evidenceApp) return "Every branch can read QMS_BOT_APP_PRIVATE_KEY, and QMS_SIGNATURE_APP_ID does not name a second app.";
      const { former_apps: formerApps = [] } = trust();
      if (formerApps.some((app) => String(app.app_id) === String(evidenceApp))) return "QMS_SIGNATURE_APP_ID names a former app.";
      if (formerApps.length === 0) return "Every branch can read QMS_BOT_APP_PRIVATE_KEY, and former_apps does not say when its app stops counting.";
      const current = formerApps.filter((app) => !(Date.parse(app.valid_until) <= Date.now())).map((app) => app.app_id);
      return current.length > 0 ? `Comments of the former app ${current.join(", ")} still count.` : "";
    },
    "Deploy secrets": async () => {
      const exposed = DEPLOY_SECRETS.filter((name) => names(`repos/${repo}/actions/secrets?per_page=100`).includes(name));
      if (exposed.length > 0) return `Every branch can read ${exposed.join(", ")}.`;
      const isUsed = names(`repos/${repo}/environments/signature-service/secrets`).length > 0;
      return isUsed ? onlyDefaultBranch("signature-service") : "";
    },
    "Branch protection": async () => {
      const rules = get(`repos/${repo}/branches/${branch()}/protection`);
      if (!rules) return `${branch()} has no branch protection rule. Rulesets are not read.`;
      const contexts = rules.required_status_checks?.contexts || [];
      const missing = REQUIRED_CHECKS.filter((name) => !contexts.includes(name));
      return [
        !rules.required_pull_request_reviews && "Changes do not need a pull request.",
        !rules.enforce_admins?.enabled && "Administrators can bypass the rules.",
        rules.allow_force_pushes?.enabled && "Force pushes are allowed.",
        missing.length > 0 && `Not required: ${missing.join(", ")}.`,
      ].filter(Boolean).join(" ");
    },
    "Pinned actions": async () =>
      get(`repos/${repo}/actions/permissions`).sha_pinning_required ? "" : "GitHub does not require actions to be pinned to a commit.",
    "Immutable releases": async () =>
      get(`repos/${repo}/immutable-releases`)?.enabled ? "" : "Published releases can be changed.",
    "Security log": async () => {
      const [, logRepo, number] = trust().security_log?.match(/^([\w.-]+\/[\w.-]+)#(\d+)$/) || [];
      if (!logRepo) return "No issue is named for security events.";
      if (!get(`repos/${logRepo}`)?.private) return `${logRepo} is not a private repository.`;
      return get(`repos/${logRepo}/issues/${number}`)?.state === "open" ? "" : `Issue ${logRepo}#${number} is not open.`;
    },
  };
}

async function main() {
  const repo = process.argv[2] || github("repos/{owner}/{repo}").full_name;
  const fetchJson = async (url) => (await fetch(url, { signal: AbortSignal.timeout(10_000) })).json();
  console.log(repo);
  let isOpen = false;
  for (const [name, check] of Object.entries(createChecks(repo, github, fetchJson))) {
    let result;
    try {
      result = await check();
    } catch (error) {
      result = `Cannot check: ${error.message}`;
    }
    isOpen ||= result !== "";
    console.log(`${result ? "OPEN" : "OK  "}  ${name}${result && `: ${result}`}`);
  }
  return isOpen ? 1 : 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = await main();
