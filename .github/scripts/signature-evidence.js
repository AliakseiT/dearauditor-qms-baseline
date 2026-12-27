'use strict';

// Shared signature evidence reader for workflows 2.x and 3.x.
//
// Signature requests, attestations, and completion notices are PR and issue
// comments. A comment is evidence only if the QMS GitHub App posted it and nobody
// edited it since, so every workflow reads them through this module instead of
// searching comment bodies on its own. Workflows never edit such a comment
// either: a changed request is a new comment.
//
// Once a repository lists a signing key of the signature service in its trust
// file, an attestation also needs a valid signature with that key.
// With `strict_mode` in that file, only signatures made in strict mode count from
// its date on. services/signature-worker/src/evidence.ts applies the same rules. The cases
// in signature-cases.js test both.
//
// Unit-tested in signature-evidence.test.js. Pure JS, no dependencies.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { parseSignatureRequestContext, parseStructuredContext } = require('./signature-request-context.js');

const REQUEST_MARKERS = [
  '<!-- signature-native-signature-request -->',
  '<!-- part11-native-signature-request -->',
  '<!-- signature-request -->',
  '<!-- part11-signature-request -->',
];
const ATTESTATION_MARKERS = [
  '<!-- SIGNATURE_ATTESTATION_V1 -->',
  '<!-- PART11_ATTESTATION_V1 -->',
  '<!-- signature-native-attestation -->',
  '<!-- part11-native-attestation -->',
];
const TRUST_FILE = 'matrices/signature_trust.json';
const REGISTRY_FILE = 'matrices/signer_registry.json';
const ATTESTATION_TYPE = 'qms-attestation+jws';

const sha256 = (text) => crypto.createHash('sha256').update(String(text), 'utf8').digest('hex');
const lower = (value) => String(value || '').trim().toLowerCase();
const byCreation = (a, b) => Date.parse(a.created_at || 0) - Date.parse(b.created_at || 0);

function hasMarker(comment, markers) {
  const body = String(comment?.body || '');
  return [].concat(markers).some((marker) => body.includes(marker));
}

function parseJsonBlock(body) {
  const match = String(body || '').match(/```(?:json)?\s*([\s\S]*?)```/i);
  try {
    const parsed = JSON.parse(match[1]);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function readJsonFile(root, name) {
  const file = path.join(root, name);
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
}

// Reads the entry of this repository from the change-controlled trust file.
// The file is optional: a repository without a signing key or earlier app or
// repository names does not need one.
function loadTrust(root, repository) {
  const entries = readJsonFile(root, TRUST_FILE).repositories || {};
  const key = Object.keys(entries).find((name) => lower(name) === lower(repository));
  return key ? entries[key] : {};
}

// GitHub account IDs from the signer registry, by login. A login can be given
// up and taken over by someone else. The ID cannot.
function loadAccounts(root) {
  return Object.fromEntries(
    Object.entries(readJsonFile(root, REGISTRY_FILE))
      .filter(([, signer]) => signer?.github_id)
      .map(([login, signer]) => [lower(login), Number(signer.github_id)])
  );
}

// Public keys of the signature service. A malformed entry stops the workflow:
// skipping it would silently turn the check off.
function readSigningKeys(entries = []) {
  return entries.map((entry, index) => {
    let key;
    try {
      key = crypto.createPublicKey(entry.public_key_pem);
    } catch {
      key = null;
    }
    const kid = key && crypto.createHash('sha256').update(key.export({ type: 'spki', format: 'der' })).digest('base64url');
    const from = Date.parse(entry.valid_from);
    const until = entry.valid_until ? Date.parse(entry.valid_until) : Infinity;
    if (key?.asymmetricKeyDetails?.namedCurve !== 'prime256v1' || kid !== entry.kid || !(from < until)) {
      throw new Error(`${TRUST_FILE}: signing key ${index + 1} is not valid.`);
    }
    return { kid, key, from, until, pem: entry.public_key_pem };
  });
}

// The time from which only signatures made in strict mode count, or Infinity.
function readStrictSince(trust, signingKeys) {
  if (!trust.strict_mode) return Infinity;
  const since = Date.parse(trust.strict_mode.from);
  // Without the service's signature, the mode of an attestation would be only a claim.
  if (!signingKeys.some((key) => key.from <= since)) {
    throw new Error(`${TRUST_FILE}: strict_mode needs a valid 'from' and a signing key from that time on.`);
  }
  return since;
}

const isStrictSignature = (payload) => payload.policy === 'strict' && payload.passkey?.user_verified === true;

const signingKeyAt = (keys, kid, time) => keys.find((key) => key.kid === kid && key.from <= time && time < key.until);

// Returns the payload text of a compact JWS, or null. Only the one algorithm
// and type that the service uses are accepted.
function verifyJws(jws, type, findKey) {
  try {
    const [header, payload, signature, ...rest] = jws.split('.');
    if (rest.length > 0) return null;
    const { alg, typ, kid } = JSON.parse(Buffer.from(header, 'base64url').toString('utf8'));
    const signingKey = alg === 'ES256' && typ === type ? findKey(kid) : null;
    const valid = Boolean(signingKey) && crypto.verify(
      'sha256', Buffer.from(`${header}.${payload}`),
      { key: signingKey.key, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url')
    );
    return valid ? { text: Buffer.from(payload, 'base64url').toString('utf8'), signingKey } : null;
  } catch {
    return null;
  }
}

// Creates the reader used inside a workflow run. Needs a checkout of the
// default branch and the environment variable QMS_BOT_APP_ID.
function fromWorkflow(context, env = process.env) {
  const repository = `${context.repo.owner}/${context.repo.repo}`;
  return createEvidence({
    repository,
    appIds: [env.QMS_BOT_APP_ID, env.QMS_SIGNATURE_APP_ID],
    trust: loadTrust(env.GITHUB_WORKSPACE, repository),
    accounts: loadAccounts(env.GITHUB_WORKSPACE),
  });
}

function createEvidence({ repository, appIds, trust = {}, accounts = {} }) {
  const trustedApps = new Set(appIds.map(lower).filter(Boolean));
  if (trustedApps.size === 0) {
    throw new Error('QMS_BOT_APP_ID is not configured, so signature evidence cannot be verified.');
  }
  const formerApps = trust.former_apps || [];
  if (formerApps.some((app) => !lower(app.app_id) || !Date.parse(app.valid_until))) {
    throw new Error(`${TRUST_FILE}: every entry of former_apps needs app_id and valid_until.`);
  }
  const repositoryNames = [repository, ...(trust.former_names || [])];
  const pinnedComments = trust.pinned_comments || {};
  const signingKeys = readSigningKeys(trust.signing_keys);
  // From the first key on, every attestation needs the service's signature.
  const signedSince = Math.min(...signingKeys.map((key) => key.from));
  const strictSince = readStrictSince(trust, signingKeys);

  const isPinned = (comment) => pinnedComments[String(comment.id)] === sha256(comment.body || '');

  function postedByApp(comment) {
    const app = comment?.performed_via_github_app;
    // GitHub also names an app when a person acts through it. Only the app's
    // own account has the type "Bot".
    if (comment?.user?.type !== 'Bot' || !app) return false;
    const isFormerApp = formerApps.some((former) =>
      lower(former.app_id) === lower(app.id) && Date.parse(comment.created_at) < Date.parse(former.valid_until));
    return trustedApps.has(lower(app.id)) || trustedApps.has(lower(app.client_id)) || isFormerApp;
  }

  // Why a comment is not evidence, or ''.
  function distrustReason(comment) {
    if (isPinned(comment)) return '';
    if (!postedByApp(comment)) return 'not posted by the QMS GitHub App';
    // Everyone with write access can edit the app's comments.
    return comment.updated_at === comment.created_at ? '' : 'edited after posting';
  }

  const isTrusted = (comment) => Boolean(comment) && distrustReason(comment) === '';

  // Trusted comments with a marker, oldest first.
  function withMarker(comments, markers) {
    return comments.filter((c) => hasMarker(c, markers) && isTrusted(c)).sort(byCreation);
  }

  // The latest signature request, or null. An edited request does not count, and
  // an older one does not take its place: a new request is needed.
  function latestRequest(comments, markers = REQUEST_MARKERS) {
    const comment = comments
      .filter((c) => hasMarker(c, markers) && (postedByApp(c) || isPinned(c)))
      .sort(byCreation)
      .pop();
    if (!isTrusted(comment)) return null;
    const request = parseSignatureRequestContext(comment.body);
    return request && { ...request, comment, context: parseStructuredContext(comment.body) || {} };
  }

  const targetHashes = (describe) => repositoryNames.map((name) => sha256(describe(name)));

  // Hashes that a signature of this record may carry. The first one belongs to
  // the current repository name, the others to former names.
  const pullRequestHashes = (pr) =>
    (pr.merged || pr.merged_at) && pr.merge_commit_sha
      ? targetHashes((name) => `${name}:${pr.merge_commit_sha}`)
      : [];
  const trainingIssueHashes = (issue) =>
    targetHashes((name) => `${name}:training_issue:${issue.number}:${sha256(issue.body || '')}`);

  // The signed content of an attestation comment. The JSON block that people
  // read counts only for comments from before the first signing key.
  function readPayload(comment) {
    const time = Date.parse(comment.created_at);
    if (isPinned(comment) || time < signedSince) return { payload: parseJsonBlock(comment.body) };
    const jws = String(comment.body || '').match(/<!-- SIGNATURE_JWS_V1\s+([\w.-]+)\s*-->/)?.[1];
    if (!jws) return { problem: 'has no signature of the signature service' };
    const verified = verifyJws(jws, ATTESTATION_TYPE, (kid) => signingKeyAt(signingKeys, kid, time));
    if (!verified) return { problem: 'has no valid signature of the signature service' };
    return {
      payload: JSON.parse(verified.text),
      service_signature: { jws, kid: verified.signingKey.kid, public_key_pem: verified.signingKey.pem },
    };
  }

  function readAttestation(comment) {
    const { payload, problem, service_signature } = readPayload(comment);
    if (problem) return { problem };
    if (!payload) return { problem: 'contains no readable attestation' };
    return {
      login: lower(payload.user_id || payload.actor_login),
      user_id: String(payload.user_id || payload.actor_login || '').trim(),
      actor_id: Number(payload.actor_id || 0),
      signer_full_name: String(payload.signer_full_name || '').trim(),
      signer_job_title: String(payload.signer_job_title || '').trim(),
      signer_role: String(payload.signer_role || '').trim(),
      meaning_of_signature: String(payload.meaning_of_signature || '').trim(),
      repository: lower(payload.repository),
      record_number: Number.parseInt(String(payload.record_number || payload.pr_number || ''), 10),
      target_hash: lower(payload.target_hash || payload.commit_hash),
      timestamp: String(payload.timestamp || payload.timestamp_utc || comment.created_at || '').trim(),
      attestation_id: String(payload.attestation_id || payload.attestation_sha256 || '').trim(),
      payload,
      service_signature,
      comment,
    };
  }

  function rejectionReason(comment, attestation, { request, recordNumber, hashes }) {
    const distrust = distrustReason(comment);
    if (distrust) return distrust;
    if (attestation.problem) return attestation.problem;
    if (!repositoryNames.some((name) => lower(name) === attestation.repository)) return 'belongs to another repository';
    if (attestation.record_number !== Number(recordNumber)) return 'belongs to another record';
    if (attestation.target_hash !== request.hash) return 'signs a different hash than requested';
    if (!isPinned(comment) && !hashes.includes(attestation.target_hash)) return 'does not match the current record';
    if (attestation.meaning_of_signature !== request.meaning) return 'has a different meaning than requested';
    if (!isRequestedSigner(attestation, request)) return 'signer or role was not requested';
    if (isPinned(comment)) return '';
    const account = accounts[attestation.login];
    if (account && account !== attestation.actor_id) return 'signer is not the GitHub account in the signer registry';
    if (Date.parse(comment.created_at) >= strictSince) {
      if (!isStrictSignature(attestation.payload)) return 'was not made in strict mode';
      if (!account) return 'signer has no github_id in the signer registry, which strict mode needs';
    }
    return '';
  }

  // Valid signatures for one record, at most one per signer, oldest first.
  // `hashes` are the hashes of the record as it is now.
  function collectSignatures({ comments, request, recordNumber, hashes }) {
    const bySigner = new Map();
    const rejected = [];
    for (const comment of comments.filter((c) => hasMarker(c, ATTESTATION_MARKERS)).sort(byCreation)) {
      const attestation = readAttestation(comment);
      const reason = rejectionReason(comment, attestation, { request, recordNumber, hashes });
      if (reason) rejected.push({ url: comment.html_url, author: comment.user?.login, reason });
      // A repeated signature adds nothing: the first one counts.
      else if (!bySigner.has(attestation.login)) bySigner.set(attestation.login, attestation);
    }
    const signatures = Array.from(bySigner.values());
    return { signatures, rejected, complete: signatures.length >= request.requiredSignatures };
  }

  return {
    isTrusted, withMarker, latestRequest, collectSignatures, pullRequestHashes, trainingIssueHashes,
  };
}

// One signature as it goes into signed_attestation.json: a summary, and the
// complete evidence as it was signed.
function toEvidenceEntry(signature) {
  return {
    user_id: signature.user_id,
    actor_id: signature.actor_id,
    signer_full_name: signature.signer_full_name,
    signer_job_title: signature.signer_job_title,
    signer_role: signature.signer_role,
    meaning_of_signature: signature.meaning_of_signature,
    timestamp: signature.timestamp,
    auth_method: String(signature.payload.auth_method || ''),
    attestation_id: signature.attestation_id,
    // Earlier name of attestation_id. It is a random ID, not a hash.
    attestation_sha256: signature.attestation_id,
    attestation_comment_url: String(signature.comment.html_url || ''),
    attestation_payload: signature.payload,
    ...(signature.service_signature && { service_signature: signature.service_signature }),
  };
}

function isRequestedSigner({ login, signer_role: signerRole }, request) {
  if (!login) return false;
  if (request.signers.length > 0) {
    return request.signers.some((slot) => slot.signer === login && lower(slot.role) === lower(signerRole));
  }
  // Requests from before the structured block listed signers and roles separately.
  return request.eligibleSigners.includes(login) && request.roles.map(lower).includes(lower(signerRole));
}

// True if the request on record already says exactly this.
function isSameRequest(request, body) {
  return Boolean(request) && String(request.comment.body).trim() === String(body).trim();
}

function logRejected(core, rejected) {
  for (const { url, author, reason } of rejected) {
    core.warning(`Ignored an attestation comment by ${author}: ${reason}. ${url}`);
  }
}

module.exports = {
  ATTESTATION_MARKERS, ATTESTATION_TYPE, REQUEST_MARKERS, createEvidence, fromWorkflow, hasMarker, isSameRequest,
  isStrictSignature, loadAccounts, loadTrust, logRejected, readSigningKeys, readStrictSince, sha256, signingKeyAt, toEvidenceEntry, verifyJws,
};
