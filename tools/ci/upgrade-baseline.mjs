import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { validateSourceRun } from './release.mjs';
import { readRelease, compareVersions } from '../../installer/runtime/release.mjs';
import * as github from './github.mjs';

export function orderedReleases(releases, current) {
  return releases
    .filter(
      (release) =>
        !release.draft &&
        /^v\d+\.\d+\.\d+$/.test(release.tag_name) &&
        compareVersions(release.tag_name.slice(1), current) < 0,
    )
    .sort((a, b) => compareVersions(b.tag_name.slice(1), a.tag_name.slice(1)));
}
export function inspectBaseline(id, current, client = github) {
  const run = client.api(`actions/runs/${github.validId(id)}`);
  // A later successful resume can publish a build whose original upload failed.
  // Trust successful build/candidate jobs below, never a cancelled/incomplete run.
  if (run.status !== 'completed' || !['success', 'failure'].includes(run.conclusion))
    throw new Error('UPGRADE_BASELINE_RUN_FAILED');
  validateSourceRun(run, client.jobs(id), run.head_sha, false);
  const source = client.api(`contents/package.json?ref=${run.head_sha}`);
  const version = JSON.parse(Buffer.from(source.content, 'base64').toString('utf8')).version;
  validateBaseline(client.artifacts(id), version, current);
  return { runId: String(id), version, sha: run.head_sha };
}
export function resolveBaseline(explicit, current, client = github) {
  if (explicit) return inspectBaseline(explicit, current, client);
  const releases = orderedReleases(client.pages('releases?per_page=100'), current);
  const runs = client.pages(
    'actions/workflows/release.yml/runs?event=workflow_dispatch&per_page=100',
    'workflow_runs',
  );
  for (const release of releases) {
    const asset = release.assets?.find((item) => item.name === 'release-manifest.json');
    if (!asset) continue;
    const content = client.gh([
      'api',
      `repos/zhangheng2022/MetaExam/releases/assets/${asset.id}`,
      '-H',
      'Accept: application/octet-stream',
    ]);
    let manifest;
    try {
      manifest = JSON.parse(content);
    } catch {
      console.warn(`Skipping invalid release manifest for ${release.tag_name}`);
      continue;
    }
    if (
      !manifest ||
      typeof manifest !== 'object' ||
      Array.isArray(manifest) ||
      manifest.tag !== release.tag_name ||
      manifest.customer !== release.tag_name.slice(1) ||
      typeof manifest.sha !== 'string' ||
      !/^[a-f0-9]{40}$/.test(manifest.sha) ||
      (manifest.candidateRunId !== undefined &&
        (!['number', 'string'].includes(typeof manifest.candidateRunId) ||
          !/^[1-9]\d*$/.test(String(manifest.candidateRunId))))
    ) {
      console.warn(`Skipping invalid release manifest for ${release.tag_name}`);
      continue;
    }
    const candidates = manifest.candidateRunId
      ? runs.filter((run) => String(run.id) === String(manifest.candidateRunId))
      : runs
          .filter((run) => run.head_sha === manifest.sha)
          .sort((a, b) => Number(b.id) - Number(a.id));
    for (const run of candidates) {
      try {
        const baseline = inspectBaseline(run.id, current, client);
        if (baseline.version === manifest.customer && baseline.sha === manifest.sha)
          return baseline;
      } catch (error) {
        if (
          ![
            'UPGRADE_BASELINE_RUN_FAILED',
            'RELEASE_SOURCE_RUN_INVALID',
            'UPGRADE_BASELINE_UNAVAILABLE',
            'UPGRADE_BASELINE_NOT_OLDER',
          ].includes(error.message)
        )
          throw error;
      }
    }
  }
  throw new Error('UPGRADE_BASELINE_UNAVAILABLE');
}

export function validateBaseline(artifacts, previous, current, now = Date.now()) {
  const candidates = artifacts.filter((a) => a.name === 'customer-payload');
  if (
    candidates.length !== 1 ||
    candidates[0].expired ||
    !Number.isFinite(Date.parse(candidates[0].expires_at)) ||
    Date.parse(candidates[0].expires_at) <= now
  )
    throw new Error('UPGRADE_BASELINE_UNAVAILABLE');
  if (!/^\d+\.\d+\.\d+$/.test(previous) || compareVersions(previous, current) >= 0)
    throw new Error('UPGRADE_BASELINE_NOT_OLDER');
}
export function createBaselineArchive(root) {
  const archive = path.join(root, 'artifacts/upgrade-baseline-archive');
  mkdirSync(path.dirname(archive), { recursive: true });
  // A fresh runner has no artifacts parent; an existing download must still fail closed.
  mkdirSync(archive);
  return archive;
}
async function main() {
  const id = process.env.UPGRADE_BASELINE_RUN_ID;
  if (!/^[1-9]\d*$/.test(id ?? '')) throw new Error('UPGRADE_BASELINE_RUN_REQUIRED');
  const repository = 'zhangheng2022/MetaExam';
  const gh = (args) =>
    execFileSync('gh', args, {
      encoding: 'utf8',
      windowsHide: true,
      timeout: args[0] === 'run' ? 10 * 60 * 1000 : 60000,
    });
  const api = (endpoint) => JSON.parse(gh(['api', `repos/${repository}/${endpoint}`]));
  const run = api(`actions/runs/${id}`);
  const jobs = api(`actions/runs/${id}/jobs?per_page=100`).jobs;
  validateSourceRun(run, jobs, run.head_sha, false);
  const artifacts = JSON.parse(
    gh([
      'api',
      '--paginate',
      '--slurp',
      `repos/${repository}/actions/runs/${id}/artifacts?per_page=100`,
    ]),
  ).flatMap((page) => page.artifacts);
  const source = api(`contents/package.json?ref=${run.head_sha}`);
  const previous = JSON.parse(Buffer.from(source.content, 'base64').toString('utf8')).version;
  const current = JSON.parse(readFileSync('package.json', 'utf8')).version;
  validateBaseline(artifacts, previous, current);
  console.log(`UPGRADE_BASELINE_AVAILABLE: run=${id} version=${previous} commit=${run.head_sha}`);
  if (process.argv.includes('--check')) return;
  const archive = createBaselineArchive(process.cwd());
  const target = path.resolve('artifacts/upgrade-baseline');
  // Never overwrite or synthesize historical payloads from current source.
  gh(['run', 'download', id, '--repo', repository, '--name', 'customer-payload', '--dir', archive]);
  mkdirSync(target);
  execFileSync('tar.exe', ['-xzf', path.join(archive, 'customer-payload.tgz'), '-C', target], {
    windowsHide: true,
  });
  const baseline = await readRelease(target);
  if (baseline.version !== previous) throw new Error('UPGRADE_BASELINE_SOURCE_MISMATCH');
  console.log(
    `UPGRADE_BASELINE_VERIFIED: run=${id} version=${baseline.version} buildId=${baseline.buildId}`,
  );
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href)
  await main();
