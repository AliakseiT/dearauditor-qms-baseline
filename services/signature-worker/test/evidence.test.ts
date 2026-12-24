import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, verify } from "node:crypto";
import { createRequire } from "node:module";
import { afterEach, beforeEach, describe, test } from "node:test";
import { EvidenceReader, type IssueComment, type RepositoryTrust, type SignerProfile } from "../src/evidence.ts";
import { HASH, PLATFORMS, REGISTRY, REPO, TRUST, hiddenField, login, makeVars, sha256, type Service } from "./helpers.ts";

const require = createRequire(import.meta.url);
const scripts = "../../../.github/scripts";
const { ACCEPTED, REJECTED } = require(`${scripts}/signature-cases.js`) as Record<string, Case[]>;
const { APP_ID } = require(`${scripts}/signature-fixtures.js`) as { APP_ID: string };

interface Case {
  name: string;
  comments: IssueComment[];
  trust?: RepositoryTrust;
  accounts?: Record<string, number>;
}

describe("the service and the workflows accept the same attestations", () => {
  async function signers({ comments, trust = {}, accounts = {} }: Case): Promise<string[]> {
    const registry: Record<string, SignerProfile> = Object.fromEntries(
      Object.entries(accounts).map(([name, github_id]) => [name, { github_id }])
    );
    const reader = await EvidenceReader.open({ repository: REPO, appId: APP_ID, botLogins: "", trust, registry });
    return [...(await reader.signatures(comments, await reader.latestRequest(comments), 7)).keys()];
  }
  for (const example of ACCEPTED) test(`accepts ${example.name}`, async () => assert.deepEqual(await signers(example), ["alice"]));
  for (const example of REJECTED) test(`rejects ${example.name}`, async () => assert.deepEqual(await signers(example), []));
});

function newKey() {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const kid = createHash("sha256").update(publicKey.export({ type: "spki", format: "der" })).digest("base64url");
  const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  return { pem, publicKey, kid, entry: { kid, public_key_pem: publicKey.export({ type: "spki", format: "pem" }).toString(), valid_from: "1970-01-01T00:00:00Z" } };
}

const trustFile = (...signing_keys: object[]) => ({ schema_version: 1, repositories: { [REPO.toUpperCase()]: { signing_keys } } });

for (const { name, open } of PLATFORMS.filter((platform) => /memory|files|Workers/i.test(platform.name) && !platform.skip)) {
  describe(`Signed attestations: ${name}`, () => {
    const key = newKey();
    let service: Service;
    // A key in one line with "\n", as an env file holds it.
    const start = async (pem = key.pem.replaceAll("\n", "\\n")) => { service = await open({ ATTESTATION_SIGNING_KEY: pem }); };
    afterEach(() => service.close());

    async function sign(): Promise<Response> {
      const page = await login(service);
      return service.send("/pin/complete", { session_token: hiddenField(page, "session_token"), mode: "setup", pin: "123456", pin_confirm: "123456" });
    }
    const signPage = () => service.send(`/sign?repo=${REPO}&pr=7&signer=alice`);

    test("signs exactly the content that people see, with the published key", async () => {
      await start();
      service.github.files[TRUST] = trustFile(key.entry);
      assert.equal((await sign()).status, 200);
      const body = service.github.comments.at(-1)!.body;
      const [header, payload, signature] = body.match(/<!-- SIGNATURE_JWS_V1\n([\w.-]+)\n-->$/)![1].split(".");
      assert.deepEqual(JSON.parse(Buffer.from(header, "base64url").toString()), { alg: "ES256", typ: "qms-attestation+jws", kid: key.kid });
      assert.equal(Buffer.from(payload, "base64url").toString(), body.match(/```json\n([\s\S]*?)\n```/)![1]);
      assert.ok(verify("sha256", Buffer.from(`${header}.${payload}`), { key: key.publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url")));
      assert.match(await login(service), /Signature Already Recorded/);

      const published = await (await service.send("/.well-known/signature-keys.json")).json() as { keys: object[] };
      const { valid_from, ...publicPart } = key.entry;
      assert.deepEqual(published.keys, [publicPart]);
    });

    test("refuses to sign without a listed key, before anyone enters a PIN", async () => {
      await start("");
      assert.deepEqual(await (await service.send("/.well-known/signature-keys.json")).json(), { keys: [] });
      assert.equal((await signPage()).status, 200, "no key is needed until one is listed");
      service.github.files[TRUST] = trustFile(key.entry);
      assert.match(await (await signPage()).text(), /not a current signing key/);
      service.github.files[TRUST] = trustFile({ ...key.entry, valid_until: "2020-01-01T00:00:00Z" });
      assert.match(await (await signPage()).text(), /not a current signing key/);
    });

    test("refuses a malformed key and does not show it", async () => {
      await start("-----BEGIN PRIVATE KEY-----\nc2VjcmV0\n-----END PRIVATE KEY-----");
      const page = await (await signPage()).text();
      assert.match(page, /ATTESTATION_SIGNING_KEY is not a P-256 private key/);
      assert.doesNotMatch(page, /c2VjcmV0/);
    });

    test("stops when the trust file or the registry cannot be read", async () => {
      await start();
      for (const file of [TRUST, REGISTRY]) {
        const before = service.github.files[file];
        service.github.files[file] = new Error("GitHub is down");
        assert.match(await (await signPage()).text(), /GitHub is down/);
        service.github.files[file] = before;
      }
      service.github.files[TRUST] = trustFile({ ...key.entry, kid: "x" });
      assert.match(await (await signPage()).text(), /signing key 1 is not valid/);
    });
  });
}

describe("Pages", () => {
  test("show what is signed, cannot be framed or cached, and need no inline script", async () => {
    const service = await PLATFORMS[0].open({ PASSKEY_ENABLED: "true" });
    try {
      const responses = [await service.send(`/sign?repo=${REPO}&pr=7&signer=alice`), await service.send("/nothing-here")];
      const setup = await login(service);
      assert.match(setup, /You are signing<\/div><div class="v">Change &lt;the&gt; SOP/);
      assert.ok(setup.includes(HASH));
      responses.push(await service.send("/pin/complete", { session_token: hiddenField(setup, "session_token"), mode: "setup", pin: "1", pin_confirm: "1" }));
      for (const response of responses) {
        const policy = response.headers.get("content-security-policy")!;
        assert.match(policy, /frame-ancestors 'none'/);
        assert.match(policy, /script-src 'self'/);
        assert.equal(response.headers.get("cache-control"), "no-store");
        assert.doesNotMatch(await response.text(), /<script>|javascript:|\son[a-z]+=/);
      }
      const script = await service.send("/assets/page.js");
      assert.match(script.headers.get("content-type")!, /^text\/javascript/);
      new Function(await script.text());
    } finally {
      await service.close();
    }
  });
});

describe("The record is checked on GitHub", () => {
  let service: Service;
  beforeEach(async () => { service = await PLATFORMS[0].open(); });
  afterEach(() => service.close());
  const signPage = async () => {
    const response = await service.send(`/sign?repo=${REPO}&pr=7&signer=alice`);
    return { status: response.status, text: await response.text() };
  };

  test("shows the title of the record", async () => {
    assert.match((await signPage()).text, /Change &lt;the&gt; SOP/);
  });

  test("refuses a pull request that is not merged, or a hash of something else", async () => {
    const pull = service.github.replies["/pulls/7"] as object;
    for (const change of [{ merged: false }, { merge_commit_sha: "d".repeat(40) }]) {
      service.github.replies["/pulls/7"] = { ...pull, ...change };
      const page = await signPage();
      assert.equal(page.status, 409);
      assert.match(page.text, /out of date/);
    }
  });

  test("refuses a record that changed while the signer was signing", async () => {
    const page = await login(service);
    (service.github.replies["/pulls/7"] as { merge_commit_sha: string }).merge_commit_sha = "d".repeat(40);
    const done = await service.send("/pin/complete", { session_token: hiddenField(page, "session_token"), mode: "setup", pin: "123456", pin_confirm: "123456" });
    assert.equal(done.status, 409);
    assert.equal(service.github.attestations().length, 0);
  });

  test("refuses another account that took over the login", async () => {
    service.github.oauthUser = { login: "alice", id: 666 };
    const start = await service.send("/auth/start", { repo: REPO, pr: "7", signer: "alice" });
    const state = new URL(start.headers.get("location")!).searchParams.get("state")!;
    const response = await service.send(`/auth/callback?code=x&state=${encodeURIComponent(state)}`);
    assert.equal(response.status, 403);
    assert.match(await response.text(), /does not match the github_id/);
  });

  test("checks the text of a training issue", async () => {
    const body = "- [x] SOP-001";
    service.github.replies["/issues/7"] = { title: "Training", body };
    service.github.addRequest({ record_type: "issue", hash_scope: "training_issue_content", hash: sha256(`${REPO}:training_issue:7:${sha256(body)}`) });
    assert.equal((await signPage()).status, 200);
    service.github.replies["/issues/7"] = { title: "Training", body: "- [x] SOP-002" };
    assert.equal((await signPage()).status, 409);
  });

  test("checks the files of a release", async () => {
    const tag = "QMS-2026-01-01-R001";
    const assets = [{ name: "qms_release_manifest.json", digest: `sha256:${"1".repeat(64)}` }, { name: "qms_release_snapshot.tgz", digest: `sha256:${"2".repeat(64)}` }];
    const release = { id: 42, name: "Release", html_url: `https://github.com/${REPO}/releases/tag/${tag}`, assets };
    service.github.replies[`/releases/tags/${tag}`] = release;
    service.github.replies[`/commits/${tag}`] = { sha: "e".repeat(40) };
    // Computed for these values with the Python code of workflow 2.7.
    const hash = "f595ebfb02ea51eeb2433e6be63e3fd2acc0c389f2fbf0b170a09dd3b85ec026";
    service.github.addRequest({ record_type: "issue", hash_scope: "qms_release_package", release_tag: tag, hash });
    assert.equal((await signPage()).status, 200);
    release.assets = [assets[0], { ...assets[1], digest: `sha256:${"3".repeat(64)}` }];
    assert.equal((await signPage()).status, 409);
  });

  test("refuses a record type it cannot check", async () => {
    service.github.addRequest({ record_type: "issue", hash_scope: "something_else" });
    assert.match((await signPage()).text, /Cannot check a record/);
  });
});
