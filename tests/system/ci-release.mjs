import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { latestRun, validateReusableRun, validateScan } from '../../tools/ci/reuse.mjs';
import { resolveBaseline } from '../../tools/ci/upgrade-baseline.mjs';
import { syncAssets, assetNames } from '../../tools/ci/release.mjs';
import { validateMode, validateGate, validateAssets } from '../../tools/ci/orchestrate.mjs';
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
const quality = [{ name: 'quality / Quality', conclusion: 'success' }];
validateReusableRun(run, 'check', sha, quality, 'quality');
for (const patch of [
  { event: 'pull_request' },
  { head_branch: 'topic' },
  { path: 'other.yml' },
  { head_repository: { full_name: 'someone/fork' } },
  { head_sha: 'c'.repeat(40) },
  { conclusion: 'failure' },
  { conclusion: 'cancelled' },
  { status: 'in_progress' },
  { updated_at: new Date(Date.now() - 8 * 86400000).toISOString() },
])
  assert.throws(() => validateReusableRun({ ...run, ...patch }, 'check', sha, quality, 'quality'));
assert.throws(() => validateReusableRun(run, 'check', sha, [], 'quality'));
const failed = { ...run, id: 11, conclusion: 'failure', created_at: new Date().toISOString() };
assert.equal(latestRun([run, failed], 'check', sha), failed);
const rerun = {
  ...run,
  run_attempt: 2,
  conclusion: 'failure',
  updated_at: new Date(Date.now() + 1000).toISOString(),
};
assert.equal(latestRun([failed, rerun], 'check', sha), rerun);
assert.throws(() =>
  validateReusableRun(latestRun([run, failed], 'check', sha), 'check', sha, quality, 'quality'),
);
const codeql = { ...run, path: '.github/workflows/codeql.yml' };
const scan = {
  format: 2,
  repository,
  sha,
  tree: sha,
  language: 'actions',
  status: 'success',
  runId: '10',
  attempt: 1,
  seconds: 1,
  completedAt: new Date().toISOString(),
};
validateScan(scan, codeql, 'actions', sha);
for (const patch of [
  { tree: 'other' },
  { format: 1 },
  { sha: 'b'.repeat(40) },
  { status: 'failure' },
  { attempt: 2 },
  { completedAt: '2000-01-01' },
])
  assert.throws(() => validateScan({ ...scan, ...patch }, codeql, 'actions', sha));
assert.throws(() =>
  validateReusableRun(
    codeql,
    'codeql',
    sha,
    [{ name: 'CodeQL (actions)', conclusion: 'success' }],
    'codeql',
  ),
);
const artifact = {
  name: 'customer-payload',
  expired: false,
  expires_at: new Date(Date.now() + 86400000).toISOString(),
};
for (const values of [[], [artifact, artifact], [{ ...artifact, expired: true }]])
  assert.throws(() => availableArtifact(values, 'customer-payload'));
console.log('PASS same SHA reuse, latest failure, PR/fork/source/expiry and complete scan gates');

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
      attempt: 1,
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
const states = Object.fromEntries([...profiles, 'codeql'].map((name) => [name, 'success']));
const plan = { sha, reuse: {} };
validateGate(plan, records, states, digest);
for (const profile of [...profiles, 'codeql']) {
  for (const state of ['failure', 'cancelled', 'skipped'])
    assert.throws(() => validateGate(plan, records, { ...states, [profile]: state }, digest));
  if (profile !== 'codeql') {
    for (const patch of [{ runId: '99' }, { attempt: 2 }, { sha: 'c'.repeat(40) }, { tasks: [] }])
      assert.throws(() =>
        validateGate(
          plan,
          { ...records, [profile]: { ...records[profile], ...patch } },
          states,
          digest,
        ),
      );
  }
}
const reused = { sha, reuse: { quality: { reused: true, runId: '99', attempt: 2 } } };
validateGate(
  reused,
  { ...records, quality: { ...records.quality, runId: '99', attempt: 2 } },
  { ...states, quality: 'skipped' },
  digest,
);
assert.throws(() => validateGate(plan, {}, states, digest));
console.log(
  'PASS every regression gate, cancellation, missing evidence, different source/run/attempt',
);

validateMode('validate', '');
validateMode('publish', '');
validateMode('resume', '100');
for (const [mode, id] of [
  ['unknown', ''],
  ['resume', ''],
  ['publish', '1'],
  ['resume', '../1'],
])
  assert.throws(() => validateMode(mode, id));
// This guard runs before context, files or any GitHub command; validate cannot publish.
const rejected = spawnSync(process.execPath, ['tools/ci/release.mjs', 'publish'], {
  encoding: 'utf8',
  env: { ...process.env, RELEASE_MODE: 'validate', GH_TOKEN: '' },
  windowsHide: true,
});
assert.notEqual(rejected.status, 0);
assert.match(rejected.stderr, /RELEASE_PUBLISH_MODE_REQUIRED/);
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
console.log(
  'PASS validate performs no publishing, resume checks retained bytes before missing uploads',
);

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
  writeFileSync(path.join(assets, names[0]), 'tampered');
  assert.throws(() => validateAssets(assets, manifest), /TAMPERED/);
  console.log('PASS legacy/new candidate manifest and actual asset tampering');
} finally {
  assert.equal(path.dirname(assets), path.resolve(tmpdir()));
  rmSync(assets, { recursive: true, force: true });
}
