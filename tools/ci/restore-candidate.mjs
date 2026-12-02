import { readFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { validateAssets } from './orchestrate.mjs';
import { readJson } from './results.mjs';
import { readRelease } from '../../installer/runtime/release.mjs';
import { verifyExecutable } from '../../installer/signing/signing.mjs';

const manifest = readJson('artifacts/release/release-manifest.json');
validateAssets('artifacts/release', manifest);
if (manifest.sha !== process.env.RELEASE_SOURCE_SHA) throw new Error('CANDIDATE_SOURCE_MISMATCH');
const archive = 'artifacts/payload-archive/customer-payload.tgz';
if (
  manifest.format === 2 &&
  createHash('sha256').update(readFileSync(archive)).digest('hex') !== manifest.payloadDigest
)
  throw new Error('CANDIDATE_PAYLOAD_TAMPERED');
for (const name of Object.keys(manifest.files).filter((name) => name.includes('.exe')))
  copyFileSync(path.join('artifacts/release', name), path.join('artifacts', name));
for (const name of Object.keys(manifest.files).filter((name) => name.endsWith('.exe')))
  verifyExecutable(path.join('artifacts', name));
const entries = execFileSync('tar.exe', ['-tzf', archive], { encoding: 'utf8', windowsHide: true });
if (
  entries
    .split(/\r?\n/)
    .filter(Boolean)
    .some(
      (entry) =>
        entry.startsWith('/') ||
        entry.includes('\\') ||
        entry.split('/').includes('..') ||
        entry.includes(':'),
    )
)
  throw new Error('CANDIDATE_ARCHIVE_PATH');
mkdirSync('artifacts/payload');
execFileSync('tar.exe', ['-xzf', archive, '-C', 'artifacts/payload'], { windowsHide: true });
const release = await readRelease(path.resolve('artifacts/payload'));
if (release.version !== manifest.customer) throw new Error('CANDIDATE_VERSION_MISMATCH');
verifyExecutable('artifacts/payload/manager/MetaExam.Manager.exe');
console.log('CANDIDATE_ORIGINAL_BYTES_VERIFIED');
