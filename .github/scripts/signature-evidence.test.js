'use strict';

// Run: node --test '.github/scripts/*.test.js'
const assert = require('node:assert/strict');
const { describe, test } = require('node:test');
const { ACCEPTED, REJECTED } = require('./signature-cases.js');
const { createEvidence, sha256, toEvidenceEntry } = require('./signature-evidence.js');
const { APP_ID, REPO, attestation, mergedPr, request, signingKey } = require('./signature-fixtures.js');

const PR = mergedPr();

const stranger = { user: { login: 'mallory', type: 'User' }, performed_via_github_app: null };

function collect(comments, { pr = PR, trust, accounts } = {}) {
  const evidence = createEvidence({ repository: REPO, appIds: [APP_ID], trust, accounts });
  const latest = evidence.latestRequest(comments);
  if (!latest) return null;
  const result = evidence.collectSignatures({
    comments, request: latest, recordNumber: pr.number, hashes: evidence.pullRequestHashes(pr),
  });
  return { ...result, logins: result.signatures.map((s) => s.login) };
}

describe('genuine evidence', () => {
  for (const { name, comments, trust, accounts } of ACCEPTED) {
    test(name, () => assert.deepEqual(collect(comments, { trust, accounts }).logins, ['alice']));
  }

  test('publishes the evidence as it was signed', () => {
    const key = signingKey();
    const { signatures } = collect([request(), attestation({ auth_method: 'PIN' }, {}, key)], { trust: { signing_keys: [key.entry] } });
    const entry = toEvidenceEntry(signatures[0]);
    assert.equal(entry.attestation_payload.actor_id, 4242);
    assert.equal(entry.auth_method, 'PIN');
    assert.equal(entry.service_signature.kid, key.kid);
    assert.deepEqual(JSON.parse(Buffer.from(entry.service_signature.jws.split('.')[1], 'base64url')), entry.attestation_payload);
  });

  test('accepts signatures posted by the app, by numeric ID or client ID', () => {
    const comments = [request(), attestation({ user_id: 'Alice' }), attestation({ user_id: 'bob', signer_role: 'Management Representative' })];
    assert.deepEqual(collect(comments).logins, ['alice', 'bob']);
    assert.equal(collect(comments).complete, true);
    const byClientId = createEvidence({ repository: REPO, appIds: ['Iv23test'] });
    assert.ok(byClientId.isTrusted(comments[1]));
  });

  test('is incomplete until every required signature is present', () => {
    assert.equal(collect([request(), attestation()]).complete, false);
    assert.equal(collect([request(), attestation(), attestation()]).complete, false, 'a repost is not a second signature');
  });

  test('accepts the repository under its former name', () => {
    const old = { repository: 'acme/old', target_hash: sha256(`acme/old:${PR.merge_commit_sha}`) };
    const comments = [request({ hash: old.target_hash }), attestation(old)];
    assert.deepEqual(collect(comments).logins, []);
    assert.deepEqual(collect(comments, { trust: { former_names: ['acme/old'] } }).logins, ['alice']);
  });
});

describe('evidence that must be rejected', () => {
  for (const { name, comments, trust, accounts, reason } of REJECTED) {
    test(name, () => {
      const result = collect(comments, { trust, accounts });
      assert.deepEqual(result.logins, []);
      assert.match(result.rejected[0].reason, reason);
    });
  }

  test('all evidence while a listed key is malformed', () => {
    const { entry } = signingKey();
    for (const broken of [{ ...entry, kid: 'x' }, { ...entry, public_key_pem: 'x' }, { ...entry, valid_from: '' }, { ...entry, valid_until: entry.valid_from }]) {
      assert.throws(() => collect([request()], { trust: { signing_keys: [broken] } }), /signing key 1 is not valid/);
    }
  });

  test('a request by a stranger, even when it is the latest', () => {
    assert.equal(collect([request({}, stranger)]), null);
    const forged = request({ required_signatures: '1' }, stranger);
    assert.equal(collect([request(), forged, attestation()]).complete, false);
  });

  test('an edited request, also when an older one is intact', () => {
    const older = request();
    const edited = request({ required_signatures: '1' }, { updated_at: '2026-02-01T00:00:00Z' });
    assert.equal(collect([edited, attestation()]), null);
    assert.equal(collect([older, edited, attestation()]), null);
    const trust = { pinned_comments: { [edited.id]: sha256(edited.body) } };
    assert.deepEqual(collect([edited, attestation()], { trust }).logins, ['alice'], 'pinned history still counts');
  });

  test('a request whose hash is not the hash of the record', () => {
    const hash = 'e'.repeat(64);
    assert.match(collect([request({ hash }), attestation({ target_hash: hash })]).rejected[0].reason, /current record/);
  });

  test('signatures on a PR that is not merged', () => {
    assert.deepEqual(collect([request(), attestation()], { pr: mergedPr({ merged: false, merged_at: null }) }).logins, []);
  });
});

describe('pinned comments', () => {
  const old = attestation({}, { id: 77, user: { login: 'alice', type: 'User' }, performed_via_github_app: null });
  const trust = { pinned_comments: { 77: sha256(old.body) } };

  test('count although the app did not post them', () => {
    assert.deepEqual(collect([request(), old], { trust }).logins, ['alice']);
  });
  test('stop counting when their text changes', () => {
    assert.deepEqual(collect([request(), { ...old, body: `${old.body} ` }], { trust }).logins, []);
  });
});

test('refuses to run without an app ID', () => {
  assert.throws(() => createEvidence({ repository: REPO, appIds: ['', undefined] }), /QMS_BOT_APP_ID/);
});
