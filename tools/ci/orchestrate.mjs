import {
  appendFileSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  copyFileSync,
  readdirSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import * as github from './github.mjs';
import { repository, readJson, checklistDigest, validateResult } from './results.mjs';
import { validatePreflight, validateSourceRun, assetNames, validateVersions } from './release.mjs';
import { resolveBaseline } from './upgrade-baseline.mjs';
import { reuseChecks, recheckReuse } from './reuse.mjs';

const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const write = (file, value) => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
};
function output(name, value) {
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`);
}
export function validateMode(mode, resume) {
  if (!['validate', 'publish', 'resume'].includes(mode) || (mode === 'resume') !== !!resume)
    throw new Error('RELEASE_MODE_INVALID');
  if (resume) github.validId(resume);
}
export function validateAssets(directory, manifest) {
  validateVersions(manifest.customer, manifest.issuer, manifest.customer, manifest.issuer);
  if (manifest.format !== undefined && manifest.format !== 2)
    throw new Error('CANDIDATE_FORMAT_UNSUPPORTED');
  const names = assetNames(manifest.customer, manifest.issuer);
  if (
    !/^[a-f0-9]{40}$/.test(manifest.sha ?? '') ||
    manifest.tag !== 'v' + manifest.customer ||
    JSON.stringify(Object.keys(manifest.files ?? {}).sort()) !== JSON.stringify(names) ||
    JSON.stringify(readdirSync(directory).sort()) !==
      JSON.stringify([...names, 'release-manifest.json'].sort())
  )
    throw new Error('CANDIDATE_ASSETS_INVALID');
  for (const name of names) {
    if (manifest.files[name] !== hash(readFileSync(path.join(directory, name))))
      throw new Error('CANDIDATE_ASSET_TAMPERED');
    if (
      name.endsWith('.exe') &&
      readFileSync(path.join(directory, name + '.sha256'), 'utf8').trim() !==
        `${manifest.files[name]}  ${name}`
    )
      throw new Error('CANDIDATE_CHECKSUM_INVALID');
  }
}
export function validateGate(plan, records, states, digest) {
  const required = [
    'quality',
    'core',
    'codeql',
    'authoring',
    'assessment',
    'maintenance',
    'coverage',
    'product',
  ];
  for (const profile of required) {
    const reused = plan.reuse[profile]?.reused === true;
    const state = states[profile];
    if ((reused && state !== 'skipped') || (!reused && state !== 'success'))
      throw new Error('CANDIDATE_GATE_FAILED: ' + profile);
    if (profile !== 'codeql') {
      validateResult(records[profile], { profile, sha: plan.sha, digest });
      const expected = reused ? plan.reuse[profile].runId : String(process.env.GITHUB_RUN_ID);
      if (String(records[profile].runId) !== expected) throw new Error('CANDIDATE_RESULT_OWNER');
      const attempt = reused ? plan.reuse[profile].attempt : Number(process.env.GITHUB_RUN_ATTEMPT);
      if (Number(records[profile].attempt) !== attempt) throw new Error('CANDIDATE_RESULT_ATTEMPT');
    }
  }
}
async function plan() {
  const mode = process.env.RELEASE_MODE,
    resume = process.env.RESUME_RUN_ID;
  validateMode(mode, resume);
  if (
    process.env.GITHUB_REPOSITORY !== repository ||
    process.env.GITHUB_REF !== 'refs/heads/master'
  )
    throw new Error('RELEASE_CONTEXT_INVALID');
  let sha = process.env.GITHUB_SHA,
    candidateRunId = null,
    original;
  if (!/^[a-f0-9]{40}$/.test(sha ?? '')) throw new Error('RELEASE_SOURCE_INVALID');
  if (resume) {
    const run = github.api(`actions/runs/${github.validId(resume)}`);
    sha = validateSourceRun(run, github.jobs(resume), sha, true);
    const comparison = github.api(`compare/${sha}...${process.env.GITHUB_SHA}`);
    if (!['ahead', 'identical'].includes(comparison.status))
      throw new Error('ORIGINAL_SOURCE_NOT_ANCESTOR');
    candidateRunId = String(resume);
    mkdirSync('.local/ci-resume', { recursive: true });
    const folder = path.resolve('.local/ci-resume/assets');
    github.download(resume, 'release-assets', folder);
    original = readJson(path.join(folder, 'release-manifest.json'));
    validateAssets(folder, original);
    if (original.sha !== sha) throw new Error('CANDIDATE_SOURCE_MISMATCH');
    github.availableArtifact(github.artifacts(resume), 'customer-payload');
  }
  const sourceJson = (file) =>
    JSON.parse(
      Buffer.from(github.api(`contents/${file}?ref=${sha}`).content, 'base64').toString('utf8'),
    );
  const customer = resume ? sourceJson('package.json').version : readJson('package.json').version;
  const issuer = resume
    ? sourceJson('apps/issuer/package.json').version
    : readJson('apps/issuer/package.json').version;
  if (original && (original.customer !== customer || original.issuer !== issuer))
    throw new Error('CANDIDATE_VERSION_MISMATCH');
  const releases = github.pages('releases?per_page=100');
  const matching = releases.filter((r) => r.tag_name === 'v' + customer);
  if (matching.length > 1) throw new Error('RELEASE_AMBIGUOUS_DRAFT');
  let tag;
  const refs = github.api('git/matching-refs/tags/v' + customer);
  tag = refs.find((r) => r.ref === 'refs/tags/v' + customer);
  // Validation never creates tags, and can verify a source whose version was already released.
  if (mode !== 'validate')
    validatePreflight(matching[0], tag, sha, 'v' + customer, mode === 'resume');
  const explicit = process.env.BASELINE_RUN_ID || original?.baseline?.runId;
  const baseline = resolveBaseline(explicit, customer);
  if (
    original?.baseline &&
    (baseline.runId !== original.baseline.runId || baseline.sha !== original.baseline.sha)
  )
    throw new Error('CANDIDATE_BASELINE_MISMATCH');
  const reuse = resume
    ? Object.fromEntries(
        ['quality', 'core', 'codeql'].map((p) => [p, { reused: false, runId: null }]),
      )
    : await reuseChecks(sha);
  const value = {
    format: 2,
    mode,
    repository,
    sha,
    verifierSha: process.env.GITHUB_SHA,
    customer,
    issuer,
    baseline,
    reuse,
    candidateRunId,
  };
  write('artifacts/release-plan/plan.json', value);
  for (const profile of ['quality', 'core'])
    if (reuse[profile].reused)
      copyFileSync(
        `artifacts/ci-results/${profile}.json`,
        `artifacts/release-plan/${profile}.json`,
      );
  for (const [key, item] of Object.entries({
    sha,
    customer,
    issuer,
    baseline: baseline.runId,
    source_run: candidateRunId ?? '',
    quality: reuse.quality.reused,
    core: reuse.core.reused,
    codeql: reuse.codeql.reused,
  }))
    output(key, item);
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      `## 发布预检\n\n源码：${sha}\n\n模式：${mode}；客户 ${customer}；签发器 ${issuer}\n\n基线：${baseline.version} / ${baseline.runId}\n\n` +
        Object.entries(reuse)
          .map(([p, r]) => `- ${p}：${r.reused ? '复用 ' + r.runId : '本次执行'}`)
          .join('\n') +
        '\n',
    );
}
function collectRecords(directory) {
  const records = {};
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) throw new Error('CI_RESULT_LINK');
      if (entry.isDirectory()) walk(file);
      else if (
        ['quality', 'core', 'authoring', 'assessment', 'maintenance', 'coverage', 'product'].some(
          (p) => entry.name === p + '.json',
        )
      ) {
        const record = readJson(file);
        if (records[record.profile]) throw new Error('CI_RESULT_DUPLICATE');
        records[record.profile] = record;
      }
    }
  };
  walk(directory);
  return records;
}
function seal() {
  const p = readJson('artifacts/release-plan/plan.json');
  const records = collectRecords('artifacts/evidence');
  for (const profile of ['quality', 'core'])
    if (p.reuse[profile].reused) {
      if (records[profile]) throw new Error('CI_RESULT_DUPLICATE');
      records[profile] = readJson(`artifacts/release-plan/${profile}.json`);
    }
  const states = JSON.parse(process.env.CI_GATE_STATES ?? '{}');
  validateGate(p, records, states, checklistDigest());
  for (const profile of ['quality', 'core', 'codeql'])
    if (p.reuse[profile].reused) recheckReuse(p.reuse[profile], p.sha, profile);
  const manifest = readJson('artifacts/release/release-manifest.json');
  validateAssets('artifacts/release', manifest);
  if (manifest.sha !== p.sha || manifest.customer !== p.customer || manifest.issuer !== p.issuer)
    throw new Error('CANDIDATE_SOURCE_MISMATCH');
  const candidate = {
    format: 2,
    repository,
    sha: p.sha,
    verifierSha: p.verifierSha,
    candidateRunId: p.candidateRunId ?? String(process.env.GITHUB_RUN_ID),
    verificationRunId: String(process.env.GITHUB_RUN_ID),
    originalRunId: p.candidateRunId,
    customer: p.customer,
    issuer: p.issuer,
    baseline: p.baseline,
    checklist: checklistDigest(),
    verifiedAt: new Date().toISOString(),
    checks: records,
    codeql: p.reuse.codeql.reused
      ? p.reuse.codeql
      : { reused: false, runId: String(process.env.GITHUB_RUN_ID) },
    files: manifest.files,
    payloadDigest: hash(readFileSync('artifacts/payload-archive/customer-payload.tgz')),
  };
  if (manifest.format === 2 && manifest.payloadDigest !== candidate.payloadDigest)
    throw new Error('CANDIDATE_PAYLOAD_TAMPERED');
  if (p.mode !== 'resume') {
    // Sealed once after all gates; resuming never rewrites original release bytes.
    const changes = execFileSync('git', ['log', '--format=%s', `${p.baseline.sha}..${p.sha}`], {
      encoding: 'utf8',
      windowsHide: true,
    }).trim();
    const notes =
      '\n## 本次变更\n\n' +
      (changes
        ? changes
            .split('\n')
            .map((s) => '- ' + s.replaceAll('<', '&lt;').replaceAll('>', '&gt;'))
            .join('\n')
        : '- 交付源码与基线一致；维护流水线验证。') +
      '\n\n完整回归：核心、出题组卷、阅卷统计、本地维护、成品及真实旧载荷升级；CodeQL 扫描完成不等于没有告警。真实 UAC、ACL、服务、断电重启和整场容量仍需独立环境验收。\n';
    appendFileSync('artifacts/release/RELEASE-NOTES.md', notes);
    manifest.files['RELEASE-NOTES.md'] = hash(readFileSync('artifacts/release/RELEASE-NOTES.md'));
    Object.assign(manifest, {
      format: 2,
      candidateRunId: candidate.candidateRunId,
      baseline: p.baseline,
      checklist: candidate.checklist,
      payloadDigest: candidate.payloadDigest,
    });
    candidate.files = manifest.files;
    write('artifacts/release/release-manifest.json', manifest);
  }
  write('artifacts/candidate/candidate.json', candidate);
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      `\n## 候选验证通过\n\n候选运行：${candidate.candidateRunId}\n\n源码：${p.sha}\n\n模式：${p.mode}\n\n所有必需回归及资产摘要已核对。\n`,
    );
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  if (process.argv[2] === 'plan') await plan();
  else if (process.argv[2] === 'seal') seal();
  else throw new Error('RELEASE_ORCHESTRATION_INVALID');
}
