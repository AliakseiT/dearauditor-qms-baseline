'use strict';

// Run: node --test '.github/scripts/*.test.js'
const assert = require('node:assert/strict');
const { before, describe, test } = require('node:test');

const REPO = 'acme/qms';
const file = (value) => ({ content: Buffer.from(JSON.stringify(value)).toString('base64') });
const environment = { deployment_branch_policy: { protected_branches: false, custom_branch_policies: true } };
const formerApps = [{ app_id: '10', valid_until: '2021-01-01T00:00:00Z' }];
const onlyMain = { branch_policies: [{ name: 'main' }] };

/** GitHub's answers for a repository where nothing is open. */
const PROTECTED = {
  '': { default_branch: 'main' },
  '/contents/matrices/signature_trust.json': file({
    repositories: { 'Acme/QMS': { signing_keys: [{ kid: 'k1', valid_from: '2020-01-01T00:00:00Z' }], security_log: 'acme/security#1', former_apps: formerApps } },
  }),
  '/contents/matrices/signer_registry.json': file({ alice: { github_id: 1 } }),
  '/actions/variables/SIGNATURE_UI_BASE_URL': { value: 'https://sign.example.test/' },
  '/actions/variables/QMS_SIGNATURE_APP_ID': { value: '20' },
  '/environments/qms-evidence': environment,
  '/environments/qms-evidence/deployment-branch-policies': onlyMain,
  '/environments/qms-evidence/secrets': { secrets: [{ name: 'QMS_BOT_APP_ID' }, { name: 'QMS_BOT_APP_PRIVATE_KEY' }] },
  '/environments/signature-service': environment,
  '/environments/signature-service/deployment-branch-policies': onlyMain,
  '/environments/signature-service/secrets': { secrets: [{ name: 'CLOUDFLARE_API_TOKEN' }] },
  '/actions/secrets?per_page=100': { secrets: [{ name: 'QMS_BOT_APP_ID' }, { name: 'QMS_BOT_APP_PRIVATE_KEY' }] },
  '/branches/main/protection': {
    required_pull_request_reviews: {}, enforce_admins: { enabled: true }, allow_force_pushes: { enabled: false },
    required_status_checks: { contexts: ['test', 'test_scripts'] },
  },
  '/actions/permissions': { sha_pinning_required: true },
  '/immutable-releases': { enabled: true },
};
const ELSEWHERE = { 'users/alice': { id: 1 }, 'repos/acme/security': { private: true }, 'repos/acme/security/issues/1': { state: 'open' } };

describe('tools/check_signature_protection.mjs', () => {
  let createChecks;
  before(async () => { ({ createChecks } = await import('../../tools/check_signature_protection.mjs')); });

  async function open(changes = {}, elsewhere = {}, kid = 'k1') {
    const replies = {
      ...ELSEWHERE, ...elsewhere,
      ...Object.fromEntries(Object.entries({ ...PROTECTED, ...changes }).map(([path, value]) => [`repos/${REPO}${path}`, value])),
    };
    const read = (path) => {
      assert.ok(path in replies, `unexpected request: ${path}`);
      return replies[path];
    };
    const fetchJson = async (url) => {
      assert.equal(url, 'https://sign.example.test/.well-known/signature-keys.json');
      return { keys: [{ kid }] };
    };
    const results = {};
    for (const [name, check] of Object.entries(createChecks(REPO, read, fetchJson))) results[name] = await check();
    return Object.entries(results).filter(([, result]) => result !== '');
  }

  test('finds nothing on a protected repository', async () => assert.deepEqual(await open(), []));

  const trust = (entry) => ({ '/contents/matrices/signature_trust.json': file({ repositories: { [REPO]: { former_apps: formerApps, ...entry } } }) });
  const key = { kid: 'k1', valid_from: '2020-01-01T00:00:00Z' };
  const log = 'acme/security#1';
  const cases = [
    ['no signing key', trust({ security_log: log }), 'Signing key', /No current signing key/],
    ['an ended signing key', trust({ security_log: log, signing_keys: [{ ...key, valid_until: '2021-01-01T00:00:00Z' }] }), 'Signing key', /No current/],
    ['a signer without account ID', { '/contents/matrices/signer_registry.json': file({ alice: {} }) }, 'Signer accounts', /no github_id/],
    ['a missing environment', { '/environments/qms-evidence': null }, 'Evidence app', /does not exist/],
    ['an environment for all branches', { '/environments/qms-evidence': { deployment_branch_policy: null } }, 'Evidence app', /Any branch/],
    ['an environment for more branches', { '/environments/qms-evidence/deployment-branch-policies': { branch_policies: [{ name: 'main' }, { name: '*' }] } }, 'Evidence app', /allows main, \*/],
    ['an environment without the app', { '/environments/qms-evidence/secrets': { secrets: [] } }, 'Evidence app', /QMS_BOT_APP_ID/],
    ['one app for everything', { '/actions/variables/QMS_SIGNATURE_APP_ID': null }, 'Evidence app', /second app/],
    ['the former app named as the second one', { '/actions/variables/QMS_SIGNATURE_APP_ID': { value: 10 } }, 'Evidence app', /names a former app/],
    ['no former app', trust({ security_log: log, signing_keys: [key], former_apps: [] }), 'Evidence app', /former_apps/],
    ['a former app that still counts', trust({ security_log: log, signing_keys: [key], former_apps: [{ app_id: '10', valid_until: '2999-01-01T00:00:00Z' }] }), 'Evidence app', /10 still count/],
    ['a deploy secret for every branch', { '/actions/secrets?per_page=100': { secrets: [{ name: 'CLOUDFLARE_API_TOKEN' }] } }, 'Deploy secrets', /CLOUDFLARE_API_TOKEN/],
    ['an open deploy environment', { '/environments/signature-service': { deployment_branch_policy: null } }, 'Deploy secrets', /Any branch/],
    ['no branch protection', { '/branches/main/protection': null }, 'Branch protection', /no branch protection/],
    ['weak branch protection', { '/branches/main/protection': { required_status_checks: { contexts: ['test'] } } }, 'Branch protection', /pull request.*bypass.*test_scripts/],
    ['unpinned actions', { '/actions/permissions': { sha_pinning_required: false } }, 'Pinned actions', /pinned/],
    ['changeable releases', { '/immutable-releases': { enabled: false } }, 'Immutable releases', /changed/],
    ['no security log', trust({ signing_keys: [key] }), 'Security log', /No issue/],
  ];
  for (const [name, changes, point, message] of cases) {
    test(`reports ${name}`, async () => {
      const found = await open(changes);
      assert.deepEqual(found.map(([label]) => label), [point]);
      assert.match(found[0][1], message);
    });
  }

  test('reports a taken-over login, another key, and a public log', async () => {
    assert.match((await open({}, { 'users/alice': { id: 2 } }))[0][1], /another account/);
    assert.match((await open({}, {}, 'k2'))[0][1], /another key/);
    assert.match((await open({}, { 'repos/acme/security': { private: false } }))[0][1], /not a private/);
  });
});
