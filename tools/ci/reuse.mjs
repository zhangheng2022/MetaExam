import { mkdirSync, copyFileSync } from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { api, pages, jobs, download, sourceRun } from './github.mjs';
import { readJson, validateResult, checklistDigest } from './results.mjs';

export function latestRun(runs, workflow, sha) {
  return runs
    .filter((run) => sourceRun(run, workflow, sha))
    .sort(
      (a, b) =>
        Date.parse(b.updated_at ?? b.created_at) - Date.parse(a.updated_at ?? a.created_at) ||
        Number(b.id) - Number(a.id),
    )[0];
}
export function validateReusableRun(run, workflow, sha, list, profile) {
  if (
    !run ||
    !sourceRun(run, workflow, sha) ||
    run.status !== 'completed' ||
    run.conclusion !== 'success' ||
    !Number.isFinite(Date.parse(run.updated_at)) ||
    Date.now() - Date.parse(run.updated_at) > 7 * 86400000 ||
    Date.parse(run.updated_at) > Date.now() + 60000
  )
    throw new Error('CI_REUSE_RUN_INVALID');
  const names =
    profile === 'codeql'
      ? ['CodeQL (javascript-typescript)', 'CodeQL (actions)']
      : [profile === 'quality' ? 'Quality' : 'Regression (core)'];
  for (const name of names) {
    const matches = list.filter((job) => job.name === name || job.name.endsWith(' / ' + name));
    if (matches.length !== 1 || matches[0].conclusion !== 'success')
      throw new Error('CI_REUSE_JOB_INVALID');
  }
}
export async function reuseChecks(sha) {
  const receipt = {};
  const digest = checklistDigest();
  mkdirSync('.local/ci-reuse', { recursive: true });
  mkdirSync('artifacts/ci-results', { recursive: true });
  for (const profile of ['quality', 'core', 'codeql']) {
    const workflow = profile === 'codeql' ? 'codeql' : 'check';
    // Inspect the latest matching run once; never fall back to an older success.
    const runs = pages(
      `actions/workflows/${workflow}.yml/runs?head_sha=${sha}&per_page=100`,
      'workflow_runs',
    );
    const run = latestRun(runs, workflow, sha);
    try {
      validateReusableRun(run, workflow, sha, run ? jobs(run.id) : [], profile);
      if (profile === 'codeql') {
        const tree = execFileSync('git', ['rev-parse', sha + '^{tree}'], {
          encoding: 'utf8',
          windowsHide: true,
        }).trim();
        for (const language of ['javascript-typescript', 'actions']) {
          const folder = path.resolve('.local/ci-reuse', 'codeql-' + language + '-' + run.id);
          download(run.id, 'ci-codeql-' + language, folder);
          validateScan(
            readJson(path.join(folder, 'codeql-' + language + '.json')),
            run,
            language,
            tree,
          );
        }
      } else {
        const folder = path.resolve('.local/ci-reuse', profile + '-' + run.id);
        download(run.id, 'ci-' + profile, folder);
        const record = readJson(path.join(folder, profile + '.json'));
        validateResult(record, { profile, sha, digest });
        if (
          String(record.runId) !== String(run.id) ||
          String(record.attempt) !== String(run.run_attempt)
        )
          throw new Error('CI_REUSE_RECORD_OWNER');
        copyFileSync(path.join(folder, profile + '.json'), `artifacts/ci-results/${profile}.json`);
      }
      receipt[profile] = { reused: true, runId: String(run.id), attempt: run.run_attempt };
    } catch {
      receipt[profile] = { reused: false, runId: run ? String(run.id) : null };
    }
  }
  return receipt;
}
export function validateScan(record, run, language, tree) {
  if (
    record.format !== 2 ||
    record.repository !== 'zhangheng2022/MetaExam' ||
    record.sha !== run.head_sha ||
    record.tree !== tree ||
    record.language !== language ||
    record.status !== 'success' ||
    String(record.runId) !== String(run.id) ||
    record.attempt !== run.run_attempt ||
    !Number.isFinite(record.seconds) ||
    record.seconds < 0 ||
    !Number.isFinite(Date.parse(record.completedAt)) ||
    Date.now() - Date.parse(record.completedAt) > 7 * 86400000 ||
    Date.parse(record.completedAt) > Date.now() + 60000
  )
    throw new Error('CI_SCAN_RECORD_INVALID');
}
export function recheckReuse(evidence, sha, profile) {
  const run = api(`actions/runs/${evidence.runId}`);
  const workflow = profile === 'codeql' ? 'codeql' : 'check';
  const latest = latestRun(
    pages(`actions/workflows/${workflow}.yml/runs?head_sha=${sha}&per_page=100`, 'workflow_runs'),
    workflow,
    sha,
  );
  if (String(latest?.id) !== String(run.id)) throw new Error('CI_REUSE_SUPERSEDED');
  validateReusableRun(run, workflow, sha, jobs(run.id), profile);
  if (run.run_attempt !== evidence.attempt) throw new Error('CI_REUSE_ATTEMPT_CHANGED');
}
