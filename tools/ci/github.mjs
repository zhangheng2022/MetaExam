import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { repository } from './results.mjs';

export function gh(args) {
  return execFileSync('gh', args, {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 10 * 60 * 1000,
    maxBuffer: 32 * 1024 * 1024,
  });
}
export const api = (endpoint) => JSON.parse(gh(['api', `repos/${repository}/${endpoint}`]));
export const pages = (endpoint, key) =>
  JSON.parse(gh(['api', '--paginate', '--slurp', `repos/${repository}/${endpoint}`])).flatMap(
    (page) => (key ? page[key] : page),
  );
export function validId(value) {
  if (!/^[1-9]\d*$/.test(String(value ?? ''))) throw new Error('CI_RUN_ID_INVALID');
  return String(value);
}
export function availableArtifact(artifacts, name, now = Date.now()) {
  const matches = artifacts.filter((a) => a.name === name);
  if (
    matches.length !== 1 ||
    matches[0].expired ||
    !Number.isFinite(Date.parse(matches[0].expires_at)) ||
    Date.parse(matches[0].expires_at) <= now
  )
    throw new Error('CI_ARTIFACT_UNAVAILABLE');
  return matches[0];
}
export function artifacts(id) {
  return pages(`actions/runs/${validId(id)}/artifacts?per_page=100`, 'artifacts');
}
export function jobs(id) {
  return pages(`actions/runs/${validId(id)}/jobs?per_page=100`, 'jobs');
}
export function download(id, name, directory) {
  availableArtifact(artifacts(id), name);
  mkdirSync(directory, { recursive: false });
  gh(['run', 'download', validId(id), '--repo', repository, '--name', name, '--dir', directory]);
}
export function sourceRun(run, workflow, sha) {
  return (
    run.head_repository?.full_name === repository &&
    run.head_branch === 'master' &&
    ['push', 'workflow_dispatch'].includes(run.event) &&
    run.path === `.github/workflows/${workflow}.yml` &&
    run.head_sha === sha &&
    /^[a-f0-9]{40}$/.test(sha)
  );
}
