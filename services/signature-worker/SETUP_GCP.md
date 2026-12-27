# Signature Service on Google Cloud

Runs the signing ceremony on Cloud Run, with credentials in Firestore and secrets in Secret Manager. The pages, PIN policy, and attestation format are the same as on Cloudflare.

## What Gets Created

| Resource | Name | Notes |
|---|---|---|
| Cloud Run service | `signature-worker` | Public, scales to zero, at most 3 instances |
| Firestore database | `signature-worker` | Collection `signature_credentials`, TTL policy on `expires_at`, delete protection |
| Artifact Registry repository | `signature-worker` | Application images |
| Secret Manager secrets | `signature-oauth-client-secret`, `signature-app-private-key`, `signature-state-secret`, `signature-pin-pepper` | Stored in the chosen region |
| Runtime service account | `signature-worker-run` | Can read these secrets and use this database only |
| Deploy service account | `signature-worker-deploy` | Used by GitHub Actions through Workload Identity Federation. No key is created |

The deployed image contains only this service's source. Cloud Run runs it on Google's `nodejs24` base image, and Google patches the operating system and Node.js without a new deployment.

Firestore TTL deletion can lag by about a day. It is cleanup only: the service rejects an expired PIN on the first read after expiry.

## Before You Start

- A Google Cloud project with billing, and an account that can administer it.
- `gcloud` and `gh`, both signed in.
- The GitHub OAuth App and GitHub App from [`SETUP.md`](./SETUP.md) sections 1 and 3.
- `services/signature-worker/.env.local` with `GITHUB_OAUTH_CLIENT_ID`, `GITHUB_OAUTH_CLIENT_SECRET`, `QMS_BOT_APP_PRIVATE_KEY`, `SIGNATURE_STATE_SECRET`, `PIN_PEPPER`, and `ATTESTATION_SIGNING_KEY`. Generate the two before the last with `openssl rand -hex 32`, and the last as described in [`README.md`](./README.md#signing-key).
- A region. The Firestore location cannot be changed later, so settle data residency under `SOP-023` first.

## Deploy

1. Preview, then prepare the project. The script can be re-run safely.

   ```bash
   ./services/signature-worker/scripts/setup_gcp.sh --project <project-id> --region <region> --repo <owner/repo> --dry-run
   ./services/signature-worker/scripts/setup_gcp.sh --project <project-id> --region <region> --repo <owner/repo>
   ```

2. Set the repository variables that the script prints. The workflow also reads the existing secret `QMS_BOT_APP_ID` and the optional variables `SIGNATURE_REPO_ALIASES_JSON`, `QMS_AUTOMATION_BOT_LOGINS`, and `SIGNATURE_PASSKEY_ENABLED`.

   | Variable | Value |
   |---|---|
   | `GCP_PROJECT_ID`, `GCP_REGION` | Project and region |
   | `GCP_WORKLOAD_IDENTITY_PROVIDER`, `GCP_DEPLOY_SERVICE_ACCOUNT` | Printed by the script |
   | `SIGNATURE_OAUTH_CLIENT_ID` | GitHub OAuth App client ID |
   | `GCP_SIGNATURE_BASE_URL` | Public URL of this service: a custom domain, or `https://signature-worker-<project-number>.<region>.run.app` |

3. Set the GitHub OAuth App callback URL to `<GCP_SIGNATURE_BASE_URL>/auth/callback`. An OAuth App has one callback URL. To keep a Cloudflare deployment working while you test, register a second OAuth App for Google Cloud.

4. Run workflow `4.3 Deploy Signature Service to GCP` from `main`. It tests the service, pushes the image, deploys it by digest, and checks that the running version matches. The digest and version are in the run summary; keep them as validation evidence.

   The digest identifies the application only. Node.js 24 security releases arrive without a deployment, so describe the managed base image in the `SOP-006` record. The service logs the Node.js version each time it starts.

5. Test a full signature, and approve the `SOP-006` validation record before production use.

6. Set `SIGNATURE_UI_BASE_URL` to the value of `GCP_SIGNATURE_BASE_URL`. New signature requests then link to Google Cloud.

Signers set a new PIN on their first signature, because PINs are not copied between platforms. Passkeys are not copied either.

## Roll Back

- **To an earlier version on Google Cloud:** `gcloud run services update-traffic signature-worker --region <region> --to-revisions <revision>=100`
- **To Cloudflare:** set `SIGNATURE_UI_BASE_URL` back to the Cloudflare URL. If both platforms share one OAuth App, also restore its callback URL. Links in requests that were already posted keep their original host.

## Rotate a Secret

Add a version with `gcloud secrets versions add <name> --data-file=-`, then run workflow 4.3 again. Changing `signature-pin-pepper` invalidates every PIN; changing `signature-state-secret` ends sessions in progress.
