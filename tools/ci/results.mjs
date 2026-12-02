import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, mkdirSync, writeFileSync, appendFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const repository = 'zhangheng2022/MetaExam';
export const readJson = (file) => JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
export const profiles = readJson(new URL('./profiles.json', import.meta.url));
export const qualitySteps = ['ci', 'build', 'types', 'lint', 'format', 'unit'];
export function validateCatalog(catalog, config = profiles) {
  const known = Object.values(catalog).flatMap(Object.keys);
  const selected = [
    ...config.quality,
    ...Object.values(config.groups).flat(),
    ...Object.keys(config.manual),
  ];
  if (
    config.format !== 1 ||
    new Set(selected).size !== selected.length ||
    selected.length !== known.length ||
    selected.some((name) => !known.includes(name)) ||
    Object.values(config.manual).some((reason) => typeof reason !== 'string' || !reason.trim())
  )
    throw new Error('CI_SUITE_COVERAGE_INVALID');
}
export function expectedTasks(profile) {
  if (profile === 'quality') return qualitySteps;
  if (!Object.hasOwn(profiles.groups, profile)) throw new Error('CI_PROFILE_INVALID');
  return [
    'db:start',
    'browser',
    ...profiles.groups[profile].map((name) => 'test ' + name),
    'db:stop',
  ];
}
export function checklistDigest(root = process.cwd()) {
  const walk = (dir) =>
    readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((entry) => {
      if (entry.isSymbolicLink()) throw new Error('CI_CHECKLIST_LINK');
      const file = dir + '/' + entry.name;
      return entry.isDirectory() ? walk(file) : [file];
    });
  const files = [
    ...walk('tools/ci'),
    ...walk('.github/workflows'),
    ...walk('.github/actions'),
    ...walk('tools/testing'),
    ...walk('tools/security'),
    ...walk('tests'),
    'vitest.config.mts',
    'playwright.config.mts',
    'package.json',
    'pnpm-lock.yaml',
    'toolchain.lock.json',
  ];
  const hash = createHash('sha256');
  for (const file of files.sort())
    hash
      .update(file)
      .update('\0')
      .update(readFileSync(path.join(root, file)))
      .update('\0');
  return hash.digest('hex');
}
export function validateResult(
  record,
  { profile, sha, digest, now = Date.now(), allowExpired = false },
) {
  const tasks = expectedTasks(profile);
  if (
    record.format !== 2 ||
    record.repository !== repository ||
    record.profile !== profile ||
    record.sha !== sha ||
    record.checklist !== digest ||
    record.status !== 'success' ||
    !Number.isFinite(Date.parse(record.completedAt)) ||
    Date.parse(record.completedAt) > now + 60000 ||
    (!allowExpired && now - Date.parse(record.completedAt) > 7 * 86400000) ||
    !Array.isArray(record.tasks) ||
    record.tasks.length !== tasks.length ||
    record.tasks.some(
      (task, index) =>
        task.name !== tasks[index] ||
        task.status !== 'success' ||
        task.exitCode !== 0 ||
        !task.completed ||
        !Number.isFinite(task.seconds) ||
        task.seconds < 0,
    )
  )
    throw new Error('CI_RESULT_INVALID');
  if (profile !== 'quality' && record.restricted !== true)
    throw new Error('CI_IDENTITY_UNVERIFIED');
  return record;
}
export function writeResult(profile, tasks, restricted = false, failed = false) {
  expectedTasks(profile);
  const sha =
    process.env.RELEASE_SOURCE_SHA ??
    process.env.GITHUB_SHA ??
    execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', windowsHide: true }).trim();
  if (!/^[a-f0-9]{40}$/.test(sha)) throw new Error('CI_SOURCE_INVALID');
  const result = {
    format: 2,
    repository,
    profile,
    sha,
    checklist: checklistDigest(),
    runId: process.env.GITHUB_RUN_ID ?? null,
    attempt: process.env.GITHUB_RUN_ATTEMPT ?? null,
    completedAt: new Date().toISOString(),
    status: 'failure',
    restricted,
    tasks,
  };
  try {
    validateResult({ ...result, status: 'success' }, { profile, sha, digest: result.checklist });
    result.status = 'success';
  } catch {
    /* Retain a bounded failure record. */
  }
  if (failed) result.status = 'failure';
  mkdirSync('artifacts/ci-results', { recursive: true });
  writeFileSync(`artifacts/ci-results/${profile}.json`, JSON.stringify(result, null, 2) + '\n');
  // Deliberately reconstruct a bounded log; never upload raw subprocess output.
  const names = expectedTasks(profile);
  writeFileSync(
    `artifacts/ci-results/${profile}.log`,
    tasks
      .map(
        (task) =>
          `${names.includes(task.name) ? task.name : 'unknown-task'}: ${task.status === 'success' ? 'success' : 'failure'}; completed=${task.completed === true}; exit=${Number.isInteger(task.exitCode) ? task.exitCode : 'unknown'}; seconds=${Number.isFinite(task.seconds) ? task.seconds : 'unknown'}`,
      )
      .join('\n') + '\n',
  );
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      `\n### ${profile}: ${result.status}\n\n` +
        tasks.map((t) => `- ${t.name}: ${t.status} (${t.seconds}s)`).join('\n') +
        '\n',
    );
  return result;
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  validateCatalog(readJson('tests/suites.json'));
  const [command, profile] = process.argv.slice(2);
  if (command === 'catalog') console.log('CI_SUITE_COVERAGE_OK');
  else if (command === 'quality') {
    const steps = JSON.parse(process.env.CI_STEPS ?? '{}');
    const tasks = qualitySteps.map((name) => {
      const failure = { name, status: 'failure', exitCode: 1, completed: false, seconds: 0 };
      if (steps[name]?.outcome !== 'success') return failure;
      try {
        return readJson(`.local/quality-${name}.json`);
      } catch {
        return failure;
      }
    });
    if (writeResult('quality', tasks).status !== 'success') process.exitCode = 1;
  } else if (command === 'record') {
    const value = readJson(`.local/ci-${profile}-tasks.json`);
    if (
      writeResult(profile, value.tasks, value.restricted, process.env.CI_PROCESS_EXIT !== '0')
        .status !== 'success'
    )
      process.exitCode = 1;
  } else if (command === 'verify') {
    const record = readJson(`artifacts/ci-results/${profile}.json`);
    validateResult(record, {
      profile,
      sha: process.env.RELEASE_SOURCE_SHA ?? process.env.GITHUB_SHA ?? record.sha,
      digest: checklistDigest(),
    });
    console.log('CI_RESULT_VERIFIED: ' + profile);
  } else throw new Error('CI_RESULT_COMMAND_INVALID');
}
