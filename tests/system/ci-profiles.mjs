import assert from 'node:assert/strict';
import {
  profiles,
  validateCatalog,
  expectedTasks,
  validateResult,
  checklistDigest,
  readJson,
} from '../../tools/ci/results.mjs';

const catalog = readJson('tests/suites.json');
validateCatalog(catalog);
assert.throws(() => validateCatalog({ ...catalog, unexpected: { newSuite: [] } }), /COVERAGE/);
const duplicate = structuredClone(profiles);
duplicate.groups.core.push('unit');
assert.throws(() => validateCatalog(catalog, duplicate), /COVERAGE/);
const missing = structuredClone(profiles);
delete missing.manual.installer;
assert.throws(() => validateCatalog(catalog, missing), /COVERAGE/);
assert.throws(() => expectedTasks('../core'), /PROFILE/);
const sha = 'a'.repeat(40),
  digest = checklistDigest();
for (const profile of ['quality', ...Object.keys(profiles.groups)]) {
  const record = {
    format: 2,
    repository: 'zhangheng2022/MetaExam',
    profile,
    sha,
    checklist: digest,
    status: 'success',
    restricted: true,
    completedAt: new Date().toISOString(),
    tasks: expectedTasks(profile).map((name) => ({
      name,
      status: 'success',
      exitCode: 0,
      completed: true,
      seconds: 0.1,
    })),
  };
  validateResult(record, { profile, sha, digest });
  for (const patch of [
    { sha: 'b'.repeat(40) },
    { checklist: 'old' },
    { repository: 'someone/fork' },
    { status: 'failure' },
    { format: 1 },
    { tasks: record.tasks.slice(1) },
    { completedAt: new Date(Date.now() - 8 * 86400000).toISOString() },
    {
      tasks: record.tasks.map((task, i) =>
        i === record.tasks.length - 1 ? { ...task, exitCode: 29 } : task,
      ),
    },
    { tasks: record.tasks.map((task, i) => (i === 0 ? { ...task, completed: false } : task)) },
  ])
    assert.throws(
      () => validateResult({ ...record, ...patch }, { profile, sha, digest }),
      /RESULT_INVALID/,
    );
  if (profile !== 'quality')
    assert.throws(
      () => validateResult({ ...record, restricted: false }, { profile, sha, digest }),
      /IDENTITY/,
    );
}
console.log(
  'PASS CI catalog coverage, exact task evidence, source/checklist identity, expiry, restricted execution and cleanup failure',
);
