import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import { EvidenceReader, type RepositoryTrust } from "../src/evidence.ts";
import { Authenticator } from "./authenticator.ts";
import { BASE_URL, PLATFORMS, REGISTRY, REPO, SIGNER, TRUST, finishLogin, hiddenField, login, newKey, optionsOf, sha256, type Service } from "./helpers.ts";

const ALICE = SIGNER;
const BOB = { login: "bob", id: 5151 };
const CAROL = { login: "carol", id: 6161 };
const FIRST_CODE = "0123456789abcdef0123456789abcdef";
const START = "1970-01-01T00:00:00Z";

test("strict mode needs a valid start and a signing key from then on", async () => {
  const { entry } = newKey();
  const open = (trust: RepositoryTrust) => EvidenceReader.open({ repository: REPO, appId: "1", botLogins: "", registry: {}, trust });
  await open({ signing_keys: [entry], strict_mode: { from: START } });
  await assert.rejects(open({ strict_mode: { from: START } }), /strict_mode needs/);
  await assert.rejects(open({ signing_keys: [entry], strict_mode: { from: "soon" } }), /strict_mode needs/);
  await assert.rejects(open({ signing_keys: [{ ...entry, valid_from: "2030-01-01T00:00:00Z" }], strict_mode: { from: START } }), /strict_mode needs/);
});

for (const { name, skip, open } of PLATFORMS) {
  describe(`Strict mode: ${name}`, { skip }, () => {
    const key = newKey();
    let service: Service;
    let aliceDevice: Authenticator;
    let bobDevice: Authenticator;

    function setStrictMode(strict: object = {}) {
      const strict_mode = { from: START, setup_code_issuers: ["Alice"], first_setup_codes: { Alice: sha256(FIRST_CODE) }, ...strict };
      service.github.files[TRUST] = {
        repositories: { [REPO]: { signing_keys: [key.entry], security_log: `${REPO}#99`, strict_mode } },
      };
    }
    beforeEach(async () => {
      service = await open({ ATTESTATION_SIGNING_KEY: key.pem });
      service.github.files[REGISTRY] = Object.fromEntries(
        [ALICE, BOB, CAROL].map(({ login, id }) => [login, { full_name: `${login} Example`, github_id: id }])
      );
      setStrictMode();
      aliceDevice = new Authenticator(BASE_URL);
      bobDevice = new Authenticator(BASE_URL);
    });
    afterEach(() => service.close());

    const token = (page: string) => hiddenField(page, "session_token");
    async function send(path: string, fields: Record<string, string>, status = 200): Promise<string> {
      const response = await service.send(path, fields);
      const page = await response.text();
      assert.equal(response.status, status, page);
      return page;
    }
    const as = (user: typeof ALICE) => { service.github.oauthUser = { ...user }; };
    async function openSetup(user: typeof ALICE): Promise<string> {
      as(user);
      return finishLogin(service, await service.send("/setup/start", { repo: REPO }));
    }
    async function openSigning(user: typeof ALICE): Promise<string> {
      as(user);
      return login(service, user.login);
    }
    const enterCode = (page: string, setup_code: string, status = 200) => send("/setup/code", { session_token: token(page), setup_code }, status);
    const createPasskey = (page: string, device: Authenticator, status = 200) =>
      send("/passkey/enrol", { session_token: token(page), credential: device.create(optionsOf(page, "create")) }, status);
    const sign = (page: string, device: Authenticator, status = 200) =>
      send("/passkey/complete", { session_token: token(page), credential: device.get(optionsOf(page, "get")) }, status);

    async function setUpAlice(): Promise<string> {
      return createPasskey(await enterCode(await openSetup(ALICE), FIRST_CODE), aliceDevice);
    }
    /** Alice confirms with her passkey. Returns the page that shows the code. */
    async function order(fields: Record<string, string>): Promise<{ page: string; fields: Record<string, string> }> {
      const page = await send("/setup/order", { session_token: token(await openSetup(ALICE)), ...fields });
      const issue = { session_token: token(page), credential: aliceDevice.get(optionsOf(page, "get")) };
      return { page: await send("/setup/issue", issue), fields: issue };
    }
    const codeOn = (page: string) => page.match(/class="code">([^<]+)</)![1];
    const codeForBob = async (more = {}) => codeOn((await order({ target: "bob", identity_checked: "yes", ...more })).page);

    test("from the first code to a signature that counts", async () => {
      const setup = await setUpAlice();
      assert.match(setup, /Passkey added\. You can sign with it now/);

      const code = await codeForBob();
      assert.match(code, /^[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/);

      // Bob does everything on the page of his first signature.
      const first = await openSigning(BOB);
      assert.match(first, /Ask @Alice, in person or on a video call/);
      assert.doesNotMatch(first, /pin/i);
      const accepted = await enterCode(first, ` ${code.toLowerCase().replace("-", " ")} `);
      const added = await createPasskey(accepted, bobDevice);
      assert.match(added, /Nothing is signed yet/);
      assert.equal(service.github.attestations().length, 0);
      assert.match(await sign(added, bobDevice), /Signature Recorded/);

      const [attestation] = service.github.attestations();
      assert.equal(attestation.policy, "strict");
      assert.equal(attestation.user_id, "bob");
      const { issued_at, code_id, ...enrolment } = attestation.passkey.enrolment;
      assert.deepEqual(enrolment, { method: "setup_code", issued_by: "alice", issued_by_id: ALICE.id });
      assert.ok(Date.parse(issued_at) && /^[a-f0-9]{16}$/.test(code_id));
      assert.match(await openSigning(BOB), /Signature Already Recorded/);

      const events = service.github.securityLog.map((body) => body.split("\n")[0]);
      assert.deepEqual(events, [
        "@alice added a passkey.", "@bob got a setup code for a passkey from @alice.", "@bob added a passkey.",
      ]);
      assert.ok(service.github.securityLog.every((body) => !body.includes(code)));
    });

    test("standard passkeys, PINs, and removal do not work", async () => {
      const page = await openSigning(ALICE);
      assert.match(await send("/pin/complete", { session_token: token(page), mode: "setup", pin: "123456", pin_confirm: "123456" }, 400), /only with a passkey/);
      await send("/pin/setup", { session_token: token(page) }, 404);
      await send("/passkey/remove", { session_token: token(page) }, 404);

      // A passkey from before strict mode, added with only a GitHub session.
      setStrictMode({ from: "2100-01-01T00:00:00Z" });
      const standard = await service.send("/pin/complete", { session_token: token(await openSigning(ALICE)), mode: "setup", pin: "123456", pin_confirm: "123456" });
      assert.equal(standard.status, 200);
      assert.equal(service.github.attestations()[0].policy, "standard");
      setStrictMode();
      assert.match(await openSigning(ALICE), /name="setup_code"/, "the earlier signature does not count, and a code is needed");
    });

    test("a passkey needs an accepted code", async () => {
      const page = await openSigning(BOB);
      assert.doesNotMatch(page, /data-passkey/);
      const made = bobDevice.create({ challenge: Buffer.from(sha256(`qms-passkey-enrol:v1:${token(page)}`), "hex").toString("base64url") });
      assert.match(await send("/passkey/enrol", { session_token: token(page), credential: made }, 400), /a setup code is needed/);
      assert.equal(await service.store.get(`passkey:strict:v1:acme:qms:gh:${BOB.id}`), null);
    });

    test("a code works once, only for its signer, and not after 72 hours", async () => {
      await setUpAlice();
      const code = await codeForBob();
      assert.match(await enterCode(await openSetup(CAROL), code, 400), /wrong, already used, or older/);

      // Two sessions that both entered the code: only one gets a passkey.
      const [one, two] = [await enterCode(await openSetup(BOB), code), await enterCode(await openSetup(BOB), code)];
      await createPasskey(one, bobDevice);
      assert.match(await createPasskey(two, new Authenticator(BASE_URL), 400), /already used/);
      await enterCode(await openSigning(BOB), code, 400);

      const late = await codeForBob();
      const storeKey = `setup-code:v1:acme:qms:gh:${BOB.id}`;
      const record = JSON.parse((await service.store.get(storeKey))!);
      assert.ok(Math.abs(record.expires_at_epoch - Date.now() / 1000 - 72 * 3600) < 60);
      assert.ok(!JSON.stringify(record).includes(late.replace("-", "")));
      await service.store.put(storeKey, JSON.stringify({ ...record, expires_at_epoch: 1 }), { expirationTtl: 3600 });
      await enterCode(await openSigning(BOB), late, 400);
    });

    test("a new code replaces the earlier one", async () => {
      await setUpAlice();
      const [first, second] = [await codeForBob(), await codeForBob()];
      await enterCode(await openSetup(BOB), first, 400);
      await enterCode(await openSetup(BOB), second);
    });

    test("the first code works once, only for the signer it is listed for", async () => {
      await enterCode(await openSetup(BOB), FIRST_CODE, 400);
      await setUpAlice();
      const page = await openSetup(ALICE);
      await enterCode(page, FIRST_CODE, 400);

      setStrictMode({ first_setup_codes: { bob: sha256("short") } });
      await enterCode(await openSetup(BOB), "short", 400);
    });

    test("pauses after 5 wrong codes", async () => {
      await setUpAlice();
      const code = await codeForBob();
      const page = await openSetup(BOB);
      for (let i = 0; i < 4; i += 1) await enterCode(page, "AAAA-AAAA", 400);
      assert.match(await enterCode(page, "AAAA-AAAA", 400), /Entry is paused/);
      assert.match(await enterCode(page, code, 400), /Entry is paused/);
      assert.match(service.github.securityLog.at(-1)!, /@bob entered a wrong setup code 5 times/);
    });

    test("only issuers create codes for others, and only after an identity check", async () => {
      await setUpAlice();
      const code = await codeForBob();
      await createPasskey(await enterCode(await openSetup(BOB), code), bobDevice);

      const bobPage = await openSetup(BOB);
      assert.doesNotMatch(bobPage, /another person/);
      assert.match(await send("/setup/order", { session_token: token(bobPage), target: "carol", identity_checked: "yes" }, 400), /Choose who/);
      assert.match(await send("/setup/order", { session_token: token(await openSetup(ALICE)), target: "carol" }, 400), /Check who the person is/);

      // Alice is no longer an issuer when she confirms.
      const page = await send("/setup/order", { session_token: token(await openSetup(ALICE)), target: "carol", identity_checked: "yes" });
      setStrictMode({ setup_code_issuers: ["bob"] });
      await send("/setup/issue", { session_token: token(page), credential: aliceDevice.get(optionsOf(page, "get")) }, 404);
    });

    test("an issuer needs their passkey, and each confirmation gives one code", async () => {
      await setUpAlice();
      const page = await send("/setup/order", { session_token: token(await openSetup(ALICE)), target: "bob", identity_checked: "yes" });
      const forged = new Authenticator(BASE_URL).get(optionsOf(page, "get"));
      assert.match(await send("/setup/issue", { session_token: token(page), credential: forged }, 400), /Passkey verification failed/);
      // A confirmation is for one signer.
      const forCarol = await send("/setup/order", { session_token: token(await openSetup(ALICE)), target: "carol", identity_checked: "yes" });
      await send("/setup/issue", { session_token: token(forCarol), credential: aliceDevice.get(optionsOf(page, "get")) }, 400);
      const { fields } = await order({ target: "bob", identity_checked: "yes" });
      assert.match(await send("/setup/issue", fields, 400), /already shown/);
    });

    test("a signer adds another device with a code from the first one", async () => {
      await setUpAlice();
      const code = codeOn((await order({ target: "alice" })).page);
      const phone = new Authenticator(BASE_URL);
      const added = await createPasskey(await enterCode(await openSigning(ALICE), code), phone);
      assert.equal(optionsOf(added, "get").allowCredentials.length, 2);
      await sign(added, phone);
      assert.equal(service.github.attestations()[0].passkey.enrolment.method, "own_passkey");
    });

    test("a lost device stops signing at once", async () => {
      await setUpAlice();
      await createPasskey(await enterCode(await openSetup(BOB), await codeForBob()), bobDevice);
      const page = await openSigning(BOB);
      const code = await codeForBob({ remove_passkeys: "yes" });
      assert.match(await sign(page, bobDevice, 400), /not registered for the signer/);
      assert.equal(service.github.attestations().length, 0);
      assert.ok(service.github.securityLog.some((body) => body.startsWith("@bob can no longer sign with earlier passkeys. @alice removed them.")));
      await createPasskey(await enterCode(await openSetup(BOB), code), new Authenticator(BASE_URL));
    });

    test("signers can prepare before strict mode starts, and it is off without an entry", async () => {
      setStrictMode({ from: "2100-01-01T00:00:00Z" });
      await setUpAlice();
      assert.match(await openSigning(ALICE), /name="pin_confirm"/);
      setStrictMode();
      assert.match(await openSigning(ALICE), /Sign with Passkey/);
      service.github.files[TRUST] = {};
      for (const response of [await service.send(`/setup?repo=${REPO}`), await service.send("/setup/start", { repo: REPO })]) {
        assert.match(await response.text(), /Strict mode is off/);
      }
    });

    test("a signing session does not survive the switch to strict mode", async () => {
      setStrictMode({ from: "2100-01-01T00:00:00Z" });
      const page = await openSigning(ALICE);
      setStrictMode();
      await send("/pin/complete", { session_token: token(page), mode: "setup", pin: "123456", pin_confirm: "123456" }, 400);
      assert.equal(service.github.attestations().length, 0);
    });

    test("needs the account ID in the registry", async () => {
      service.github.files[REGISTRY] = { alice: { full_name: "Alice" } };
      as(ALICE);
      const start = await service.send("/auth/start", { repo: REPO, pr: "7", signer: "alice" });
      const state = new URL(start.headers.get("location")!).searchParams.get("state")!;
      assert.match(await (await service.send(`/auth/callback?code=x&state=${encodeURIComponent(state)}`)).text(), /Missing github_id for @alice/);
      service.github.files[REGISTRY] = { alice: { full_name: "Alice", github_id: 1 } };
      assert.match(await (await service.send(`/auth/callback?code=x&state=${encodeURIComponent(state)}`)).text(), /does not match the github_id/);
    });

    test("asks to renew a passkey in its last 30 days", async () => {
      const setup = await setUpAlice();
      assert.doesNotMatch(await openSigning(ALICE), /Your passkey ends on/);
      const storeKey = `passkey:strict:v1:acme:qms:gh:${ALICE.id}`;
      const record = JSON.parse((await service.store.get(storeKey))!);
      record.credentials[0].expires_at_epoch = Math.floor(Date.now() / 1000) + 86400;
      await service.store.put(storeKey, JSON.stringify(record), { expirationTtl: 86400 });
      assert.match(await openSigning(ALICE), /Your passkey ends on \d{4}-/);
      const code = codeOn((await order({ target: "alice" })).page);
      const options = optionsOf(await enterCode(await openSetup(ALICE), code), "create");
      assert.deepEqual(options.excludeCredentials, [], "the device may replace the passkey");
      assert.ok(setup);
    });
  });
}
