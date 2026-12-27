'use strict';

// Runs the github-script steps of the signature workflows as they are in the
// YAML files, against a fake GitHub. Run: node --test '.github/scripts/*.test.js'
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { afterEach, beforeEach, describe, test } = require('node:test');
const { sha256 } = require('./signature-evidence.js');
const { APP_ID, HASH, MERGE_SHA, REPO, attestation, comment, mergedPr, request } = require('./signature-fixtures.js');

const ROOT = path.resolve(__dirname, '../..');
const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
const STRANGER = { user: { login: 'mallory', type: 'User' }, performed_via_github_app: null };

/** Returns the `script: |` block of a named step. */
function stepScript(file, stepName) {
  const lines = fs.readFileSync(path.join(ROOT, '.github/workflows', file), 'utf8').split('\n');
  const step = lines.findIndex((line) => line.trim() === `- name: ${stepName}`);
  assert.ok(step >= 0, `${file} has no step '${stepName}'`);
  const start = lines.findIndex((line, index) => index > step && line.trim() === 'script: |');
  const indent = lines[start].indexOf('script') + 2;
  const end = lines.findIndex((line, index) => index > start && line.trim() && line.search(/\S/) < indent);
  return lines.slice(start + 1, end < 0 ? undefined : end).map((line) => line.slice(indent)).join('\n');
}

/** A GitHub client that answers from `replies` and records every call. */
function fakeGithub(comments, replies) {
  const calls = [];
  const answer = (name, args) => {
    calls.push({ name, args });
    if (name === 'issues.listComments') return comments;
    const reply = replies[name];
    return typeof reply === 'function' ? reply(args) : reply;
  };
  const method = (name) => Object.assign(
    async (args) => ({ data: answer(name, args) ?? { id: 1, labels: [], html_url: 'https://example.test' } }),
    { apiName: name }
  );
  const rest = new Proxy({}, {
    get: (_, area) => new Proxy({}, { get: (__, name) => method(`${String(area)}.${String(name)}`) }),
  });
  return { rest, calls, paginate: async (fn, args) => answer(fn.apiName, args) ?? [] };
}

async function run(file, stepName, { comments, replies = {}, payload = {}, eventName = 'issue_comment', env = {} }) {
  const outputs = {}, failures = [], warnings = [];
  const summary = new Proxy({}, { get: (_, key) => (key === 'then' ? undefined : () => summary) });
  const core = {
    setOutput: (key, value) => { outputs[key] = value; },
    setFailed: (text) => failures.push(text), warning: (text) => warnings.push(text),
    info() {}, notice() {}, summary,
  };
  const github = fakeGithub(comments, replies);
  const [owner, repo] = REPO.split('/');
  const context = {
    eventName, repo: { owner, repo }, sha: MERGE_SHA, serverUrl: 'https://github.com',
    payload: { repository: { default_branch: 'main' }, issue: { number: 7 }, comment: comments.at(-1), ...payload },
  };
  Object.assign(process.env, { GITHUB_WORKSPACE: ROOT, QMS_BOT_APP_ID: APP_ID, QMS_SIGNATURE_APP_ID: '' }, env);
  await new AsyncFunction('github', 'context', 'core', 'require', stepScript(file, stepName))(github, context, core, require);
  const writes = github.calls.filter(({ name }) => /\.(create|update|add|remove|upload)/.test(name));
  return { outputs, failures, warnings, writes, labels: writes.filter((c) => c.name === 'issues.addLabels').flatMap((c) => c.args.labels) };
}

const signatures = (overrides, payload = {}) => [
  attestation({ user_id: 'alice', ...payload }, overrides),
  attestation({ user_id: 'bob', signer_role: 'Management Representative', ...payload }, overrides),
];

let folder;
const start = process.cwd();
beforeEach(() => { folder = fs.mkdtempSync(path.join(os.tmpdir(), 'qms-')); process.chdir(folder); });
afterEach(() => { process.chdir(start); fs.rmSync(folder, { recursive: true }); });
const published = () => JSON.parse(fs.readFileSync('signed_attestation.json', 'utf8'));

describe('2.4 signature page', () => {
  const step = ['2.4_signature_attestation_title_page.yml', 'Aggregate signature context from PR comments'];
  const replies = { 'pulls.get': mergedPr() };

  test('publishes when all signatures are genuine', async () => {
    const { outputs } = await run(...step, { comments: [request(), ...signatures()], replies });
    assert.equal(outputs.should_publish, 'true');
    assert.deepEqual(published().signed_attestations.map((s) => s.user_id), ['alice', 'bob']);
  });
  test('ignores signatures by a stranger', async () => {
    const { outputs, warnings } = await run(...step, { comments: [request(), ...signatures(STRANGER)], replies });
    assert.equal(outputs.should_publish, 'false');
    assert.equal(warnings.length, 2);
  });
  test('takes the hash from the record, not from the comment', async () => {
    const forged = signatures({}, { target_hash: 'e'.repeat(64) });
    const { outputs } = await run(...step, { comments: [request(), ...forged], replies });
    assert.equal(outputs.should_publish, 'false');
  });
  test('publishes once, and a stranger cannot fake the notice', async () => {
    const notice = `<!-- signature-title-page-published -->\nsig-pr7-h${HASH.slice(0, 12)}-r01`;
    const again = await run(...step, { comments: [request(), ...signatures(), comment(notice)], replies });
    assert.equal(again.outputs.should_publish, 'false');
    const faked = await run(...step, { comments: [request(), comment(notice, STRANGER), ...signatures()], replies });
    assert.equal(faked.outputs.should_publish, 'true');
  });
  test('publishes a bot-authored PR without waiting for the bot', async () => {
    const pr = mergedPr({ user: { login: 'acme-qms-bot[bot]', type: 'Bot' } });
    const { outputs } = await run(...step, { comments: [request(), ...signatures()], replies: { 'pulls.get': pr } });
    assert.equal(outputs.should_publish, 'true');
  });
});

describe('2.6 labels', () => {
  const step = ['2.6_pr_signature_label_reconciliation.yml', 'Reconcile signature labels on PR'];
  const labels = async (...comments) =>
    (await run(...step, { comments, replies: { 'pulls.get': mergedPr() }, env: { WORKFLOW_INPUT_PR_NUMBER: '' } })).labels;

  test('marks a signed PR complete', async () => assert.deepEqual(await labels(request(), ...signatures()), ['signature/complete']));
  test('does not for a stranger', async () => assert.deepEqual(await labels(request(), ...signatures(STRANGER)), ['signature/outstanding']));
});

describe('2.2 record publication', () => {
  const collect = (comments) => run('2.2_publish_qms_records.yml', 'Wait for Git-native Part 11 attestations', {
    comments,
    replies: {
      'pulls.get': mergedPr(),
      'pulls.listReviews': [{ user: { login: 'bob' }, state: 'APPROVED', commit_id: 'd'.repeat(40) }],
      'pulls.listFiles': [{ filename: 'records/x/y.md' }],
    },
    env: { PR_NUMBER: '7', TIMEOUT_SECONDS: '0.05', POLL_SECONDS: '0.02' },
  });

  test('continues with genuine signatures', async () => {
    const { outputs } = await collect([request(), ...signatures()]);
    assert.deepEqual(JSON.parse(outputs.attestations_json).map((s) => s.user_id), ['alice', 'bob']);
  });
  test('times out with signatures by a stranger', async () => {
    const { outputs, failures } = await collect([request(), ...signatures(STRANGER)]);
    assert.equal(outputs.attestations_json, undefined);
    assert.match(failures[0], /Timed out/);
  });
});

describe('2.7 release signature', () => {
  const step = ['2.7_qms_release_signature_flow.yml', 'Aggregate release signature evidence'];
  const meaning = 'Approved Published QMS Release';
  const marker = '<!-- qms-release-signature-request -->';
  const releaseRequest = (overrides) => request({ meaning, record_type: 'issue', release_tag: 'QMS-2026-01-01-R001' }, overrides, marker);
  const releaseSignatures = (overrides) => signatures(overrides, { meaning_of_signature: meaning, record_type: 'issue' });

  test('completes with a genuine request and signatures', async () => {
    const { outputs } = await run(...step, { comments: [releaseRequest(), ...releaseSignatures()] });
    assert.equal(outputs.all_required_collected, 'true');
    assert.equal(published().source_release_tag, 'QMS-2026-01-01-R001');
  });
  test('ignores a request or signatures by a stranger', async () => {
    for (const comments of [[releaseRequest(STRANGER), ...releaseSignatures()], [releaseRequest(), ...releaseSignatures(STRANGER)]]) {
      assert.deepEqual((await run(...step, { comments })).outputs, {});
    }
  });
});

describe('3.2 training signature', () => {
  const issue = {
    number: 7, state: 'open', title: 'Training', labels: [{ name: 'training-diff' }], assignees: [{ login: 'alice' }],
    body: '- Training user: `Alice Example` (`@alice`)\n- Roles in scope: `qa_lead`\n### Controlled Document Checklist\n- [x] `SOP-001`: `R01` -> `R02`\n',
  };
  const hash = sha256(`${REPO}:training_issue:7:${sha256(issue.body)}`);
  const meaning = 'Completed QMS Training Review';
  const role = 'Trained Personnel';
  const trainingRequest = request(
    { hash, meaning, required_signatures: '1', signers: [{ signer: 'alice', role }] }, {}, '<!-- training-signature-request -->'
  );
  const signature = (overrides) => attestation({ target_hash: hash, meaning_of_signature: meaning, signer_role: role }, overrides);
  const reconcile = (comments, body = issue.body) => run('3.2_training_issue_signature_flow.yml', 'Close signed training issues and publish immutable release', {
    comments, payload: { issue: { ...issue, body } },
  });

  test('closes a signed training issue', async () => {
    const { writes } = await reconcile([trainingRequest, signature()]);
    assert.ok(writes.some((call) => call.name === 'issues.update' && call.args.state === 'closed'));
  });
  test('ignores a stranger, and a signature for an earlier checklist', async () => {
    assert.deepEqual((await reconcile([trainingRequest, signature(STRANGER)])).writes, []);
    assert.deepEqual((await reconcile([trainingRequest, signature()], issue.body.replace('R02', 'R03'))).writes, []);
  });
  test('asks for a signature although a stranger claims one exists', async () => {
    const { writes } = await run('3.2_training_issue_signature_flow.yml', 'Post signature request when checklist is complete', {
      comments: [signature(STRANGER)], payload: { issue }, eventName: 'issues', env: { SIGNATURE_UI_BASE_URL: 'https://sign.example.test' },
    });
    const posted = writes.find((call) => call.name === 'issues.createComment');
    assert.match(posted.args.body, new RegExp(hash));
  });
  test('never edits a request: posts a new one if the request changed, and nothing if it did not', async () => {
    const post = async (...comments) => (await run('3.2_training_issue_signature_flow.yml', 'Post signature request when checklist is complete', {
      comments, payload: { issue }, eventName: 'issues', env: { SIGNATURE_UI_BASE_URL: 'https://sign.example.test' },
    })).writes.filter((call) => /Comment$/.test(call.name));
    const [first, ...others] = await post(trainingRequest);
    assert.equal(first.name, 'issues.createComment');
    assert.deepEqual(others, []);
    assert.deepEqual(await post(comment(first.args.body)), []);
    const edited = comment(first.args.body, { updated_at: '2026-02-01T00:00:00Z' });
    assert.equal((await post(edited)).length, 1);
  });
});

test('3.3 exports only comments by the app for the training register', async () => {
  const done = comment('<!-- training-signature-complete -->');
  await run('3.3_refresh_training_status_pr.yml', 'Export all training issues with comments', {
    comments: [done, comment('<!-- training-signature-complete -->', STRANGER)],
    replies: { 'issues.listForRepo': [{ number: 7, body: '' }] },
  });
  const [exported] = JSON.parse(fs.readFileSync('training_issues.json', 'utf8'));
  assert.deepEqual(exported.comments.map((c) => c.html_url), [done.html_url]);
});

test('no signature workflow edits a comment', () => {
  const workflows = path.join(ROOT, '.github/workflows');
  for (const file of fs.readdirSync(workflows).filter((name) => /^[23]\./.test(name))) {
    assert.ok(!fs.readFileSync(path.join(workflows, file), 'utf8').includes('updateComment'), file);
  }
});

test('every step that uses the evidence reader has a checkout and the app ID', () => {
  const workflows = path.join(ROOT, '.github/workflows');
  for (const file of fs.readdirSync(workflows)) {
    const text = fs.readFileSync(path.join(workflows, file), 'utf8');
    for (const job of text.split(/\n {2}(?=[a-z_]+:\n {4})/).slice(1)) {
      const steps = job.split(/\n {6}- name: /).slice(1);
      steps.forEach((step, index) => {
        if (!step.includes('signature-evidence.js')) return;
        const name = `${file}: ${step.split('\n')[0]}`;
        assert.ok(steps.slice(0, index).some((earlier) => earlier.includes('actions/checkout@')), `${name} runs without a checkout`);
        assert.ok(step.includes('QMS_BOT_APP_ID: ${{ secrets.QMS_BOT_APP_ID }}'), `${name} has no app ID`);
      });
    }
  }
});

// Except on tags: everyone with write access can push one, so the environment allows only the default branch.
test('jobs that act as the evidence app run in the qms-evidence environment', () => {
  const workflows = path.join(ROOT, '.github/workflows');
  for (const file of fs.readdirSync(workflows).filter((name) => /^[23]\./.test(name))) {
    const text = fs.readFileSync(path.join(workflows, file), 'utf8');
    for (const job of text.split(/\n {2}(?=[a-z_]+:\n {4})/).slice(1).filter((part) => part.includes('secrets.QMS_BOT_APP_PRIVATE_KEY'))) {
      assert.match(job, /\n {4}environment:\n {6}name: qms-evidence\n {6}deployment: false\n/, `${file}: ${job.split('\n')[0]}`);
    }
  }
});

test('every action is pinned to a commit', () => {
  const workflows = path.join(ROOT, '.github/workflows');
  for (const file of fs.readdirSync(workflows)) {
    for (const [, action] of fs.readFileSync(path.join(workflows, file), 'utf8').matchAll(/uses: ([^\s#]+\/[^\s#]+)/g)) {
      assert.match(action, /^\.\/|@[a-f0-9]{40}$/, `${file}: ${action}`);
    }
  }
});
