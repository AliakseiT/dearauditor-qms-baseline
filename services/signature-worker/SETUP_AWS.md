# Signature Service on AWS

Runs the signing ceremony on Lambda, with credentials in DynamoDB and secrets in Secrets Manager. The pages, PIN policy, and attestation format are the same as on Cloudflare.

## What Gets Created

| Resource | Name | Notes |
|---|---|---|
| Lambda function | `signature-worker` | Node.js 24, public function URL on the alias `live` |
| DynamoDB table | `signature-worker` | On-demand, TTL on `expires_at`, deletion protection |
| Secrets Manager secret | `signature-worker` | One JSON secret with four values |
| Log group | `/aws/lambda/signature-worker` | 90 days retention |
| Runtime role | `signature-worker-run` | Can use this table, secret, and log group only |
| Deploy role | `signature-worker-deploy` | Can update this function only. GitHub Actions assumes it from `main` through OpenID Connect. No key is created |

The package contains only this service's source. AWS supplies Node.js and patches it without a new deployment.

DynamoDB TTL deletion can lag by a few days. It is cleanup only: the service rejects an expired PIN on the first read after expiry.

## Before You Start

- An AWS account, and a CLI session that can administer it.
- `aws`, `gh`, `jq`, and `zip`, with `gh` signed in.
- The GitHub OAuth App and GitHub App from [`SETUP.md`](./SETUP.md) sections 1 and 3.
- `services/signature-worker/.env.local` with `GITHUB_OAUTH_CLIENT_ID`, `GITHUB_OAUTH_CLIENT_SECRET`, `QMS_BOT_APP_PRIVATE_KEY`, `SIGNATURE_STATE_SECRET`, `PIN_PEPPER`, and `ATTESTATION_SIGNING_KEY`. Generate the two before the last with `openssl rand -hex 32`, and the last as described in [`README.md`](./README.md#signing-key).
- A region. Settle data residency under `SOP-023` first.

## Deploy

1. Preview, then prepare the account. The script can be re-run safely.

   ```bash
   ./services/signature-worker/scripts/setup_aws.sh --region <region> --repo <owner/repo> --dry-run
   ./services/signature-worker/scripts/setup_aws.sh --region <region> --repo <owner/repo>
   ```

2. Set the repository variables that the script prints. The workflow also reads the existing secret `QMS_BOT_APP_ID` and the optional variables `SIGNATURE_REPO_ALIASES_JSON`, `QMS_AUTOMATION_BOT_LOGINS`, and `SIGNATURE_PASSKEY_ENABLED`.

   | Variable | Value |
   |---|---|
   | `AWS_REGION`, `AWS_DEPLOY_ROLE_ARN` | Printed by the script |
   | `SIGNATURE_OAUTH_CLIENT_ID` | GitHub OAuth App client ID |
   | `AWS_SIGNATURE_BASE_URL` | Public URL of this service: the function URL without the final slash, or a custom domain |

3. Set the GitHub OAuth App callback URL to `<AWS_SIGNATURE_BASE_URL>/auth/callback`. An OAuth App has one callback URL. To keep another deployment working while you test, register a second OAuth App for AWS.

4. Run workflow `4.4 Deploy Signature Service to AWS` from `main`. It tests the service, publishes a new Lambda version, switches `live` to it, and checks that the running version matches. The version and package checksum are in the run summary; keep them as validation evidence.

   The checksum identifies the application only. Node.js 24 security releases arrive without a deployment, so describe the managed runtime in the `SOP-006` record. The service logs the Node.js version each time it starts.

5. Test a full signature, and approve the `SOP-006` validation record before production use.

6. Set `SIGNATURE_UI_BASE_URL` to the value of `AWS_SIGNATURE_BASE_URL`. New signature requests then link to AWS.

Signers set a new PIN on their first signature, because PINs are not copied between platforms. Passkeys are not copied either.

A function URL has no domain of its own; a custom domain needs CloudFront in front of it. The account's Lambda concurrency limit is the only cap on parallel requests. Set reserved concurrency on the function for a lower one.

## Roll Back

- **To an earlier version on AWS:** `aws lambda update-alias --function-name signature-worker --name live --function-version <version>`. The run summary names the previous version.
- **To another platform:** set `SIGNATURE_UI_BASE_URL` back to its URL. If both share one OAuth App, also restore its callback URL. Links in requests that were already posted keep their original host.

## Rotate a Secret

Change the value in the Secrets Manager secret `signature-worker`, then run workflow 4.4 again; running instances keep the old value until then. Changing `PIN_PEPPER` invalidates every PIN; changing `SIGNATURE_STATE_SECRET` ends sessions in progress.
