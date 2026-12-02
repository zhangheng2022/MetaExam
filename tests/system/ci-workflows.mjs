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
const check = workflows['check.yml'];
assert.deepEqual(
  Object.keys(workflows)
    .filter((name) => !Object.hasOwn(workflows[name].on, 'workflow_call'))
    .sort(),
  ['check.yml', 'release.yml'],
);
assert.deepEqual(Object.keys(check.on).sort(), [
  'pull_request',
  'push',
  'schedule',
  'workflow_dispatch',
]);
assert.deepEqual(check.on.push.branches, ['master']);
assert.deepEqual(check.on.pull_request.branches, ['master']);
assert.equal(check.on.schedule[0].cron, '23 2 * * 1');
assert.equal(check.on.workflow_dispatch.inputs.full.default, 'false');
assert.equal(check.concurrency['cancel-in-progress'], 'true');
assert.deepEqual(Object.keys(check.jobs).sort(), ['codeql', 'full', 'quality', 'tools-cache']);
assert.equal(check.jobs.quality.if, "github.event_name != 'schedule'");
assert.equal(
  check.jobs.codeql.if,
  "github.event_name == 'pull_request' || github.event_name == 'schedule'",
);
assert.equal(check.jobs.full.if, "github.event_name == 'workflow_dispatch' && inputs.full");
assert.equal(check.jobs['tools-cache'].if, "github.event_name == 'schedule'");
assert.deepEqual(release.jobs.regression.strategy.matrix.profile, [
  'authoring',
  'assessment',
  'maintenance',
  'coverage',
]);
assert.deepEqual(check.jobs.full.strategy.matrix.profile, [
  'core',
  ...release.jobs.regression.strategy.matrix.profile,
]);
assert.deepEqual(workflows['_codeql.yml'].jobs.analyze.strategy.matrix.language, [
  'javascript-typescript',
  'actions',
]);
for (const job of ['quality', 'core', 'codeql', 'regression']) {
  assert.equal(release.jobs[job].needs, 'preflight');
  assert.equal(release.jobs[job].if, undefined);
}
for (const job of ['build', 'verify_resume'])
  assert.deepEqual(release.jobs[job].needs, ['preflight', 'quality', 'core', 'codeql']);
assert.equal(release.jobs.build.if, "inputs.mode != 'resume'");
assert.equal(release.jobs.verify_resume.if, "inputs.mode == 'resume'");
assert.match(release.jobs.candidate.if, /!cancelled\(\)/);
assert.ok(release.jobs.candidate.needs.includes('regression'));
assert.match(release.jobs.publish.if, /inputs.mode != 'validate'/);
assert.match(release.jobs.publish.if, /always\(\) && !cancelled\(\)/);
assert.deepEqual(release.jobs.publish.needs, ['preflight', 'candidate']);
// Both orchestrator commands load the compiled Node runtime when importing the baseline verifier.
for (const name of ['preflight', 'candidate']) {
  const setup = release.jobs[name].steps.find((step) => step.uses === './.github/actions/setup');
  assert.ok(setup);
  assert.equal(setup.with?.dependencies ?? 'true', 'true');
}
const resume = JSON.stringify(release.jobs.verify_resume);
assert.doesNotMatch(resume, /package:win|package:issuer|signing\.ps1 -Action Import|secrets\./);
assert.match(resume, /verification-certificate/);
assert.match(resume, /restore-candidate/);
assert.deepEqual(release.jobs.candidate.needs, [
  'preflight',
  'quality',
  'core',
  'codeql',
  'regression',
  'build',
  'verify_resume',
]);
assert.ok(
  release.jobs.candidate.steps.some((step) => step.env?.CI_GATE_STATES === '${{ toJSON(needs) }}'),
);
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
assert.deepEqual(Object.keys(cacheWorkflow.on), ['workflow_call']);
const cache = cacheWorkflow.jobs.tools;
assert.match(cache.if, /github.ref == 'refs\/heads\/master'/);
assert.match(cache.if, /github.event_name == 'schedule'/);
assert.equal(cache.steps[0].with.ref, '${{ github.sha }}');
const [, lookup, prepare, save] = cache.steps;
assert.equal(lookup.with['lookup-only'], 'true');
assert.equal(lookup.with.path, save.with.path);
assert.equal(lookup.with.key, save.with.key);
assert.equal(prepare.with.dependencies, 'false');
assert.equal(prepare.if, "steps.lookup.outputs.cache-hit != 'true'");
assert.equal(save.if, prepare.if);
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
