import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, generateKeyPairSync } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { Authenticator } from "./authenticator.ts";
import { BASE_URL, HASH, PLATFORMS, REPO, hiddenField, login } from "./helpers.ts";

// From the signing page to the auditor's check: what the service posts goes
// through the evidence reader of the workflows into a file for the tool.
const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL("../../..", import.meta.url));
const { createEvidence, toEvidenceEntry } = require(join(root, ".github/scripts/signature-evidence.js"));

async function publish() {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const service = await PLATFORMS[0].open({
    PASSKEY_ENABLED: "true", ATTESTATION_SIGNING_KEY: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
  });
  try {
    const { keys } = (await (await service.send("/.well-known/signature-keys.json")).json()) as { keys: object[] };
    const trust = { signing_keys: [{ ...keys[0], valid_from: "1970-01-01T00:00:00Z" }] };
    const device = new Authenticator(BASE_URL);
    const optionsOf = (page: string, kind: string) =>
      JSON.parse(page.match(new RegExp(`data-passkey="${kind}" data-options="([^"]+)"`))![1].replaceAll("&quot;", '"').replaceAll("&#39;", "'"));
    let page = await login(service);
    page = await (await service.send("/passkey/enrol", { session_token: hiddenField(page, "session_token"), credential: device.create(optionsOf(page, "create")) })).text();
    await service.send("/passkey/complete", { session_token: hiddenField(page, "session_token"), credential: device.get(optionsOf(page, "get")) });

    const evidence = createEvidence({ repository: REPO, appIds: ["1"], trust });
    const { comments } = service.github;
    const { signatures } = evidence.collectSignatures({ comments, request: evidence.latestRequest(comments), recordNumber: 7, hashes: [HASH] });
    const file = { source_repository: REPO, part11_target_hash: HASH, signed_attestations: signatures.map(toEvidenceEntry) };
    return { file, trustFile: { repositories: { [REPO]: trust } } };
  } finally {
    await service.close();
  }
}

/** What a forger can do without the service: sign the statement with a passkey made for the purpose. */
function forge(entry: any) {
  delete entry.service_signature;
  const device = new Authenticator(BASE_URL);
  const { assertion } = entry.attestation_payload.passkey;
  const challenge = createHash("sha256").update(assertion.statement).digest("base64url");
  const { clientDataJSON, authenticatorData, signature } = JSON.parse(device.get({ challenge }));
  Object.assign(assertion, {
    client_data_json: clientDataJSON, authenticator_data: authenticatorData, signature,
    public_key: JSON.parse(device.create({ challenge })).publicKey,
  });
}

describe("tools/verify_signed_attestation.mjs", () => {
  const published = publish();

  function check(file: object, trustFile: object) {
    const folder = mkdtempSync(join(tmpdir(), "attestation-"));
    const [evidence, trust] = [join(folder, "signed_attestation.json"), join(folder, "trust.json")];
    writeFileSync(evidence, JSON.stringify(file));
    writeFileSync(trust, JSON.stringify(trustFile));
    const { status, stdout } = spawnSync(process.execPath, [join(root, "tools/verify_signed_attestation.mjs"), evidence, "--trust", trust], { encoding: "utf8" });
    return { status, stdout };
  }

  test("accepts what the service signed and the workflows published", async () => {
    const { file, trustFile } = await published;
    const { status, stdout } = check(file, trustFile);
    assert.match(stdout, /OK +@alice[\s\S]*signed by the signature service[\s\S]*confirmed with a passkey/);
    assert.equal(status, 0);
  });

  test("tells a renamed repository from another one with the same service", async () => {
    const { file, trustFile } = structuredClone(await published);
    file.source_repository = "acme/other";
    const trust = trustFile.repositories[REPO];
    const other = check(file, { repositories: { "acme/other": trust } });
    assert.match(other.stdout, /FAILED[\s\S]*another repository/);
    assert.equal(other.status, 1);
    assert.equal(check(file, { repositories: { "acme/other": { ...trust, former_names: [REPO] } } }).status, 0);
  });

  const tampering: Record<string, [(entry: any, file: any, trust: any) => void, RegExp]> = {
    "a changed summary": [(entry) => { entry.signer_role = "CEO"; }, /signer_role is not the one that was signed/],
    "changed evidence": [(entry) => { entry.attestation_payload.signer_full_name = "Mallory"; }, /not the evidence that was signed/],
    "another record": [(_, file) => { file.part11_target_hash = "f".repeat(64); }, /another record hash/],
    "a removed service signature": [(entry) => { delete entry.service_signature; }, /although the repository had a signing key/],
    "removed evidence": [(entry) => { delete entry.service_signature; delete entry.attestation_payload; }, /although the repository had a signing key/],
    "an old file without a signature": [(entry, _, trust) => { trust.signing_keys = []; delete entry.service_signature; delete entry.attestation_payload; }, /NOT CHECKED/],
    "a forged signature from before the first key": [(entry, _, trust) => { trust.signing_keys[0].valid_from = "2999-01-01T00:00:00Z"; forge(entry); }, /NOT CHECKED/],
    "a forged signature of a repository without keys": [(entry, _, trust) => { trust.signing_keys = []; forge(entry); }, /NOT CHECKED/],
    "an unknown key": [(_, __, trust) => { trust.signing_keys = []; }, /no valid signature/],
    "a changed statement": [(entry) => { entry.attestation_payload.passkey.assertion.statement += " "; }, /device signed another statement/],
    "a changed device signature": [(entry) => { const a = entry.attestation_payload.passkey.assertion; a.authenticator_data = a.client_data_json; }, /passkey/],
    "no signatures": [(_, file) => { file.signed_attestations = []; }, /no signatures/],
  };
  for (const [name, [tamper, message]] of Object.entries(tampering)) {
    test(`reports ${name}`, async () => {
      const { file, trustFile } = structuredClone(await published);
      tamper(file.signed_attestations[0], file, trustFile.repositories[REPO]);
      const { status, stdout } = check(file, trustFile);
      assert.match(stdout, message);
      assert.equal(status, 1);
    });
  }
});
