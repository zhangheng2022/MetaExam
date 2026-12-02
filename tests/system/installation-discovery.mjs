import assert from 'node:assert/strict';
import { buildSync } from 'esbuild';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, cpSync } from 'node:fs';
import path from 'node:path';

const root = mkdtempSync(path.resolve('artifacts/installation-discovery-'));
const app = path.join(root, "软件安装目录's $app", 'MetaExam');
const data = path.join(app, 'data');
mkdirSync(data, { recursive: true });
const marker = path.join(data, 'installation.json');
const record = { product: 'MetaExam', phase: 'configuring', app, data };
writeFileSync(marker, JSON.stringify(record), 'utf8');
const output = path.join(root, 'result.ini');
const discover = (selected = app) => {
  const run = spawnSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      path.resolve('installer/runtime/installation-discovery.ps1'),
      '-AppDirectory',
      selected,
      '-OutputFile',
      output,
    ],
    {
      windowsHide: true,
      timeout: 30000,
      env: { ...process.env, ProgramData: root },
    },
  );
  assert.ifError(run.error);
  return { status: run.status, text: readFileSync(output, 'utf16le') };
};
assert.equal(discover().status, 0);
assert.ok(discover().text.includes('app=' + app));
assert.ok(discover().text.includes('data=' + data));
writeFileSync(marker, JSON.stringify({ ...record, product: 'foreign' }));
assert.match(discover().text, /INSTALLATION_RECORD_INVALID/);
writeFileSync(marker, JSON.stringify({ ...record, phase: 'uninstalled' }));
assert.match(discover().text, /INSTALLATION_OLD_DATA_PRESENT/);
const fresh = path.join(root, 'fresh');
mkdirSync(fresh);
writeFileSync(
  path.join(fresh, 'installation-location.json'),
  JSON.stringify({ format: 1, app: fresh, data }),
);
assert.equal(discover(fresh).status, 0, 'new install does not read old location files');
assert.ok(discover(fresh).text.includes('data=' + path.join(fresh, 'data')));
assert.equal(JSON.parse(readFileSync(marker, 'utf8')).phase, 'uninstalled');

// Run the actual dependency-free entry without its imports: startup errors must
// produce a readable result even before an owned data directory/log exists.
const maintenance = path.join(root, 'broken/maintenance');
mkdirSync(maintenance, { recursive: true });
cpSync(
  'installer/runtime/installation-launcher.mjs',
  path.join(maintenance, 'installation-launcher.mjs'),
);
const run = spawnSync(
  process.execPath,
  [path.join(maintenance, 'installation-launcher.mjs'), 'apply', app, data, output],
  { windowsHide: true, encoding: 'utf8' },
);
assert.equal(run.status, 1);
assert.match(readFileSync(output, 'utf16le'), /code=INSTALLATION_START_FAILED/);
assert.equal(run.stderr, '');
for (const file of [
  'installation-preflight.mjs',
  'installation-recovery.mjs',
  'operation-lock.mjs',
  'operation-mutex.ps1',
  'installation-record.mjs',
  'installation-layout.mjs',
  'release.mjs',
  'windows-paths.mjs',
  'setup-progress.mjs',
])
  cpSync(path.join('installer/runtime', file), path.join(maintenance, file));
buildSync({
  entryPoints: ['packages/node-runtime/src/safe-files.ts'],
  outfile: path.join(maintenance, 'safe-files.mjs'),
  platform: 'node',
  format: 'esm',
  bundle: true,
  target: 'node24',
});
mkdirSync(path.join(root, 'broken/server'));
writeFileSync(path.join(root, 'broken/server/db.cjs'), 'exports.requireAdministrator=()=>{};');
writeFileSync(
  path.join(maintenance, 'setup.mjs'),
  "import {setupStep} from './setup-progress.mjs'; setupStep('SERVICE_PERMISSIONS'); throw Object.assign(new Error('private password must never appear'), {status:5});",
);
// This case tests error reporting after path validation. Unicode discovery is
// covered above; use an ASCII target so an English Windows codepage reaches setup.
const setup = spawnSync(
  process.execPath,
  [
    path.join(maintenance, 'installation-launcher.mjs'),
    'install',
    path.join(root, 'setup-app'),
    path.join(root, 'setup-app/data'),
    output,
    '3000',
    'LocalSubnet',
    '55432',
  ],
  { windowsHide: true, encoding: 'utf8' },
);
assert.equal(setup.status, 1);
assert.match(readFileSync(output, 'utf16le'), /step=SERVICE_PERMISSIONS/);
assert.match(readFileSync(output, 'utf16le'), /exit=5/);
assert.doesNotMatch(
  readFileSync(output, 'utf16le') + setup.stderr + setup.stdout,
  /private password/,
);
execFileSync(process.execPath, ['--check', 'installer/runtime/installation-launcher.mjs'], {
  windowsHide: true,
});
console.log(
  'PASS local UTF-8 paths, no old data reuse, loader failures and redacted setup step/exit diagnostics',
);
