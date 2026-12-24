# signature-worker

Service that hosts the QMS signature ceremony UI and callback backend. The same code runs on:

- **Cloudflare Workers** with KV (this file and [`SETUP.md`](./SETUP.md))
- **Google Cloud Run** with Firestore ([`SETUP_GCP.md`](./SETUP_GCP.md))
- **AWS Lambda** with DynamoDB ([`SETUP_AWS.md`](./SETUP_AWS.md))
- **Azure Container Apps** with Cosmos DB ([`SETUP_AZURE.md`](./SETUP_AZURE.md))
- **Any Docker host** with files on a volume ([`SETUP_DOCKER.md`](./SETUP_DOCKER.md))

On Cloudflare, Google Cloud, and AWS the provider patches the runtime. On Azure and Docker you rebuild the image to patch it.

## What It Does

- Serves signer-facing ceremony page at `GET /sign`.
- Accepts stable signer links from QMS workflows and rebuilds signing context from the latest request comment.
- Uses GitHub OAuth App login for identity verification (`read:user` scope).
- Enforces a second-factor 6-digit signature PIN stored as salted PBKDF2-SHA256 hash in the platform store (Cloudflare KV, Firestore, DynamoDB, Cosmos DB, or files).
- Optionally lets signers confirm with a passkey instead of typing the PIN (see [Passkeys](#passkeys)).
- Expires a PIN 60 days after it is set. The service enforces this on every read; the store TTL only cleans up.
- Returns `pin_expiring_soon` when less than 7 days remain.
- Validates signer eligibility against the latest PR signature request comment.
- Works out the record hash from GitHub's own data, and signs only if it is the hash in the request.
- Posts the attestation as a comment on the record (`<!-- SIGNATURE_ATTESTATION_V1 -->`), signed with the service's own key (see [Signing Key](#signing-key)).

## Endpoints

- `GET /healthz` (also `GET /health`, because Cloud Run reserves paths ending in `z`)
- `GET /.well-known/signature-keys.json` (the public signing key)
- `GET /sign`
- `POST /auth/start`
- `GET /auth/callback`
- `POST /pin/complete`
- `POST /api/pin/status`
- `POST /passkey/complete`, `POST /passkey/enrol`, `POST /passkey/remove` (only when passkeys are enabled)
- `GET /setup?repo=<owner/repo>`, `POST /setup/start`, `/setup/code`, `/setup/order`, `/setup/issue` (only in [strict mode](#strict-mode))

## Runtime Configuration

### Vars

- `PUBLIC_BASE_URL` (example: `https://sign.qms.dearauditor.ch`)
- `WORKER_VERSION` (automatically injected as `YYYY-MM-DD-<short git hash>` during `npm run dev` and `npm run deploy`)
- `DEFAULT_OAUTH_PROVIDER` (`github`)
- `ALLOWED_OAUTH_PROVIDERS` (`github`)
- `REPO_ALIASES_JSON` (optional JSON object for old-slug to current-slug mapping; example: `{"AliakseiT/qms-lite":"AliakseiT/dearauditor-qms-baseline"}`)
- `QMS_AUTOMATION_BOT_LOGINS` (optional comma-, space-, or newline-separated names of further GitHub Apps whose signature request comments the service accepts)
- `PASSKEY_ENABLED` (optional; `true` offers passkeys, default `false`)
- `GITHUB_API_BASE_URL` (optional; default `https://api.github.com`)

### Worker Secrets

- `GITHUB_OAUTH_CLIENT_ID`
- `GITHUB_OAUTH_CLIENT_SECRET`
- `QMS_BOT_APP_ID`
- `QMS_BOT_APP_PRIVATE_KEY`
- `QMS_BOT_APP_INSTALLATION_ID` (optional; the worker can resolve the installation automatically when omitted)
- `SIGNATURE_STATE_SECRET`
- `PIN_PEPPER` (server-side pepper for PIN KDF)
- `ATTESTATION_SIGNING_KEY` (optional; see [Signing Key](#signing-key))

### KV Binding

`wrangler.toml` must include:

- `[[kv_namespaces]]`
- `binding = "PIN_KV"`
- valid `id` and `preview_id`
- a valid `PUBLIC_BASE_URL` under `[vars]`

The committed `wrangler.toml` uses neutral placeholder values. Replace them before deploy, or let [`scripts/bootstrap_env.sh`](./scripts/bootstrap_env.sh) write the values from `.env.local`.

`REPO_ALIASES_JSON` is optional but useful after a repository rename. The worker includes a built-in compatibility alias from `AliakseiT/qms-lite` to `AliakseiT/dearauditor-qms-baseline`, and the JSON map lets you add future rename aliases without code changes.

The service reads only comments that its own GitHub App (`QMS_BOT_APP_ID`) posted. `QMS_AUTOMATION_BOT_LOGINS` is only needed when the QMS workflows run under a different GitHub App than the service. List the name of that app, with or without `[bot]`.

The Worker script name defaults to `signature-worker`, but adopters can override it with `SIGNATURE_WORKER_NAME` in `.env.local`, the bootstrap script's `--worker-name` flag, or the repository variable `SIGNATURE_WORKER_NAME`. This matters if you are temporarily exposing the service on `workers.dev`, because the public URL format is `<worker-name>.<account-subdomain>.workers.dev`.

## Signing Key

Without a signing key, an attestation is genuine if the QMS GitHub App posted it and nobody edited it. Everyone who can use the app's private key, such as a workflow, could post one. With a signing key, only this service can.

`ATTESTATION_SIGNING_KEY` is a P-256 private key. The service signs each attestation with it, as a JWS (ES256) in the same comment. The workflows check the signature against the public key in `matrices/signature_trust.json`.

**Turn it on:**

1. Create the key on one line. Keep it only in the secret store of the hosting platform, never in GitHub:

   ```bash
   openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 | awk '{printf "%s\\n", $0}'
   ```

   In `.env.local`, put double quotes around the value.
2. Set `ATTESTATION_SIGNING_KEY` on the platform and deploy. The service now signs. The workflows do not require it yet.
3. Open `https://<your address>/.well-known/signature-keys.json`, and add the key to `matrices/signature_trust.json` in a pull request:

   ```json
   {
     "schema_version": 1,
     "repositories": {
       "owner/repo": {
         "signing_keys": [
           { "kid": "...", "public_key_pem": "...", "valid_from": "2027-01-01T00:00:00Z" }
         ]
       }
     }
   }
   ```

   Use a `valid_from` after the merge. From then on, attestations without a valid signature do not count, and the service refuses to sign without a listed key. Earlier attestations stay valid.

**Replace a key:** add the new entry with its `valid_from` first, and give the old one a `valid_until`. Then change the secret and deploy between the two times. Never delete an old entry: it proves the signatures made with it. If a key leaked, set `valid_until` to the last moment you trust it.

**Check a published signature:** `node tools/verify_signed_attestation.mjs signed_attestation.json` checks the signatures in a downloaded release file, without this service and without GitHub.

## Security Log

After 5 wrong PINs, PIN entry is paused for up to 15 minutes, also for setting a new PIN.

The service writes failed confirmations and every change to a PIN or passkey as one JSON line (`"type":"security_event"`) to the log of the hosting platform. Set the retention of that log to what your procedures require.

To get important events right away, name a GitHub issue in `matrices/signature_trust.json`. The service posts them there as comments and mentions the signer, and GitHub notifies everyone who follows the issue:

```json
"owner/repo": { "security_log": "owner/private-repo#1" }
```

- Use an issue in a **private** repository, and install the QMS GitHub App on it.
- It gets: paused entry, new PINs, added and removed passkeys, setup codes in strict mode, and a login that belongs to another GitHub account than the registered one.
- PINs and setup codes never appear in either log.

## Setup After GitHub Login

The PIN or passkey confirms that the signer is present and means to sign at that moment. It is not independent of the GitHub account: anyone with access to a signer's logged-in GitHub session can set a new PIN or add a passkey, and then sign.

This keeps signing simple. Each attestation records when the PIN or passkey in use was set up (`pin_set_at`, or `credential_enrolled_at` under `passkey`), so one set up just before a signature is visible on that signature. The [security log](#security-log) has every change.

Decide in your own `SOP-006` validation whether this is enough for your records. Two-factor authentication on GitHub and locked screens reduce the risk. If it is not enough, turn on [strict mode](#strict-mode).

## Passkeys

With `PASSKEY_ENABLED=true`, a signer can confirm a signature with Face ID, Touch ID, Windows Hello, or the Android equivalent. The signer still logs in with GitHub first. The PIN stays available on the same page.

PIN and passkey are independent. After the GitHub login, a signer can sign with either one and can set up either one:

1. **Add Passkey on This Device** registers the device. No PIN is needed.
2. **Sign with Passkey** opens the device prompt and signs.
3. **Manage passkeys** adds another device or removes all passkeys, for example when a device is lost.

| Rule | Value |
|---|---|
| Adding or removing a passkey | In the 10 minutes after a GitHub login for a signature |
| Validity | 365 days, then add it again (`PASSKEY_TTL_SECONDS` in `src/passkey.ts`) |
| Passkeys per signer | 5 |
| What an assertion covers | One signing session: signer, record hash, meaning, and role |
| Stored data | Credential ID, public key, counter, dates, GitHub ID and login. No biometric data reaches the service |

**What the evidence says.** The device reports that it verified its user. It does not report how: face, fingerprint, and device passcode look the same. The attestation therefore records `user_verified`, not "biometric". It is therefore not evidence of a biometric signature. Whether it meets a regulation such as 21 CFR Part 11 depends on your procedures, registration of signers, and validation, not on this service alone.

A passkey attestation differs from a PIN attestation in these fields:

| Field | Value |
|---|---|
| `mode` | `signature_service_github_oauth_passkey` |
| `auth_method` | `GitHub OAuth App (identity) + QMS passkey (WebAuthn, device user verification)` |
| `pin_verified` | `false` |
| `pin_set_at`, `pin_expiring_soon` | Not present |
| `passkey` | `user_verified`, `credential_id_sha256`, `credential_device_type`, `credential_backed_up`, `credential_enrolled_at`, `rp_id`, and `assertion`: the statement that the device signed, its signature, and its public key |

`credential_backed_up: true` means the passkey syncs through the signer's account, such as iCloud Keychain, and works on their other devices.

**Lost device with nothing to sign.** Signers remove passkeys on the signing page, so they need an open signature request. Without one, an administrator can delete all passkeys of a signer (`gh api users/<login> --jq .id` gives the ID):

- Cloudflare: `npx wrangler kv key delete "passkey:v1:gh:<github-user-id>" --binding PIN_KV --remote` in `services/signature-worker`
- Google Cloud: delete document `passkey:v1:gh:<github-user-id>` from collection `signature_credentials` in database `signature-worker`
- AWS: `aws dynamodb delete-item --table-name signature-worker --key '{"id":{"S":"passkey:v1:gh:<github-user-id>"}}'`
- Azure: delete item `passkey:v1:gh:<github-user-id>` from container `signature_credentials` in the Cosmos DB Data Explorer. The administrator first needs the Cosmos DB data contributor role on the account
- Docker: `docker exec signature-worker rm "/data/passkey%3Av1%3Agh%3A<github-user-id>.json"`

**Before enabling:**

- Validate the change under `SOP-006`, and set repository variable `SIGNATURE_PASSKEY_ENABLED=true` for the deploy workflows, or `PASSKEY_ENABLED=true` on a Docker host.
- Settle on the final hostname. Passkeys are bound to the host in `PUBLIC_BASE_URL`; after a change of host, signers add their passkeys again or use a PIN.

## Strict Mode

Strict mode is for repositories that need more than the default, for example because an auditor asks for signatures that nobody can set up with only an open GitHub session (21 CFR 11.200(a)(3)). It is off until a repository turns it on.

What changes:

- Signers confirm with a passkey. There is no PIN, and `PASSKEY_ENABLED` does not matter.
- A GitHub login is not enough to add a passkey. The signer also needs a setup code.
- Only signatures made this way count, in the service and in the workflows.

Signing itself stays the same: log in with GitHub, then confirm with the face, fingerprint, or device passcode. The code is needed once per device and year.

**Setup codes** come from one of three sources, and each attestation names the one that was used (`passkey.enrolment`):

| Source | For |
|---|---|
| Another signer in `setup_code_issuers`, who first checks who the person is | New signers, lost devices, passkeys that ended |
| The signer's own passkey | Another device, or a passkey that ends within 30 days |
| `first_setup_codes` in the trust file, approved in a pull request | The first issuer, who has nobody to ask yet |

Codes are created at `https://<your address>/setup?repo=<owner/repo>`. A code works once, for one signer, for 72 hours, and entry pauses after 5 wrong ones. For a lost device, the issuer can end the signer's current passkeys in the same step.

**Turn it on:**

1. Set up a [signing key](#signing-key) and a [security log](#security-log).
2. Add `github_id` to every signer in `matrices/signer_registry.json` (`gh api users/<login> --jq .id`).
3. Create the code for the first issuer. Keep the first line private, and put the second one in the trust file:

   ```bash
   code=$(openssl rand -hex 16); echo "$code"; printf %s "$code" | shasum -a 256
   ```

4. Add the entry to `matrices/signature_trust.json` in a pull request, with a `from` some days ahead:

   ```json
   "owner/repo": {
     "signing_keys": [],
     "security_log": "owner/private-repo#1",
     "strict_mode": {
       "from": "2027-02-01T00:00:00Z",
       "setup_code_issuers": ["alice", "bob"],
       "first_setup_codes": { "alice": "<the second line>" }
     }
   }
   ```

   Keep your existing `signing_keys` entries.
5. After the merge, the first issuer opens the setup page, enters the first code, and adds a passkey. Then they create codes for the other signers. Everyone can do this before `from`.
6. Remove `first_setup_codes` again.

**Know before you turn it on:**

- You need at least two people. Name two issuers, so that one can help the other after a lost device.
- Earlier signatures stay valid. Open requests that were partly signed before `from` keep those signatures; the missing ones need strict mode.
- Do not remove `strict_mode` or move `from` later without a reason on record. Earlier strict signatures stay valid either way.
- Strict passkeys belong to one repository. After a rename, signers set them up again.
- A passkey can sync to the signer's other devices, for example through iCloud Keychain. The attestation records this (`credential_backed_up`).
- An issuer who gets into a signer's open GitHub session can create a code, add a passkey, and sign as that person. Choose issuers accordingly. Each code and passkey is logged, and with a [security log](#security-log) the signer is mentioned there, which notifies them if they can read that issue.
- The people who can deploy the service or change its secrets stay outside these checks. Limit and review that access.

## Protect the Repository

The service can only be as trustworthy as the repository around it. `node tools/check_signature_protection.mjs` reads the settings with your `gh` login and lists what is open. It changes nothing.

| Point | How to close it |
|---|---|
| Signing key, security log, signer accounts | See [Signing Key](#signing-key), [Security Log](#security-log), and step 2 of [Strict Mode](#strict-mode) |
| Evidence app | Keep the app that posts signature requests out of reach of other branches, see below |
| Deploy secrets | Create the environment `signature-service`, allow only `main`, move `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` into it, and delete them from the repository secrets. The Google Cloud, AWS, and Azure deploys use no stored secret and accept only `main` |
| Branch protection | Require a pull request and the checks `test` and `test_scripts`, and do not let administrators bypass the rules |
| Pinned actions | In Settings > Actions > General, require actions to be pinned to a full-length commit SHA. All workflows here already are |
| Immutable releases | In Settings > General > Releases, enable immutable releases |

**Evidence app.** A workflow on any branch can read repository secrets, so everyone with write access can act as the QMS GitHub App. To prevent this for signature evidence, use a second app for it:

1. Create a second GitHub App with the same permissions, and install it on the repository.
2. Create the environment `qms-evidence`, and allow only `main` under "Deployment branches and tags".
3. Add the ID and key of the second app to this environment, as `QMS_BOT_APP_ID` and `QMS_BOT_APP_PRIVATE_KEY`. The 2.x and 3.x workflows then use it. The repository secrets stay as they are, for the 1.x workflows.
4. Give the signature service the ID and key of the second app too.
5. Set the repository variable `QMS_SIGNATURE_APP_ID` to the ID of the second app. Workflow 2.3 needs it: it runs on release tags, which cannot use the environment.
6. Name the earlier app in `matrices/signature_trust.json`. Its comments count until `valid_until`, so set the time of the switch:

   ```json
   "owner/repo": { "former_apps": [{ "app_id": "123456", "valid_until": "2027-01-15T00:00:00Z" }] }
   ```

Do this while no signature request is open, and test it with the next merged pull request: 2.1 must post its signature request. If GitHub refuses the job because of the environment's branch rule, allow all branches again and report it. By [GitHub's documentation](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#pull_request), workflows for a merged pull request run on the branch it was merged into, so the rule should fit.

## GitHub OAuth App

Use a standard GitHub OAuth App (not a GitHub App installation flow). In adopter deployments, create this OAuth App under the adopting company's GitHub organization or account so signer identity verification stays inside the adopter's regulated trust boundary:

- Homepage URL: `https://sign.qms.dearauditor.ch`
- Authorization callback URL: `https://sign.qms.dearauditor.ch/auth/callback`
- OAuth scope requested by worker: `read:user`
- Signer full legal name is resolved from `matrices/signer_registry.json` (no manual name entry in UI).
- Give each signer a `github_id` there (`gh api users/<login> --jq .id`). If someone gives up a login and another person registers it, that person cannot sign.

## GitHub App Access

Repository reads and attestation-comment posting use a GitHub App installation, not a personal access token.

In adopter deployments, create this GitHub App under the adopting company's GitHub organization or account and install it only on adopter-controlled repositories that need QMS automation. Do not reuse the public upstream project's GitHub App credentials for an adopter's regulated QMS trust boundary.

Required GitHub App repository permissions:

- Issues: `Read and write`
- Pull requests: `Read and write`
- Contents: `Read and write`
- Workflows: `Read and write`
- Metadata: `Read-only`

Required GitHub App organization permissions:

- Members: `Read-only`

`Pull requests: Read and write` is needed because automation requests reviewers, updates PR metadata, and can merge approved PRs. `Contents: Read and write` is needed for merge operations and release/tag publication paths that write repository state. `Workflows: Read and write` is needed because the same GitHub App token is also used by repository automation to merge PRs, including PRs that may modify `.github/workflows/`. `Members: Read-only` lets installation tokens resolve collaborators and organization members when reviewer or signer eligibility is evaluated.

## Local Development

1. `cd services/signature-worker`
2. `cp .dev.vars.example .dev.vars` and fill values
3. `npm install`
4. `npm run dev`

Checks:

- `npm run typecheck`
- `npm test` runs the full ceremony against a fake GitHub, on Node, through the Lambda adapter, and on the Workers runtime. Firestore, DynamoDB, and Cosmos DB need an emulator and are skipped without one; workflow 1.7 shows how to start them.

The worker UI and `/healthz` expose the active worker version. The default format is `YYYY-MM-DD-<short git hash>` in UTC, derived automatically from the checked-out repository state.

## Deploy

- Manual: `npm run deploy`
- GitHub Actions manual run (`workflow_dispatch`): `.github/workflows/4.1_deploy_signature_worker.yml`

## No Runtime Dependencies

The deployed service uses only what the platform provides: `fetch`, Web Crypto, and Node's HTTP server. npm packages are for development only (types, TypeScript, and Wrangler), and a test fails if `package.json` gains a `dependencies` entry. This keeps the validated code to what is in `src/`.

## Adding Another Platform

`src/index.ts` uses only web-standard APIs. A platform needs:

1. A `PinStore` driver (`src/pin-store.ts`: `get`, `put`, `delete`), selected by `PIN_STORE_DRIVER` in `src/node/env.ts`.
2. An entry in `STORES` in `test/stores.ts`, so the storage and ceremony tests run against it.
3. A deploy workflow. `Dockerfile` runs anywhere; `Dockerfile.gcp` holds only the application, for Cloud Run's managed base image.

The attestation fields `version: "PART11-CF-WORKER-V3"` and `mode: "cloudflare_worker_github_oauth_pin"` are the same on every platform. They identify the validated evidence format, not the host.

## Hosted Option

This repository includes everything needed to self-host the signing worker.

For adopters that prefer not to operate their own worker, the hosted endpoint `https://sign.qms.dearauditor.ch` may also be offered as a separate service for compatible DearAuditor Open QMS Baseline signing workflows. Any commercial terms, onboarding conditions, or support commitments for hosted use are separate from the open-source repository and are not defined by this README.

## Bootstrap Helper

Use the bootstrap script to sync `.env.local` values to GitHub and Cloudflare:

```bash
./services/signature-worker/scripts/bootstrap_env.sh --deploy
```

What it does:

- Upserts repo variable `SIGNATURE_WORKER_NAME` so adopters can change the deployed Worker name without patching the baseline.
- Upserts repo variables `SIGNATURE_UI_BASE_URL`, `PIN_KV_NAMESPACE_ID`, `PIN_KV_PREVIEW_NAMESPACE_ID`, `SIGNATURE_REPO_ALIASES_JSON`, and `QMS_AUTOMATION_BOT_LOGINS` when values are present.
- Sets repo secrets `QMS_BOT_APP_ID` and `QMS_BOT_APP_PRIVATE_KEY`, plus Cloudflare deploy secrets when values are present.
- Sets worker secrets for OAuth, GitHub App access, and signing state.
- Writes worker runtime values into `wrangler.toml` and `.dev.vars`.
- Writes `.dev.vars` for local `wrangler dev`.
- Validates that KV namespace IDs in `wrangler.toml` are not placeholders before deploy.
