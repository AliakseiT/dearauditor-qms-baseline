# Signature Service on Azure

Runs the signing ceremony on Container Apps, with credentials in Cosmos DB and secrets in Key Vault. The pages, PIN policy, and attestation format are the same as on Cloudflare.

## What Gets Created

Everything is in one resource group, by default `signature-worker`. Names marked with * end in a hash, because Azure requires them to be globally unique.

| Resource | Name | Notes |
|---|---|---|
| Container App and environment | `signature-worker` | Public, scales to zero, at most 3 replicas |
| Cosmos DB account* | `signature-…` | Serverless, single region, strong consistency, account keys disabled |
| Key Vault* | `signature-…` | Secrets `oauth-client-secret`, `app-private-key`, `state-secret`, `pin-pepper`; purge protection |
| Container registry* | `signature…` | Basic tier, billed monthly even when idle |
| Log Analytics workspace | Named by Azure | Container logs, 30 days by default |
| Runtime identity | `signature-worker-run` | Can read these secrets, pull images, and use the credential container only |
| Deploy identity | `signature-worker-deploy` | Can push images and update this Container App. GitHub Actions uses it from `main` through OpenID Connect. No key is created |

## Before You Start

- An Azure subscription where you have the Owner role, and a user login (not a service principal) for the setup.
- `az`, `gh`, `jq`, and `openssl`, with `az` and `gh` signed in.
- The GitHub OAuth App and GitHub App from [`SETUP.md`](./SETUP.md) sections 1 and 3.
- `services/signature-worker/.env.local` with `GITHUB_OAUTH_CLIENT_ID`, `GITHUB_OAUTH_CLIENT_SECRET`, `QMS_BOT_APP_PRIVATE_KEY`, `SIGNATURE_STATE_SECRET`, `PIN_PEPPER`, and `ATTESTATION_SIGNING_KEY`. Generate the two before the last with `openssl rand -hex 32`, and the last as described in [`README.md`](./README.md#signing-key).
- A region. Settle data residency under `SOP-023` first.

## Deploy

1. Preview, then prepare the subscription. The script can be re-run safely.

   ```bash
   ./services/signature-worker/scripts/setup_azure.sh --subscription <id> --region <region> --repo <owner/repo> --dry-run
   ./services/signature-worker/scripts/setup_azure.sh --subscription <id> --region <region> --repo <owner/repo>
   ```

2. Set the repository variables that the script prints. The workflow also reads the existing secret `QMS_BOT_APP_ID` and the optional variables `SIGNATURE_REPO_ALIASES_JSON`, `QMS_AUTOMATION_BOT_LOGINS`, and `SIGNATURE_PASSKEY_ENABLED`.

   | Variable | Value |
   |---|---|
   | `AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID`, `AZURE_RESOURCE_GROUP` | Where the service runs |
   | `AZURE_DEPLOY_CLIENT_ID`, `AZURE_RUNTIME_CLIENT_ID` | Client IDs of the two identities |
   | `AZURE_REGISTRY`, `AZURE_COSMOS_ENDPOINT` | Registry name and Cosmos DB address |
   | `SIGNATURE_OAUTH_CLIENT_ID` | GitHub OAuth App client ID |
   | `AZURE_SIGNATURE_BASE_URL` | Public URL of this service: the app's `azurecontainerapps.io` address, or a custom domain |

3. Set the GitHub OAuth App callback URL to `<AZURE_SIGNATURE_BASE_URL>/auth/callback`. An OAuth App has one callback URL. To keep another deployment working while you test, register a second OAuth App for Azure.

4. Run workflow `4.5 Deploy Signature Service to Azure` from `main`. It tests the service, pushes the image, deploys it by digest, and checks that the running version matches. The digest and version are in the run summary; keep them as validation evidence.

5. Test a full signature, and approve the `SOP-006` validation record before production use.

6. Set `SIGNATURE_UI_BASE_URL` to the value of `AZURE_SIGNATURE_BASE_URL`. New signature requests then link to Azure.

Signers set a new PIN on their first signature, because PINs are not copied between platforms. Passkeys are not copied either.

## Keep It Patched

Azure does not update the operating system or Node.js inside the image. Run workflow 4.5 again, for example monthly and after a Node.js security release. Each run builds on the newest `node:24-alpine`.

## Roll Back

- **To an earlier version on Azure:** `az containerapp update --name signature-worker --resource-group <group> --image <registry>.azurecr.io/signature-worker@<digest>`, with the digest from the earlier run summary.
- **To another platform:** set `SIGNATURE_UI_BASE_URL` back to its URL. If both share one OAuth App, also restore its callback URL. Links in requests that were already posted keep their original host.

## Rotate a Secret

Set a new version in Key Vault. Container Apps picks it up within 30 minutes and restarts the app. Changing `pin-pepper` invalidates every PIN; changing `state-secret` ends sessions in progress.
