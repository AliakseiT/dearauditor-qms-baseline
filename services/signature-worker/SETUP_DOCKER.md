# Signature Service on Any Docker Host

Runs the signing ceremony in one container, with credentials as files on a volume. Use it on your own server, or on a container platform without its own guide. The pages, PIN policy, and attestation format are the same as on Cloudflare.

## Before You Start

- A clone of the repository, and a host with Docker, and a reverse proxy that serves the public HTTPS address and forwards to the container. The container itself speaks plain HTTP on port 8080.
- The GitHub OAuth App and GitHub App from [`SETUP.md`](./SETUP.md) sections 1 and 3. The OAuth callback URL is `https://<your address>/auth/callback`.

## Run

1. Build the image from the released commit:

   ```bash
   cd services/signature-worker
   docker build --pull --build-arg WORKER_VERSION="$(date -u +%F)-$(git rev-parse --short HEAD)" -t signature-worker .
   ```

2. Create `signature.env` outside the repository, readable only by you (`chmod 600`). Docker takes each value literally, so do not use quotes, and write the private key on one line with `\n` for each line break.

   ```bash
   PUBLIC_BASE_URL=https://sign.example.com
   PIN_STORE_DRIVER=file
   GITHUB_OAUTH_CLIENT_ID=
   GITHUB_OAUTH_CLIENT_SECRET=
   QMS_BOT_APP_ID=
   QMS_BOT_APP_PRIVATE_KEY=
   SIGNATURE_STATE_SECRET=
   PIN_PEPPER=
   ```

   Generate the last two with `openssl rand -hex 32`. Add `PASSKEY_ENABLED=true` to offer [passkeys](./README.md#passkeys), and `ATTESTATION_SIGNING_KEY` to [sign attestations](./README.md#signing-key).

3. Start it:

   ```bash
   docker run -d --name signature-worker --restart unless-stopped --read-only \
     --env-file signature.env -v signature-credentials:/data -p 127.0.0.1:8080:8080 signature-worker
   ```

4. Check that `https://<your address>/health` shows the version you built, then test a full signature. Approve the `SOP-006` validation record before production use, with the version and the image ID (`docker image inspect --format '{{.Id}}' signature-worker`) as evidence.

5. Set the repository variable `SIGNATURE_UI_BASE_URL` to your address. New signature requests then link to it.

## Operate

- **One container only.** The file store is not meant for several containers sharing a volume. To scale out, use a platform with its own guide.
- **The volume** holds only salted PIN hashes and passkey public keys. If it is lost, signers set a new PIN and add their passkeys again; signature evidence is in GitHub and is not affected.
- **Patching is yours.** Rebuild with `--pull` and restart, for example monthly and after a Node.js security release.
- **Rotating a secret:** edit `signature.env`, remove the container, and start it again. Changing `PIN_PEPPER` invalidates every PIN; changing `SIGNATURE_STATE_SECRET` ends sessions in progress.
