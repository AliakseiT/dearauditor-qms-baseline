'use strict';

// Comments and records shared by the signature tests.
const crypto = require('node:crypto');

const REPO = 'acme/qms';
const APP_ID = '4711';
const MERGE_SHA = 'c'.repeat(40);
const MEANING = 'Approved Quality Record';
const HASH = crypto.createHash('sha256').update(`${REPO}:${MERGE_SHA}`).digest('hex');
let nextId = 1000;

/** A signing key of the service, with its entry for the trust file. */
function signingKey(validFrom = '2025-12-01T00:00:00Z', validUntil) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const kid = crypto.createHash('sha256').update(publicKey.export({ type: 'spki', format: 'der' })).digest('base64url');
  return {
    kid, privateKey,
    entry: { kid, public_key_pem: publicKey.export({ type: 'spki', format: 'pem' }), valid_from: validFrom, ...(validUntil && { valid_until: validUntil }) },
  };
}

function jws({ kid, privateKey }, text, header = {}) {
  const encode = (value) => Buffer.from(value).toString('base64url');
  const input = `${encode(JSON.stringify({ alg: 'ES256', typ: 'qms-attestation+jws', kid, ...header }))}.${encode(text)}`;
  return `${input}.${crypto.sign('sha256', Buffer.from(input), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`;
}

function comment(body, overrides = {}) {
  const id = nextId++;
  const time = new Date(Date.UTC(2026, 0, 1) + id * 1000).toISOString();
  return {
    id, body, created_at: time, updated_at: time,
    html_url: `https://github.com/${REPO}/issues/7#issuecomment-${id}`,
    user: { login: 'acme-qms-bot[bot]', type: 'Bot' },
    performed_via_github_app: { id: Number(APP_ID), slug: 'acme-qms-bot', client_id: 'Iv23test' },
    ...overrides,
  };
}

function request(context = {}, overrides = {}, marker = '') {
  return comment([
    ...(marker ? [marker] : []),
    '<!-- signature-native-signature-request -->',
    '<!-- SIGNATURE_REQUEST_CONTEXT_V1',
    JSON.stringify({
      version: 1, hash: HASH, hash_scope: 'pr_merge_state', record_type: 'pull_request',
      meaning: MEANING, required_signatures: '2',
      signers: [
        { signer: 'alice', role: 'Quality Assurance Lead', signature_index: '1' },
        { signer: 'bob', role: 'Management Representative', signature_index: '2' },
      ],
      ...context,
    }),
    '-->',
  ].join('\n'), overrides);
}

/** An attestation comment, signed by the service if `key` is given. */
function attestation(payload = {}, overrides = {}, key = null, header = {}) {
  const text = JSON.stringify({
    repository: REPO, record_number: 7, target_hash: HASH, meaning_of_signature: MEANING,
    signer_role: 'Quality Assurance Lead', signer_full_name: 'Alice Example', user_id: 'alice', actor_id: 4242,
    timestamp: '2026-01-01T00:00:00Z', attestation_id: 'ab'.repeat(16), ...payload,
  }, null, 2);
  const signature = key ? `\n<!-- SIGNATURE_JWS_V1\n${jws(key, text, header)}\n-->` : '';
  return comment(`<!-- SIGNATURE_ATTESTATION_V1 -->\n\`\`\`json\n${text}\n\`\`\`${signature}`, overrides);
}

function mergedPr(overrides = {}) {
  return {
    number: 7, title: 'Change', html_url: `https://github.com/${REPO}/pull/7`, state: 'closed',
    merged: true, merged_at: '2026-01-01T00:00:00Z', merge_commit_sha: MERGE_SHA,
    user: { login: 'alice', type: 'User' }, head: { sha: 'd'.repeat(40) }, requested_reviewers: [{ login: 'bob' }], labels: [],
    body: `**Meaning of Signature:** ${MEANING}\n**Signer Roles:** Quality Assurance Lead; Management Representative\n**Required Signatures:** 2`,
    ...overrides,
  };
}

module.exports = { APP_ID, HASH, MEANING, MERGE_SHA, REPO, attestation, comment, jws, mergedPr, request, signingKey };
