import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const root = mkdtempSync(path.resolve('artifacts/installer-directory-'));
const payload = path.join(root, 'payload');
for (const part of ['maintenance', 'runtime'])
  mkdirSync(path.join(payload, part), { recursive: true });
const app = path.join(root, 'new app'),
  data = path.join(app, 'data');
mkdirSync(data, { recursive: true });
writeFileSync(
  path.join(data, 'installation.json'),
  JSON.stringify({
    product: 'MetaExam',
    phase: 'configuring',
    app,
    data,
  }),
);
const key = 'Software\\MetaExamDirectoryTest-' + randomUUID();
// Test adapter replaces only service work. Actual product callbacks, extraction,
// discovery, early failure, registry/shortcut commit and Inno file stages execute.
writeFileSync(
  path.join(payload, 'maintenance/installation-launcher.mjs'),
  `
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
const [, , action, app, data, result] = process.argv;
if (action !== 'preflight' || existsSync(app + '/unins000.exe')) throw Error('EARLY_INSTALLER_WRITE');
let registryExists = false;
try { execFileSync('reg.exe', ['query', ${JSON.stringify('HKCU\\' + key)}], { stdio: 'ignore', windowsHide: true }); registryExists = true; } catch {}
if (registryExists) throw Error('EARLY_REGISTRY_WRITE');
const fail = existsSync(${JSON.stringify(path.join(root, 'fail'))});
writeFileSync(${JSON.stringify(path.join(root, 'called'))}, 'prepared');
writeFileSync(result, '\\uFEFF[result]\\r\\ncode=' + (fail ? 'REPAIR_OWNERSHIP' : 'OK') + '\\r\\nmode=apply\\r\\n', 'utf16le');
process.exitCode = fail ? 1 : 0;
`,
);
let code = readFileSync('installer/inno/MetaExam.iss', 'utf8').split('[Code]')[1];
code = code.replace(
  '#include "prerequisites-windows.iss"',
  "function PrepareDependencies(var NeedsRestart: Boolean): String; begin Result := ''; end;",
);
code = code.replaceAll(
  /#include "([^"]+)"/g,
  (_, file) => `#include "${path.resolve('installer/inno', file)}"`,
);
code = code.replaceAll('HKLM64', 'HKCU').replaceAll('Software\\MetaExam\\Installation', key);
code = code.replaceAll('{autoprograms}', root).replaceAll('{autodesktop}', root);
const script = path.join(root, 'directory.iss');
writeFileSync(
  script,
  `[Setup]
AppName=MetaExam directory coordination test
AppVersion=1
DefaultDirName=${app}
PrivilegesRequired=lowest
CreateUninstallRegKey=no
DisableDirPage=yes
DisableProgramGroupPage=yes
OutputDir=${root}
OutputBaseFilename=directory
[Files]
Source: "${path.resolve('installer/runtime/installation-discovery.ps1')}"; Flags: dontcopy
Source: "${process.execPath}"; DestDir: "{tmp}\\upgrade-payload\\runtime"; DestName: "node.exe"; Flags: dontcopy
Source: "${payload}\\maintenance\\*"; DestDir: "{tmp}\\upgrade-payload\\maintenance"; Flags: dontcopy
[Code]
${code}
`,
  'utf8',
);
execFileSync(path.resolve('.tools/inno/ISCC.exe'), ['/Q', script], {
  stdio: 'pipe',
  windowsHide: true,
});
try {
  for (const fail of [true, false]) {
    if (fail) writeFileSync(path.join(root, 'fail'), 'failure');
    else
      execFileSync(
        process.execPath,
        ['-e', 'require("node:fs").unlinkSync(process.argv[1])', path.join(root, 'fail')],
        { windowsHide: true },
      );
    const log = path.join(root, fail ? 'failed.log' : 'success.log');
    const run = spawnSync(
      path.join(root, 'directory.exe'),
      ['/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/LOG=' + log],
      { windowsHide: true, timeout: 60000 },
    );
    assert.ifError(run.error);
    const output = readFileSync(log, 'utf8');
    assert.equal(run.status, fail ? 7 : 0, output);
    assert.equal(existsSync(path.join(root, 'called')), true, output);
    assert.equal(existsSync(path.join(root, 'MetaExam.lnk')), !fail);
    const registry = spawnSync('reg.exe', ['query', 'HKCU\\' + key, '/v', 'App'], {
      windowsHide: true,
      encoding: 'utf8',
    });
    assert.equal(registry.status, fail ? 1 : 0);
    assert.match(
      output,
      fail ? /INSTALLATION_RESULT REPAIR_OWNERSHIP/ : /INSTALLATION_LOCATION_COMMITTED/,
    );
    assert.equal(existsSync(path.join(app, 'unins000.exe')), !fail);
  }
} finally {
  const present = spawnSync('reg.exe', ['query', 'HKCU\\' + key], {
    stdio: 'ignore',
    windowsHide: true,
  });
  if (present.status === 0)
    execFileSync('reg.exe', ['delete', 'HKCU\\' + key, '/f'], {
      stdio: 'ignore',
      windowsHide: true,
    });
}
console.log(
  'PASS real Inno staged maintenance precedes uninstaller/registry/shortcuts; failure leaves prior binding untouched',
);
