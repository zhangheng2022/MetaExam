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
  'installed-trust.mjs',
  'installation-recovery.mjs',
  'operation-lock.mjs',
  'operation-mutex.ps1',
  'installation-record.mjs',
  'installation-layout.mjs',
  'release.mjs',
  'windows-paths.mjs',
  'setup-progress.mjs',
  'upgrade-windows.mjs',
  'manager-shutdown.mjs',
  'service-config.mjs',
  'restart-database.mjs',
  'install-health.mjs',
  'http-network.mjs',
  'installation-location.mjs',
])
  cpSync(path.join('installer/runtime', file), path.join(maintenance, file));
buildSync({
  entryPoints: ['installer/packaging/maintenance-files.ts'],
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
  `import {setupStep} from './setup-progress.mjs'; import {run} from './upgrade-windows.mjs'; setupStep('SERVICE_PERMISSIONS'); await run(process.execPath,['-e', "console.error('private password must never appear');process.exit(5)"]);`,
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
assert.equal(setup.status, 5);
assert.match(readFileSync(output, 'utf16le'), /step=SERVICE_PERMISSIONS/);
assert.match(readFileSync(output, 'utf16le'), /exit=5/);
assert.match(readFileSync(output, 'utf16le'), /code=UPGRADE_COMMAND_FAILED/);
assert.doesNotMatch(
  readFileSync(output, 'utf16le') + setup.stderr + setup.stdout,
  /private password/,
);
// Exercise the additional ESM handoff made by the apply path, with the real
// upgrade entry, native command adapter, progress formatter and result writer.
const failedApp = path.join(root, 'setup-app');
const failedData = path.join(failedApp, 'data');
mkdirSync(failedData, { recursive: true });
writeFileSync(
  path.join(failedData, 'installation.json'),
  JSON.stringify({ product: 'MetaExam', app: failedApp, data: failedData, phase: 'configuring' }),
);
writeFileSync(
  path.join(maintenance, 'installation-preflight.mjs'),
  "export const preflightInstallation=async()=>({mode:'apply'});export const installationAlreadyCommitted=async()=>false;",
);
cpSync('installer/runtime/upgrade.mjs', path.join(maintenance, 'upgrade.mjs'));
writeFileSync(path.join(maintenance, 'upgrade-engine.mjs'), 'export async function upgrade(){}');
writeFileSync(path.join(maintenance, 'repair-windows.mjs'), 'export const repairWindows=()=>({});');
writeFileSync(
  path.join(maintenance, 'repair-engine.mjs'),
  `import {run} from './upgrade-windows.mjs'; export const repair=()=>run(process.execPath,['-e',"console.error('private details');process.exit(37)"]);`,
);
const apply = spawnSync(
  process.execPath,
  [path.join(maintenance, 'installation-launcher.mjs'), 'apply', failedApp, failedData, output],
  { windowsHide: true, encoding: 'utf8' },
);
assert.equal(apply.status, 37, apply.stderr);
assert.match(readFileSync(output, 'utf16le'), /code=UPGRADE_COMMAND_FAILED/);
assert.match(readFileSync(output, 'utf16le'), /exit=37/);
assert.doesNotMatch(
  readFileSync(output, 'utf16le') + apply.stderr + apply.stdout,
  /private details/,
);
execFileSync(process.execPath, ['--check', 'installer/runtime/installation-launcher.mjs'], {
  windowsHide: true,
});
console.log(
  'PASS local UTF-8 paths, no old data reuse, loader failures and redacted setup step/exit diagnostics',
);
