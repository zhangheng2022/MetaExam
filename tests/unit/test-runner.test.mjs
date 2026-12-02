import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'vitest';
import { profiles, validateCatalog } from '../../tools/ci/results.mjs';
import { runSteps, suites, testPlan } from '../../tools/testing/run.mjs';

const root = path.resolve(import.meta.dirname, '../..');

test('CLI lists categories and rejects unknown suites without running a test', () => {
  const invoke = (args) =>
    spawnSync(process.execPath, [path.join(root, 'tools/testing/run.mjs'), ...args], {
      cwd: tmpdir(),
      encoding: 'utf8',
      windowsHide: true,
    });
  const listed = invoke(['--list']);
  assert.equal(listed.status, 0, listed.stderr);
  for (const group of Object.keys(suites)) assert.ok(listed.stdout.includes(group));
  assert.ok(!listed.stdout.includes('[test]'));
  for (const name of ['not-a-suite', '__proto__', 'constructor']) {
    const result = invoke([name]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /未知测试/);
    assert.ok(!result.stdout.includes('[test]'));
  }
});

test('default unit selection and final-stage arguments keep previous pnpm semantics', () => {
  assert.throws(() => runSteps([]), /TEST_PLAN_EMPTY/);
  assert.throws(() => runSteps([[]]), /TEST_STEP_EMPTY/);
  assert.deepEqual(testPlan([]), suites['基础与开发'].unit);
  const plan = testPlan(['--', 'package', '--packaged', 'path with spaces', '$literal; & text']);
  const original = suites['安装与交付'].package;
  assert.deepEqual(plan.slice(0, -1), original.slice(0, -1));
  assert.deepEqual(plan.at(-1), [
    ...original.at(-1),
    '--packaged',
    'path with spaces',
    '$literal; & text',
  ]);
  assert.deepEqual(testPlan(['dev', '--startup-only']).at(-1), [
    'node',
    'tests/system/dev.mjs',
    '--startup-only',
  ]);
});

test('real subprocesses preserve arguments and stop on the first nonzero exit', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'metaexam-test-runner-'));
  try {
    const argument = '中文 path with spaces "quotes" $literal; & text';
    assert.equal(
      runSteps(
        [
          [
            'node',
            '-e',
            "require('node:fs').writeFileSync('args.json',JSON.stringify(process.argv.slice(1)))",
            argument,
          ],
          ['node', '-e', 'process.exit(23)'],
          ['node', '-e', "require('node:fs').writeFileSync('unexpected','ran')"],
        ],
        directory,
      ),
      23,
    );
    assert.deepEqual(JSON.parse(readFileSync(path.join(directory, 'args.json'), 'utf8')), [
      argument,
    ]);
    assert.throws(() => readFileSync(path.join(directory, 'unexpected')), { code: 'ENOENT' });
    assert.equal(runSteps([['node', '-e', 'process.exit(0)']], directory), 0);
    assert.equal(runSteps([['node', '-e', 'process.exit(0)']], path.join(directory, 'missing')), 1);
  } finally {
    assert.equal(path.dirname(directory), tmpdir());
    rmSync(directory, { recursive: true, force: true });
  }
});

test('installer compatibility aliases and CI selections resolve to retained suites', () => {
  const scripts = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).scripts;
  for (const name of ['compatibility', 'installer-result', 'installer-startup', 'prerequisites'])
    assert.equal(scripts[`test:${name}`], `node tools/testing/run.mjs ${name}`);
  const verify = readFileSync(path.join(root, 'tools/ci/verify.ps1'), 'utf8');
  assert.match(verify, /foreach \(\$task in \$selected\)/);
  assert.match(verify, /else \{ Task @\('test',\$task\) \}/);
  validateCatalog(suites);
  for (const name of [
    ...profiles.quality,
    ...Object.values(profiles.groups).flat(),
    ...Object.keys(profiles.manual),
  ]) {
    const plan = testPlan([name]);
    assert.ok(plan.length);
    for (const argument of plan.flat().filter((value) => value.startsWith('tests/'))) {
      assert.ok(existsSync(path.join(root, argument)), `测试入口不存在：${argument}`);
      assert.match(argument, /^tests\/(unit|integration|component|e2e|desktop|system)\//);
    }
  }
});
