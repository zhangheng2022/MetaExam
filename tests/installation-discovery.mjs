import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, cpSync } from 'node:fs';
import path from 'node:path';

const root = mkdtempSync(path.resolve('artifacts/installation-discovery-'));
const data = path.join(root, "保留目录's $data");
mkdirSync(data);
const app = path.join(root, '软件安装目录', 'MetaExam');
const marker = path.join(data, 'installation.json');
const record = { product: 'MetaExam', phase: 'uninstalled', app, data };
writeFileSync(marker, JSON.stringify(record), 'utf8');
const output = path.join(root, 'result.ini');
const discover = (explicit = data) => {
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
      app,
      '-ExplicitData',
      explicit,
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
writeFileSync(marker, JSON.stringify(record));
mkdirSync(path.join(app, 'data'), { recursive: true });
writeFileSync(
  path.join(app, 'data/installation.json'),
  JSON.stringify({ ...record, data: path.join(app, 'data') }),
);
writeFileSync(
  path.join(app, 'installation-location.json'),
  JSON.stringify({ format: 1, app, data }),
);
assert.match(discover('').text, /INSTALLATION_MULTIPLE_RECORDS/);
assert.equal(discover().status, 0, 'explicit selection resolves ambiguity');
assert.deepEqual(JSON.parse(readFileSync(marker, 'utf8')), record);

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
execFileSync(process.execPath, ['--check', 'installer/runtime/installation-launcher.mjs'], {
  windowsHide: true,
});
console.log(
  'PASS UTF-8 Chinese retained paths, explicit conflict resolution, invalid record rejection and loader failure diagnostics',
);
