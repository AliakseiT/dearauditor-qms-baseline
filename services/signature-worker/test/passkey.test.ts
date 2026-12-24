import assert from "node:assert/strict";
import { createHash, createPublicKey, verify } from "node:crypto";
import { afterEach, beforeEach, describe, test } from "node:test";
import { Authenticator } from "./authenticator.ts";
import { BASE_URL, HASH, PLATFORMS, SIGNER, hiddenField, login, type Service } from "./helpers.ts";

const KEY = `passkey:v1:gh:${SIGNER.id}`;
const PIN_KEY = `pin:v1:gh:${SIGNER.id}`;
const now = () => Math.floor(Date.now() / 1000);

function optionsOf(page: string, kind: "create" | "get"): { challenge: string; [key: string]: any } {
  const match = page.match(new RegExp(`data-passkey="${kind}" data-options="([^"]+)"`));
  assert.ok(match, `page has no passkey '${kind}' form`);
  return JSON.parse(match[1].replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&"));
}

for (const { name, skip, open } of PLATFORMS) {
  describe(`Passkey ceremony: ${name}`, { skip }, () => {
    let service: Service;
    let device: Authenticator;
    beforeEach(async () => {
      service = await open({ PASSKEY_ENABLED: "true" });
      device = new Authenticator(BASE_URL);
    });
    afterEach(() => service.close());

    /** A new request to sign, with earlier attestations gone. */
    async function nextSigning() {
      service.github.comments.length = 1;
      return login(service);
    }

    async function signWithPin(): Promise<string> {
      const page = await nextSigning();
      const mode = page.includes('name="pin_confirm"') ? "setup" : "verify";
      const done = await service.send("/pin/complete", {
        session_token: hiddenField(page, "session_token"), mode, pin: "123456", pin_confirm: "123456",
      });
      assert.equal(done.status, 200);
      return done.text();
    }

    /** Adds a passkey straight after the GitHub login. No PIN is involved. */
    async function enrol(authenticator = device) {
      const page = await nextSigning();
      return service.send("/passkey/enrol", {
        session_token: hiddenField(page, "session_token"),
        credential: authenticator.create(optionsOf(page, "create")),
      });
    }

    async function assertRejected(response: Response, status: number, text: RegExp) {
      assert.match(await response.text(), text);
      assert.equal(response.status, status);
      assert.equal(service.github.attestations().length, 0);
    }

    test("first use: adds a passkey after the GitHub login and signs with it, without any PIN", async () => {
      const first = await nextSigning();
      assert.match(first, /Choose How You Sign/);
      assert.match(first, /name="pin_confirm"/);
      const added = await enrol();
      assert.equal(added.status, 200);
      const addedPage = await added.text();
      assert.match(addedPage, /Passkey added\. Nothing is signed yet/);
      assert.equal(service.github.attestations().length, 0);
      const signed = await service.send("/passkey/complete", {
        session_token: hiddenField(addedPage, "session_token"), credential: device.get(optionsOf(addedPage, "get")),
      });
      assert.equal(signed.status, 200);
      assert.equal(service.github.attestations().length, 1);
      assert.equal(await service.store.get(PIN_KEY), null);
    });

    test("offers PIN and passkey side by side and records the passkey evidence", async () => {
      await signWithPin();
      assert.equal((await enrol()).status, 200);

      const page = await nextSigning();
      const options = optionsOf(page, "get");
      assert.equal(options.userVerification, "required");
      assert.deepEqual(options.allowCredentials.map((c: { id: string }) => c.id), [device.id.toString("base64url")]);
      assert.match(page, /Or enter your 6-digit PIN/);

      const done = await service.send("/passkey/complete", {
        session_token: hiddenField(page, "session_token"), credential: device.get(options),
      });
      assert.equal(done.status, 200);
      const donePage = await done.text();
      assert.match(donePage, /Signature Recorded/);

      const [attestation] = service.github.attestations();
      assert.equal(attestation.mode, "signature_service_github_oauth_passkey");
      assert.equal(attestation.auth_method, "GitHub OAuth App (identity) + QMS passkey (WebAuthn, device user verification)");
      assert.equal(attestation.pin_verified, false);
      assert.ok(!("pin_expiring_soon" in attestation));
      const { credential_enrolled_at, assertion, ...evidence } = attestation.passkey;
      const { nonce, ...statement } = JSON.parse(assertion.statement);
      assert.match(nonce, /^[a-f0-9]{24}$/);
      assert.deepEqual(statement, {
        type: "qms-signature-statement", version: 1, repository: "acme/qms", record_type: "pull_request", record_number: 7,
        target_hash: HASH, target_hash_scope: "signature_scope", meaning_of_signature: "Approved Quality Record",
        signer_role: "Quality Assurance Lead", user_id: "alice", actor_id: SIGNER.id,
      });
      const clientData = Buffer.from(assertion.client_data_json, "base64url");
      assert.equal(JSON.parse(clientData.toString()).challenge, createHash("sha256").update(assertion.statement).digest("base64url"));
      assert.ok(verify(
        "sha256",
        Buffer.concat([Buffer.from(assertion.authenticator_data, "base64url"), createHash("sha256").update(clientData).digest()]),
        createPublicKey({ key: Buffer.from(assertion.public_key, "base64url"), format: "der", type: "spki" }),
        Buffer.from(assertion.signature, "base64url")
      ));
      assert.ok(Date.parse(credential_enrolled_at));
      assert.deepEqual(evidence, {
        user_verified: true,
        credential_id_sha256: createHash("sha256").update(device.id.toString("base64url")).digest("hex"),
        credential_device_type: "singleDevice",
        credential_backed_up: false,
        rp_id: "sign.example.test",
      });
      assert.equal(attestation.user_id, "alice");
      assert.equal(attestation.target_hash, HASH);
    });

    test("a repeated submission does not create a second attestation", async () => {
      await enrol();
      const page = await nextSigning();
      const fields = { session_token: hiddenField(page, "session_token"), credential: device.get(optionsOf(page, "get")) };
      await service.send("/passkey/complete", fields);
      assert.match(await (await service.send("/passkey/complete", fields)).text(), /Signature Already Recorded/);
      assert.equal(service.github.attestations().length, 1);
    });

    test("still signs with the passkey when the PIN has expired, and offers a new PIN", async () => {
      await signWithPin();
      await enrol();
      await service.store.delete(PIN_KEY);
      const page = await nextSigning();
      assert.match(page, /Set a PIN instead/);
      assert.doesNotMatch(page, /name="pin"/);
      const done = await service.send("/passkey/complete", {
        session_token: hiddenField(page, "session_token"), credential: device.get(optionsOf(page, "get")),
      });
      assert.equal(done.status, 200);
      assert.equal(await service.store.get(PIN_KEY), null);
    });

    const bends: Array<[string, (d: Authenticator) => void]> = [
      ["without user verification", (d) => { d.userVerified = false; }],
      ["from another origin", (d) => { d.origin = "https://evil.example.test"; }],
      ["for another relying party", (d) => { d.rpId = "evil.example.test"; }],
    ];
    for (const [label, bend] of bends) {
      test(`rejects a signature ${label}`, async () => {
        await enrol();
        const page = await nextSigning();
        bend(device);
        await assertRejected(await service.send("/passkey/complete", {
          session_token: hiddenField(page, "session_token"), credential: device.get(optionsOf(page, "get")),
        }), 403, /Passkey verification failed/);
      });

      test(`rejects enrolment ${label}`, async () => {
        bend(device);
        const response = await enrol();
        assert.equal(response.status, 400);
        assert.match(await response.text(), /passkey was not added/);
        assert.equal(await service.store.get(KEY), null);
      });
    }

    test("rejects an assertion made for a different signing session", async () => {
      await enrol();
      const earlier = optionsOf(await nextSigning(), "get");
      const page = await nextSigning();
      await assertRejected(await service.send("/passkey/complete", {
        session_token: hiddenField(page, "session_token"), credential: device.get(earlier),
      }), 403, /Passkey verification failed/);
    });

    test("rejects a passkey the signer has not enrolled, and an empty response", async () => {
      await enrol();
      const page = await nextSigning();
      const session_token = hiddenField(page, "session_token");
      const stranger = new Authenticator(BASE_URL).get(optionsOf(page, "get"));
      await assertRejected(await service.send("/passkey/complete", { session_token, credential: stranger }), 403, /not registered for the signer/);
      await assertRejected(await service.send("/passkey/complete", { session_token, credential: "" }), 403, /no passkey response/);
    });

    test("rejects a counter that went backwards", async () => {
      device.counter = 5;
      await enrol();
      device.counter = 6;
      const page = await nextSigning();
      const ok = await service.send("/passkey/complete", {
        session_token: hiddenField(page, "session_token"), credential: device.get(optionsOf(page, "get")),
      });
      assert.equal(ok.status, 200);
      const again = await nextSigning();
      await assertRejected(await service.send("/passkey/complete", {
        session_token: hiddenField(again, "session_token"), credential: device.get(optionsOf(again, "get")),
      }), 403, /counter/);
    });

    test("needs a valid signing session to add or remove passkeys", async () => {
      await enrol();
      const before = await service.store.get(KEY);
      for (const session_token of ["", "bad.token"]) {
        for (const path of ["/passkey/enrol", "/passkey/remove"]) {
          assert.ok((await service.send(path, { session_token, credential: "{}" })).status >= 400);
        }
      }
      assert.equal(await service.store.get(KEY), before);
    });

    test("rejects an enrolment made for a different signing session", async () => {
      const earlier = optionsOf(await nextSigning(), "create");
      const page = await nextSigning();
      const response = await service.send("/passkey/enrol", {
        session_token: hiddenField(page, "session_token"), credential: device.create(earlier),
      });
      assert.equal(response.status, 400);
      assert.equal(await service.store.get(KEY), null);
    });

    test("PIN and passkey do not affect each other", async () => {
      await signWithPin();
      const pin = await service.store.get(PIN_KEY);
      await enrol();
      assert.equal(await service.store.get(PIN_KEY), pin);

      // A new PIN leaves the passkey in place.
      const passkey = await service.store.get(KEY);
      const reset = await service.send("/pin/complete", {
        session_token: hiddenField(await nextSigning(), "session_token"), mode: "setup", pin: "654321", pin_confirm: "654321",
      });
      assert.equal(reset.status, 200);
      assert.equal(await service.store.get(KEY), passkey);

      // Removing the passkeys leaves the PIN in place.
      const newPin = await service.store.get(PIN_KEY);
      const page = await nextSigning();
      assert.match(page, /Manage passkeys \(1\)/);
      const removed = await service.send("/passkey/remove", { session_token: hiddenField(page, "session_token") });
      assert.match(await removed.text(), /Your passkeys were removed/);
      assert.equal(await service.store.get(KEY), null);
      assert.equal(await service.store.get(PIN_KEY), newPin);
      assert.doesNotMatch(await nextSigning(), /data-passkey="get"/);
    });

    test("ignores an expired passkey and one left by a previous login name", async () => {
      await enrol();
      const record = JSON.parse((await service.store.get(KEY))!);
      const [credential] = record.credentials;
      assert.equal(credential.expires_at_epoch - credential.created_at_epoch, 365 * 86400);
      const put = (value: object) => service.store.put(KEY, JSON.stringify(value), { expirationTtl: 3600 });
      await put({ ...record, credentials: [{ ...credential, expires_at_epoch: now() - 1 }] });
      assert.doesNotMatch(await nextSigning(), /data-passkey="get"/);
      await put({ ...record, github_login: "old-name" });
      assert.doesNotMatch(await nextSigning(), /data-passkey="get"/);
    });
  });

  test(`Passkeys stay off unless enabled: ${name}`, { skip }, async () => {
    const service = await open();
    try {
      const page = await login(service);
      const done = await service.send("/pin/complete", {
        session_token: hiddenField(page, "session_token"), mode: "setup", pin: "123456", pin_confirm: "123456",
      });
      assert.doesNotMatch(await done.text(), /passkey/i);
      for (const path of ["/passkey/complete", "/passkey/enrol", "/passkey/remove"]) {
        assert.equal((await service.send(path, {})).status, 404);
      }
    } finally {
      await service.close();
    }
  });
}
