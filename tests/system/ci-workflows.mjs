import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { parsers } from 'prettier/plugins/yaml';

// Use the already locked YAML parser; inspect structure rather than matching indentation.
function value(node) {
  if (!node) return null;
  if (node.type === 'mapping') {
    const result = {};
    for (const item of node.children) {
      const key = value(item.children[0]);
      assert.ok(!Object.hasOwn(result, key), 'duplicate YAML key: ' + key);
      result[key] = value(item.children[1]);
    }
    return result;
  }
  if (['sequence', 'flowSequence'].includes(node.type)) return node.children.map(value);
  if (Object.hasOwn(node, 'value')) return node.value;
  return value(node.children?.[0]);
}
const workflows = {};
for (const file of readdirSync('.github/workflows')) {
  const ast = parsers.yaml.parse(readFileSync('.github/workflows/' + file, 'utf8'));
  const document = ast.children[0].children.find((node) => node.type === 'documentBody');
  const workflow = value(document);
  workflows[file] = workflow;
  assert.ok(!Object.hasOwn(workflow.on, 'workflow_run'));
  assert.ok(!Object.hasOwn(workflow.on, 'pull_request_target'));
  for (const [name, job] of Object.entries(workflow.jobs)) {
    if (job.permissions?.contents === 'write')
      assert.equal(file + ':' + name, 'release.yml:publish');
    if (job.environment) assert.equal(file + ':' + name, 'release.yml:build');
    if (job.uses) assert.match(job.uses, /^\.\/\.github\/workflows\/_/);
    for (const step of job.steps ?? []) {
      if (step.uses && !step.uses.startsWith('./')) assert.match(step.uses, /@[0-9a-f]{40}$/);
      if (JSON.stringify(step).includes('secrets.'))
        assert.equal(file + ':' + name, 'release.yml:build');
    }
  }
}
const release = workflows['release.yml'];
assert.deepEqual(Object.keys(release.on), ['workflow_dispatch']);
const inputs = release.on.workflow_dispatch.inputs;
assert.deepEqual(Object.keys(inputs).sort(), ['baseline_run_id', 'mode', 'resume_run_id']);
assert.equal(inputs.mode.default, 'validate');
assert.deepEqual(inputs.mode.options, ['validate', 'publish', 'resume']);
assert.equal(release.concurrency['cancel-in-progress'], 'false');
assert.equal(release.jobs.regression.strategy['max-parallel'], '3');
assert.deepEqual(release.jobs.regression.strategy.matrix.profile, [
  'authoring',
  'assessment',
  'maintenance',
]);
assert.match(release.jobs.candidate.if, /!cancelled\(\)/);
assert.ok(release.jobs.candidate.needs.includes('regression'));
assert.match(release.jobs.publish.if, /inputs.mode != 'validate'/);
assert.match(release.jobs.publish.if, /always\(\) && !cancelled\(\)/);
assert.deepEqual(release.jobs.publish.needs, ['preflight', 'candidate']);
const resume = JSON.stringify(release.jobs.verify_resume);
assert.doesNotMatch(resume, /package:win|package:issuer|signing\.ps1 -Action Import|secrets\./);
assert.match(resume, /verification-certificate/);
assert.match(resume, /restore-candidate/);
for (const name of ['check.yml', 'release.yml'])
  for (const profile of ['quality', 'core', 'coverage'])
    assert.ok(workflows[name].jobs[profile].uses);
assert.ok(release.jobs.candidate.needs.includes('coverage'));
assert.match(release.jobs.candidate.if, /needs.coverage.result == 'success'/);
for (const name of ['_quality.yml', '_regression.yml']) {
  const workflow = workflows[name];
  assert.equal(workflow.on.workflow_call.inputs.verifier_sha, undefined);
  for (const job of Object.values(workflow.jobs)) {
    const checkout = job.steps.find((step) => step.uses?.startsWith('actions/checkout@'));
    assert.equal(checkout.with.ref, '${{ github.sha }}');
    assert.equal(checkout.with['persist-credentials'], 'false');
  }
}
const setup = readFileSync('.github/actions/setup/action.yml', 'utf8');
assert.match(setup, /actions\/cache\/restore@[a-f0-9]{40}/);
assert.doesNotMatch(setup, /actions\/cache@|actions\/cache\/save@/);
const cacheWorkflow = workflows['_tools-cache.yml'];
assert.deepEqual(Object.keys(cacheWorkflow.on).sort(), ['push', 'workflow_dispatch']);
assert.deepEqual(cacheWorkflow.on.push.branches, ['master']);
assert.ok(cacheWorkflow.on.push.paths.includes('toolchain.lock.json'));
for (const profile of ['quality', 'core', 'coverage', 'full']) {
  assert.equal(workflows['check.yml'].jobs[profile].needs, undefined);
}
for (const profile of ['core', 'coverage', 'regression']) {
  assert.equal(release.jobs[profile].needs, 'preflight');
}
const cache = cacheWorkflow.jobs.tools;
assert.match(cache.if, /github.ref == 'refs\/heads\/master'/);
assert.match(cache.if, /github.event_name == 'push'/);
assert.match(cache.if, /github.event_name == 'workflow_dispatch'/);
assert.equal(cache.steps[0].with.ref, '${{ github.sha }}');
assert.equal(cache.steps[1].with.dependencies, 'false');
assert.match(cache.steps.at(-1).uses, /^actions\/cache\/save@/);
const verification = readFileSync('.github/actions/verification-source/action.yml', 'utf8');
assert.match(verification, /ORIGINAL_SOURCE_CONTEXT_INVALID/);
assert.match(verification, /merge-base --is-ancestor/);
assert.ok(
  verification.indexOf('merge-base --is-ancestor') < verification.indexOf('git checkout --detach'),
);
console.log(
  'PASS parsed workflow topology, trigger/permission isolation, cancellation, validate and original-byte resume',
);
