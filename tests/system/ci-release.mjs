import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { resolveBaseline } from '../../tools/ci/upgrade-baseline.mjs';
import { syncAssets, assetNames } from '../../tools/ci/release.mjs';
import { validateGate, validateAssets } from '../../tools/ci/orchestrate.mjs';
import { repository, expectedTasks } from '../../tools/ci/results.mjs';
import { availableArtifact } from '../../tools/ci/github.mjs';

const sha = 'a'.repeat(40),
  digest = 'b'.repeat(64);
const run = {
  id: 10,
  run_attempt: 1,
  head_sha: sha,
  head_branch: 'master',
  head_repository: { full_name: repository },
  event: 'push',
  path: '.github/workflows/check.yml',
  status: 'completed',
  conclusion: 'success',
  created_at: new Date(Date.now() - 1000).toISOString(),
  updated_at: new Date().toISOString(),
};
const artifact = {
  name: 'customer-payload',
  expired: false,
  expires_at: new Date(Date.now() + 86400000).toISOString(),
};
const payload = (items) => availableArtifact(items, 'customer-payload');
assert.equal(payload([artifact]), artifact);
assert.throws(() => payload([]), /CI_ARTIFACT_UNAVAILABLE/);
assert.throws(() => payload([artifact, artifact]), /CI_ARTIFACT_UNAVAILABLE/);
assert.throws(() => payload([{ ...artifact, expired: true }]), /CI_ARTIFACT_UNAVAILABLE/);
assert.throws(
  () => payload([{ ...artifact, expires_at: '2000-01-01' }]),
  /CI_ARTIFACT_UNAVAILABLE/,
);
assert.throws(() => payload([{ ...artifact, name: 'build-assets' }]), /CI_ARTIFACT_UNAVAILABLE/);
console.log('PASS expired, missing and duplicate source artifacts rejected');

// Exercise auto selection using the real resolver and a bounded GitHub transport fixture.
const versions = { 1: '0.1.9', 2: '0.1.10', 3: '0.1.11' };
const buildRuns = Object.entries(versions).map(([id]) => ({
  ...run,
  id: Number(id),
  head_sha: id.repeat(40),
  event: 'workflow_dispatch',
  path: '.github/workflows/release.yml',
}));
let expired = new Set(['3']);
const client = {
  pages(endpoint) {
    return endpoint.startsWith('releases')
      ? Object.entries(versions).map(([id, version]) => ({
          tag_name: 'v' + version,
          draft: false,
          assets: [{ name: 'release-manifest.json', id }],
        }))
      : buildRuns;
  },
  gh(args) {
    const id = args[1].split('/').at(-1);
    return JSON.stringify({
      tag: 'v' + versions[id],
      customer: versions[id],
      sha: id.repeat(40),
      candidateRunId: id,
    });
  },
  api(endpoint) {
    if (endpoint.startsWith('actions/runs/'))
      return buildRuns.find((item) => String(item.id) === endpoint.split('/').at(-1));
    const id = endpoint.split('ref=')[1][0];
    return { content: Buffer.from(JSON.stringify({ version: versions[id] })).toString('base64') };
  },
  jobs() {
    return [
      { name: 'build', conclusion: 'success' },
      { name: 'candidate', conclusion: 'success' },
    ];
  },
  artifacts(id) {
    return [{ ...artifact, expired: expired.has(String(id)) }];
  },
};
assert.equal(resolveBaseline('', '0.1.12', client).version, '0.1.10');
assert.equal(resolveBaseline('1', '0.1.12', client).version, '0.1.9');
buildRuns[0].conclusion = 'failure'; // Original upload failed; its verified build can be resumed.
assert.equal(resolveBaseline('1', '0.1.12', client).version, '0.1.9');
buildRuns[0].conclusion = 'cancelled';
assert.throws(() => resolveBaseline('1', '0.1.12', client), /RUN_FAILED/);
buildRuns[0].conclusion = 'success';
assert.throws(() => resolveBaseline('3', '0.1.12', client), /UNAVAILABLE/);
assert.throws(() => resolveBaseline('1', '0.1.9', client), /NOT_OLDER/);
assert.throws(() => resolveBaseline('1', '0.1.8', client), /NOT_OLDER/);
expired = new Set(['1', '2', '3']);
assert.throws(() => resolveBaseline('', '0.1.12', client), /UNAVAILABLE/);
assert.throws(() => resolveBaseline('../bad', '0.1.12', client));
console.log('PASS highest available older release, explicit invalid baseline and all expired');

process.env.GITHUB_RUN_ID = '100';
process.env.GITHUB_RUN_ATTEMPT = '1';
const profiles = [
  'quality',
  'core',
  'authoring',
  'assessment',
  'maintenance',
  'coverage',
  'product',
];
const records = Object.fromEntries(
  profiles.map((profile) => [
    profile,
    {
      format: 2,
      repository,
      profile,
      sha,
      checklist: digest,
      runId: '100',
      attempt: '1',
      status: 'success',
      restricted: true,
      completedAt: new Date().toISOString(),
      tasks: expectedTasks(profile).map((name) => ({
        name,
        status: 'success',
        exitCode: 0,
        completed: true,
        seconds: 1,
      })),
    },
  ]),
);
for (const language of ['actions', 'javascript-typescript']) {
  records['codeql-' + language] = {
    format: 2,
    repository,
    sha,
    tree: sha,
    language,
    status: 'success',
    runId: '100',
    attempt: 1,
    seconds: 1,
    completedAt: new Date().toISOString(),
  };
}

const jobs = ['preflight', 'quality', 'core', 'codeql', 'regression', 'build'];
const states = Object.fromEntries(jobs.map((job) => [job, { result: 'success' }]));
const check = (evidence, jobsState = states) =>
  validateGate({ sha }, evidence, jobsState, digest, sha);
check(records);
for (const job of jobs) {
  for (const result of ['failure', 'cancelled', 'skipped'])
    assert.throws(() => check(records, { ...states, [job]: { result } }));
}
for (const [name, record] of Object.entries(records)) {
  const missing = { ...records };
  delete missing[name];
  assert.throws(() => check(missing));
  const invalid = [{ status: 'failure' }, { sha: 'other' }, { runId: '99' }, { attempt: 2 }];
  if (name.startsWith('codeql-'))
    invalid.push({ tree: 'other' }, { language: 'other' }, { completedAt: '2000-01-01' });
  else invalid.push({ tasks: [] }, { checklist: 'other' });
  for (const patch of invalid)
    assert.throws(() => check({ ...records, [name]: { ...record, ...patch } }));
}
console.log(
  'PASS every regression gate, cancellation, missing evidence, different source/run/attempt',
);

const rejected = spawnSync(process.execPath, ['tools/ci/release.mjs', 'publish'], {
  encoding: 'utf8',
  env: { ...process.env, GITHUB_EVENT_NAME: 'push', GH_TOKEN: '' },
  windowsHide: true,
});
assert.notEqual(rejected.status, 0);
assert.match(rejected.stderr, /RELEASE_MANUAL_DISPATCH_REQUIRED/);
let operations = [];
await assert.rejects(
  syncAssets(
    ['new.exe', 'old.exe'],
    ['old.exe'],
    async () => {
      operations.push('verify');
      throw new Error('tampered');
    },
    async () => operations.push('upload'),
  ),
  /tampered/,
);
assert.deepEqual(operations, ['verify']);
operations = [];
await syncAssets(
  ['new.exe', 'old.exe'],
  ['old.exe'],
  async (name) => operations.push('verify:' + name),
  async (name) => operations.push('upload:' + name),
);
assert.deepEqual(operations, ['verify:old.exe', 'upload:new.exe', 'verify:new.exe']);
await assert.rejects(
  syncAssets(
    ['old.exe'],
    ['old.exe', 'old.exe'],
    async () => {},
    async () => {},
  ),
);
console.log('PASS automatic events rejected; existing draft bytes verified before missing uploads');

const assets = mkdtempSync(path.join(tmpdir(), 'metaexam-candidate-test-'));
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
try {
  const names = assetNames('0.1.2', '0.1.1');
  for (const name of names) writeFileSync(path.join(assets, name), 'synthetic original ' + name);
  for (const name of names.filter((name) => name.endsWith('.exe')))
    writeFileSync(
      path.join(assets, name + '.sha256'),
      hash(readFileSync(path.join(assets, name))) + '  ' + name,
    );
  const manifest = {
    customer: '0.1.2',
    issuer: '0.1.1',
    sha,
    tag: 'v0.1.2',
    files: Object.fromEntries(
      names.map((name) => [name, hash(readFileSync(path.join(assets, name)))]),
    ),
  };
  writeFileSync(path.join(assets, 'release-manifest.json'), JSON.stringify(manifest));
  validateAssets(assets, manifest); // Historical manifest without check evidence remains readable.
  validateAssets(assets, { ...manifest, format: 2 });
  assert.throws(() => validateAssets(assets, { ...manifest, format: 3 }));
  assert.throws(() => validateAssets(assets, { ...manifest, tag: 'v0.1.1' }), /ASSETS_INVALID/);
  assert.throws(() => validateAssets(assets, { ...manifest, sha: 'master' }), /ASSETS_INVALID/);
  assert.throws(() => validateAssets(assets, { ...manifest, files: {} }), /ASSETS_INVALID/);
  writeFileSync(path.join(assets, names[0]), 'tampered');
  assert.throws(() => validateAssets(assets, manifest), /TAMPERED/);
  console.log('PASS legacy/new candidate manifest and actual asset tampering');
} finally {
  assert.equal(path.dirname(assets), path.resolve(tmpdir()));
  rmSync(assets, { recursive: true, force: true });
}
