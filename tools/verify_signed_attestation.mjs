#!/usr/bin/env node
// Checks the signatures in a published signed_attestation.json, offline.
//
// Usage: node tools/verify_signed_attestation.mjs <signed_attestation.json> [--trust <signature_trust.json>]
//
// The public keys come from matrices/signature_trust.json of this checkout, not
// from the file under test. Exit code: 0 if every
// signature was checked and is valid, 1 if not.
import { createHash, createPublicKey, verify } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual, parseArgs } from "node:util";

const require = createRequire(import.meta.url);
const { ATTESTATION_TYPE, isStrictSignature, readSigningKeys, readStrictSince, signingKeyAt, verifyJws } = require("../.github/scripts/signature-evidence.js");

const digest = (data) => createHash("sha256").update(data).digest();
const bytes = (value) => Buffer.from(String(value), "base64url");

/** Problems with one entry of `signed_attestations`, whether the service signed it, and what else was found. */
function checkEntry(entry, file, repositoryNames, signingKeys, strictSince) {
  const problems = [];
  const details = [];
  let isSigned = false;
  const payload = entry.attestation_payload || {};
  const time = Date.parse(entry.timestamp);
  if (entry.service_signature) {
    const signed = verifyJws(entry.service_signature.jws, ATTESTATION_TYPE, (kid) => signingKeyAt(signingKeys, kid, time));
    if (!signed) problems.push("no valid signature of the signature service with a trusted key");
    else if (!isDeepStrictEqual(JSON.parse(signed.text), payload)) problems.push("the evidence shown is not the evidence that was signed");
    else {
      isSigned = true;
      details.push(`signed by the signature service, key ${signed.signingKey.kid}`);
    }
  } else if (signingKeys.some((key) => !(time < key.from))) {
    problems.push("no signature of the signature service, although the repository had a signing key");
  }
  if (!(time < strictSince) && !isStrictSignature(payload)) problems.push("not made in strict mode, although the repository required it");
  // Files from before the first signing key do not have the complete evidence.
  if (!entry.attestation_payload) return { problems, isSigned, details };

  for (const field of ["user_id", "actor_id", "signer_role", "meaning_of_signature", "timestamp", "attestation_id"]) {
    if (String(entry[field]) !== String(payload[field])) problems.push(`${field} is not the one that was signed`);
  }
  if (String(payload.target_hash).toLowerCase() !== String(file.part11_target_hash).toLowerCase()) problems.push("the signature is for another record hash");
  if (!repositoryNames.includes(String(payload.repository).toLowerCase())) problems.push("the signature is for another repository");

  const assertion = payload.passkey?.assertion;
  if (assertion) {
    const problem = checkPasskey(assertion, payload);
    if (problem) problems.push(`passkey: ${problem}`);
    else if (isSigned) details.push("confirmed with a passkey on the signer's device");
    // The passkey's public key is part of the file. Only the service vouches for whose it is.
    else details.push("signed with a passkey, but nothing shows whose passkey it is");
  }
  return { problems, isSigned, details };
}

function checkPasskey(assertion, payload) {
  try {
    const statement = JSON.parse(assertion.statement);
    for (const field of ["repository", "record_type", "record_number", "target_hash", "target_hash_scope", "meaning_of_signature", "signer_role", "user_id", "actor_id"]) {
      if (statement[field] !== payload[field]) return `the device signed another ${field}`;
    }
    const clientData = bytes(assertion.client_data_json);
    const { type, challenge } = JSON.parse(clientData);
    if (type !== "webauthn.get" || challenge !== digest(assertion.statement).toString("base64url")) return "the device signed another statement";
    const authenticatorData = bytes(assertion.authenticator_data);
    const USER_VERIFIED = 0x04;
    if (!(authenticatorData[32] & USER_VERIFIED)) return "the device did not verify its user";
    const key = createPublicKey({ key: bytes(assertion.public_key), format: "der", type: "spki" });
    const valid = verify("sha256", Buffer.concat([authenticatorData, digest(clientData)]), key, bytes(assertion.signature));
    return valid ? "" : "the device signature is not valid";
  } catch {
    return "the evidence is malformed";
  }
}

function main() {
  const { values, positionals } = parseArgs({ options: { trust: { type: "string" } }, allowPositionals: true });
  if (positionals.length !== 1) {
    console.error("Usage: node tools/verify_signed_attestation.mjs <signed_attestation.json> [--trust <signature_trust.json>]");
    return 2;
  }
  const file = JSON.parse(readFileSync(positionals[0], "utf8"));
  const trustFile = values.trust || fileURLToPath(new URL("../matrices/signature_trust.json", import.meta.url));
  const repository = String(file.source_repository || "").toLowerCase();
  const entries = Object.entries(JSON.parse(readFileSync(trustFile, "utf8")).repositories || {});
  const trust = entries.find(([name]) => name.toLowerCase() === repository)?.[1] || {};
  const signingKeys = readSigningKeys(trust.signing_keys);
  const strictSince = readStrictSince(trust, signingKeys);
  const repositoryNames = [repository, ...(trust.former_names || []).map((name) => name.toLowerCase())];

  const signatures = file.signed_attestations || [];
  let failed = signatures.length === 0;
  console.log(`${file.source_repository}, record hash ${file.part11_target_hash}`);
  if (failed) console.log("FAILED  the file contains no signatures");
  for (const entry of signatures) {
    const { problems, isSigned, details } = checkEntry(entry, file, repositoryNames, signingKeys, strictSince);
    const result = problems.length > 0 ? "FAILED" : isSigned ? "OK" : "NOT CHECKED";
    failed ||= result !== "OK";
    console.log(`${result}  @${entry.user_id}, ${entry.signer_role}, ${entry.timestamp}`);
    if (result === "NOT CHECKED") details.push("the file has no signature of the signature service. The attestation comment on GitHub is the evidence");
    for (const line of [...problems, ...details]) console.log(`    ${line}`);
  }
  return failed ? 1 : 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = main();
