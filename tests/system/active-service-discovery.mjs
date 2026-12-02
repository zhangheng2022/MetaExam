import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, unlinkSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { serviceXml, serviceEntries } from '../../installer/runtime/service-config.mjs';

const root = mkdtempSync(path.resolve('artifacts/active-service-discovery-'));
const app = path.join(root, 'program'),
  data = path.join(root, 'programdata');
mkdirSync(path.join(app, 'services'), { recursive: true });
mkdirSync(data);
writeFileSync(path.join(data, 'config.json'), '{}');
const recordFile = path.join(data, 'installation.json');
const record = { product: 'MetaExam', app, data, phase: 'installed', version: '0.1.32' };
writeFileSync(recordFile, JSON.stringify(record));
const rows = serviceEntries(data).map(([Name, entry, log]) => {
  writeFileSync(path.join(app, 'services', Name + '.xml'), serviceXml(app, data, Name, entry, log));
  return {
    Name,
    State: 'Running',
    PathName: '"' + path.join(app, 'services', Name + '.exe') + '"',
    StartName: 'NT SERVICE\\' + Name,
  };
});
const script = path.join(root, 'probe.ps1');
writeFileSync(
  script,
  `param($Fixture,$Source,$App,$Output)
$ErrorActionPreference='Stop'
$global:inventory=Get-Content -LiteralPath $Fixture -Raw -Encoding UTF8|ConvertFrom-Json
function Get-CimInstance { return $global:inventory }
& $Source -AppDirectory $App -OutputFile $Output
`,
  'utf8',
);
function discover(services) {
  const fixture = path.join(root, 'services.json'),
    output = path.join(root, 'result.ini');
  writeFileSync(fixture, JSON.stringify(services));
  const run = spawnSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      script,
      fixture,
      path.resolve('installer/runtime/installation-discovery.ps1'),
      app,
      output,
    ],
    { windowsHide: true, encoding: 'utf8' },
  );
  assert.ifError(run.error);
  return readFileSync(output, 'utf16le');
}
assert.match(discover(rows), /code=OK/);
assert.ok(discover(rows).includes('data=' + data));
assert.ok(
  discover([]).includes('data=' + path.join(app, 'data')),
  'no registered service means no old data adoption',
);
unlinkSync(recordFile);
assert.match(discover(rows), /mode=recover/);
writeFileSync(recordFile, JSON.stringify({ ...record, phase: 'uninstalled' }));
assert.match(discover(rows), /INSTALLATION_OLD_DATA_PRESENT/);
writeFileSync(recordFile, JSON.stringify({ ...record, app: path.join(root, 'foreign') }));
assert.match(discover(rows), /INSTALLATION_RECORD_INVALID/);
writeFileSync(recordFile, JSON.stringify(record));
assert.match(
  discover(rows.map((r, i) => (i ? r : { ...r, StartName: 'LocalSystem' }))),
  /INSTALLATION_SERVICE_DIRECTORY_MISMATCH/,
);
assert.match(
  discover(rows.map((r, i) => (i ? r : { ...r, PathName: '"C:\\other\\service.exe"' }))),
  /INSTALLATION_SERVICE_DIRECTORY_MISMATCH/,
);
const apiXml = path.join(app, 'services/MetaExam.Api.xml');
writeFileSync(
  apiXml,
  serviceXml(app, path.join(root, 'otherdata'), 'MetaExam.Api', 'server/api.cjs', 'logs'),
);
assert.match(discover(rows), /INSTALLATION_SERVICE_DATA_MISMATCH/);
writeFileSync(
  apiXml,
  '<!DOCTYPE service [<!ENTITY x SYSTEM "file:///C:/secret">]><service>&x;</service>',
);
assert.doesNotMatch(discover(rows), /code=OK/);
console.log(
  'PASS active registered service discovery uses exact installation and data, rejects mixed paths/accounts/DTD/uninstalled records, and ignores retained data without services',
);
