'use strict';

// Run: node --test '.github/scripts/*.test.js'
const assert = require('node:assert/strict');
const { describe, test } = require('node:test');
const { createEvidence, sha256 } = require('./signature-evidence.js');
const { APP_ID, MEANING, REPO, attestation, comment, mergedPr, request } = require('./signature-fixtures.js');

const PR = mergedPr();

function collect(comments, { pr = PR, trust } = {}) {
  const evidence = createEvidence({ repository: REPO, appIds: [APP_ID], trust });
  const latest = evidence.latestRequest(comments);
  if (!latest) return null;
  const result = evidence.collectSignatures({
    comments, request: latest, recordNumber: pr.number, hashes: evidence.pullRequestHashes(pr),
  });
  return { ...result, logins: result.signatures.map((s) => s.login) };
}

describe('genuine evidence', () => {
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
  const stranger = { user: { login: 'mallory', type: 'User' }, performed_via_github_app: null };
  const cases = {
    'a comment by a stranger': [attestation({}, stranger), /not posted by the QMS GitHub App/],
    'a comment by another app': [attestation({}, { performed_via_github_app: { id: 15368, slug: 'github-actions' } }), /not posted by/],
    'a person acting through the app': [attestation({}, { user: { login: 'mallory', type: 'User' } }), /not posted by/],
    'an edited comment': [attestation({}, { updated_at: '2026-01-02T00:00:00Z' }), /edited after posting/],
    'a hash other than requested': [attestation({ target_hash: 'f'.repeat(64) }), /different hash/],
    'another record': [attestation({ record_number: 8 }), /another record/],
    'another repository': [attestation({ repository: 'acme/other' }), /another repository/],
    'another meaning': [attestation({ meaning_of_signature: 'Reviewed' }), /different meaning/],
    'a signer who was not asked': [attestation({ user_id: 'carol' }), /not requested/],
    'a signer in another role': [attestation({ signer_role: 'Management Representative' }), /not requested/],
    'broken JSON': [comment('<!-- SIGNATURE_ATTESTATION_V1 -->\n```json\n{oops\n```'), /no readable/],
  };
  for (const [name, [bad, reason]] of Object.entries(cases)) {
    test(name, () => {
      const result = collect([request(), bad]);
      assert.deepEqual(result.logins, []);
      assert.match(result.rejected[0].reason, reason);
    });
  }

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
