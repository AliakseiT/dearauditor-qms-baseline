'use strict';

// Shared signature evidence reader for workflows 2.x and 3.x.
//
// Signature requests, attestations, and completion notices are PR and issue
// comments. A comment is evidence only if the QMS GitHub App posted it and nobody
// edited it since, so every workflow reads them through this module instead of
// searching comment bodies on its own. Workflows never edit such a comment
// either: a changed request is a new comment.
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

// Reads the entry of this repository from the change-controlled trust file.
// The file is optional: a repository without earlier app or repository names
// does not need one.
function loadTrust(root, repository) {
  const file = path.join(root, TRUST_FILE);
  if (!fs.existsSync(file)) return {};
  const entries = JSON.parse(fs.readFileSync(file, 'utf8')).repositories || {};
  const key = Object.keys(entries).find((name) => lower(name) === lower(repository));
  return key ? entries[key] : {};
}

// Creates the reader used inside a workflow run. Needs a checkout of the
// default branch and the environment variable QMS_BOT_APP_ID.
function fromWorkflow(context, env = process.env) {
  const repository = `${context.repo.owner}/${context.repo.repo}`;
  return createEvidence({
    repository,
    appIds: [env.QMS_BOT_APP_ID, env.QMS_SIGNATURE_APP_ID],
    trust: loadTrust(env.GITHUB_WORKSPACE, repository),
  });
}

function createEvidence({ repository, appIds, trust = {} }) {
  const trustedApps = new Set(appIds.map(lower).filter(Boolean));
  if (trustedApps.size === 0) {
    throw new Error('QMS_BOT_APP_ID is not configured, so signature evidence cannot be verified.');
  }
  const repositoryNames = [repository, ...(trust.former_names || [])];
  const pinnedComments = trust.pinned_comments || {};

  const isPinned = (comment) => pinnedComments[String(comment.id)] === sha256(comment.body || '');

  function postedByApp(comment) {
    const app = comment?.performed_via_github_app;
    // GitHub also names an app when a person acts through it. Only the app's
    // own account has the type "Bot".
    return comment?.user?.type === 'Bot' && Boolean(app)
      && (trustedApps.has(lower(app.id)) || trustedApps.has(lower(app.client_id)));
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

  function readAttestation(comment) {
    const payload = parseJsonBlock(comment.body);
    if (!payload) return null;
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
      comment,
    };
  }

  function rejectionReason(comment, attestation, { request, recordNumber, hashes }) {
    const distrust = distrustReason(comment);
    if (distrust) return distrust;
    if (!attestation) return 'contains no readable attestation';
    if (!repositoryNames.some((name) => lower(name) === attestation.repository)) return 'belongs to another repository';
    if (attestation.record_number !== Number(recordNumber)) return 'belongs to another record';
    if (attestation.target_hash !== request.hash) return 'signs a different hash than requested';
    if (!isPinned(comment) && !hashes.includes(attestation.target_hash)) return 'does not match the current record';
    if (attestation.meaning_of_signature !== request.meaning) return 'has a different meaning than requested';
    if (!isRequestedSigner(attestation, request)) return 'signer or role was not requested';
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
  ATTESTATION_MARKERS, REQUEST_MARKERS, createEvidence, fromWorkflow, hasMarker, isSameRequest, loadTrust, logRejected, sha256,
};
