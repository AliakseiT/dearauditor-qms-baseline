'use strict';

// Attestations that must be accepted or rejected. The evidence reader of the
// workflows and the signature service both run these cases, so that a signature
// the service calls "recorded" is always one that the workflows count.
//
// Each case is about PR 7 of acme/qms and one signature by alice.
const crypto = require('node:crypto');
const { MEANING, REPO, attestation, comment, request, signingKey } = require('./signature-fixtures.js');

const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex');
const EDITED = { updated_at: '2030-01-01T00:00:00Z' };
const STRANGER = { user: { login: 'mallory', type: 'User' }, performed_via_github_app: null };
const key = signingKey();
const otherKey = signingKey();
const trust = { signing_keys: [key.entry] };
const signed = (payload, overrides, header) => attestation(payload, overrides, key, header);

const strictTrust = { ...trust, strict_mode: { from: '2025-12-01T00:00:00Z' } };
const accounts = { alice: 4242 };
const STRICT = { policy: 'strict', passkey: { user_verified: true } };

const FORMER_APP = { user: { login: 'old-bot[bot]', type: 'Bot' }, performed_via_github_app: { id: 99, client_id: 'Iv23old' } };
const formerApp = (valid_until) => ({ former_apps: [{ app_id: 99, valid_until }] });

const pinned = attestation({}, STRANGER);
const unsignedWithNewText = signed().body.replace('Alice Example', 'Mallory');
const swapped = signed();

const ACCEPTED = {
  'a signature posted by the app': { comments: [attestation()] },
  'the matching account ID': { comments: [attestation()], accounts: { alice: 4242 } },
  'a pinned comment by a person': { comments: [pinned], trust: { pinned_comments: { [pinned.id]: sha256(pinned.body) } } },
  'an attestation signed by the service': { comments: [signed()], trust },
  'an unsigned attestation from before the first key': { comments: [attestation()], trust: { signing_keys: [signingKey('2027-01-01T00:00:00Z').entry] } },
  'a signed attestation while no key is listed': { comments: [signed()] },
  'a key that ended after the signature': { comments: [signed()], trust: { signing_keys: [{ ...key.entry, valid_until: '2029-01-01T00:00:00Z' }] } },
  'a comment by the former app from its time': { comments: [attestation({}, FORMER_APP)], trust: formerApp('2027-01-01T00:00:00Z') },
  'a strict signature in strict mode': { comments: [signed(STRICT)], trust: strictTrust, accounts },
  'a standard signature from before strict mode': { comments: [signed()], trust: { ...trust, strict_mode: { from: '2027-01-01T00:00:00Z' } } },
  'a pinned comment in strict mode': { comments: [pinned], trust: { ...strictTrust, pinned_comments: { [pinned.id]: sha256(pinned.body) } } },
  // The signed content counts, not the text that is shown.
  'signed content next to other text': { comments: [comment(unsignedWithNewText)], trust },
};

const REJECTED = {
  'a comment by a stranger': { comments: [attestation({}, STRANGER)], reason: /not posted by the QMS GitHub App/ },
  'a comment by another app': {
    comments: [attestation({}, { user: { login: 'github-actions[bot]', type: 'Bot' }, performed_via_github_app: { id: 15368, slug: 'github-actions' } })],
    reason: /not posted by/,
  },
  'a comment by the former app after its time': { comments: [attestation({}, FORMER_APP)], trust: formerApp('2025-12-31T00:00:00Z'), reason: /not posted by/ },
  'a person acting through the former app': {
    comments: [attestation({}, { ...FORMER_APP, user: { login: 'mallory', type: 'User' } })], trust: formerApp('2027-01-01T00:00:00Z'), reason: /not posted by/,
  },
  'a person acting through the app': { comments: [attestation({}, { user: { login: 'mallory', type: 'User' } })], reason: /not posted by/ },
  'an edited comment': { comments: [attestation({}, EDITED)], reason: /edited after posting/ },
  'a pinned comment that was changed': { comments: [pinned], trust: { pinned_comments: { [pinned.id]: sha256('other') } }, reason: /not posted by/ },
  'a hash other than requested': { comments: [attestation({ target_hash: 'f'.repeat(64) })], reason: /different hash/ },
  'another record': { comments: [attestation({ record_number: 8 })], reason: /another record/ },
  'another repository': { comments: [attestation({ repository: 'acme/other' })], reason: /another repository/ },
  'another meaning': { comments: [attestation({ meaning_of_signature: 'Reviewed' })], reason: /different meaning/ },
  'a signer who was not asked': { comments: [attestation({ user_id: 'carol' })], reason: /not requested/ },
  'a signer in another role': { comments: [attestation({ signer_role: 'Management Representative' })], reason: /not requested/ },
  'another account with the same login': { comments: [attestation({ actor_id: 666 })], accounts: { alice: 4242 }, reason: /signer registry/ },
  'broken JSON': { comments: [comment('<!-- SIGNATURE_ATTESTATION_V1 -->\n```json\n{oops\n```')], reason: /no readable/ },
  'an unsigned attestation once a key is listed': { comments: [attestation()], trust, reason: /has no signature/ },
  'a signature with an unlisted key': { comments: [attestation({}, {}, otherKey)], trust, reason: /no valid signature/ },
  'an unlisted key that claims a listed ID': { comments: [attestation({}, {}, otherKey, { kid: key.kid })], trust, reason: /no valid signature/ },
  'a signature for another purpose': { comments: [signed({}, {}, { typ: 'qms-request+jws' })], trust, reason: /no valid signature/ },
  'another algorithm': { comments: [signed({}, {}, { alg: 'none' })], trust, reason: /no valid signature/ },
  'signed content that was changed': {
    comments: [comment(swapped.body.replace(/\n([\w-]+)\.(\w)/, (_, header, first) => `\n${header}.${first === 'e' ? 'f' : 'e'}`))], trust, reason: /no valid signature/,
  },
  'signed content of another record': { comments: [signed({ record_number: 8 })], trust, reason: /another record/ },
  'a standard signature in strict mode': { comments: [signed()], trust: strictTrust, accounts, reason: /not made in strict mode/ },
  'a strict signature without a passkey': { comments: [signed({ policy: 'strict', pin_verified: true })], trust: strictTrust, accounts, reason: /not made in strict mode/ },
  'a strict signature by an account that is not registered': { comments: [signed(STRICT)], trust: strictTrust, reason: /no github_id/ },
  'an unsigned claim of strict mode': { comments: [attestation(STRICT)], trust: strictTrust, accounts, reason: /has no signature/ },
  'a key that ended before the signature': {
    comments: [signed()], trust: { signing_keys: [{ ...key.entry, valid_until: '2025-12-15T00:00:00Z' }] }, reason: /no valid signature/,
  },
};

const withRequest = (cases) => Object.entries(cases).map(([name, { comments, ...rest }]) => ({
  name, trust: undefined, accounts: undefined, ...rest, comments: [request({ meaning: MEANING }), ...comments], repository: REPO,
}));

module.exports = { ACCEPTED: withRequest(ACCEPTED), REJECTED: withRequest(REJECTED) };
