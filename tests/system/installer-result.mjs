import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import path from 'node:path';

const root = process.cwd();
mkdirSync('artifacts', { recursive: true });
const directory = mkdtempSync(path.join(root, 'artifacts/installer-result-'));
writeFileSync(
  path.join(directory, 'test.iss'),
  `[Setup]
AppName=MetaExam installation result regression
AppVersion=1
DefaultDirName={tmp}\\MetaExam-installation-result-test
PrivilegesRequired=lowest
Uninstallable=no
CreateUninstallRegKey=no
DisableDirPage=yes
DisableProgramGroupPage=yes
OutputDir=${directory}
OutputBaseFilename=installation-result
[Code]
#include "${path.join(root, 'installer/inno/install-result.iss')}"
#include "${path.join(root, 'installer/inno/install-progress.iss')}"
procedure CurStepChanged(CurStep: TSetupStep);
begin
  if CurStep = ssPostInstall then begin
    BeginPostInstall;
    if ExpandConstant('{param:fail|0}') = '1' then
      RaiseException('EXPECTED_POST_INSTALL_FAILURE');
    CompletePostInstall;
  end;
end;
`,
);
execFileSync(path.join(root, '.tools/inno/ISCC.exe'), ['/Q', path.join(directory, 'test.iss')], {
  windowsHide: true,
  stdio: 'pipe',
});
for (const fail of [false, true]) {
  const log = path.join(directory, fail ? 'failure.log' : 'success.log');
  const result = spawnSync(
    path.join(directory, 'installation-result.exe'),
    ['/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', `/LOG=${log}`, `/fail=${fail ? 1 : 0}`],
    { windowsHide: true, timeout: 60000 },
  );
  assert.ifError(result.error);
  assert.equal(result.status, fail ? 10 : 0, readFileSync(log, 'utf8'));
  if (fail) assert.match(readFileSync(log, 'utf8'), /EXPECTED_POST_INSTALL_FAILURE/);
}
console.log('PASS real Inno post-install failure returns 10; successful installation returns 0');

// Exercise the product's fresh-install callback with a synthetic service adapter.
// The actual launcher separately verifies redaction in installation-discovery.mjs.
const product = readFileSync('installer/inno/MetaExam.iss', 'utf8');
const callback = product.slice(product.indexOf('procedure CurStepChanged('));
const failureFile = path.join(directory, 'fail');
writeFileSync(
  path.join(directory, 'installation-launcher.mjs'),
  `import {existsSync,writeFileSync} from 'node:fs';
const [action,app,data,result]=process.argv.slice(2);
if(action!=='install'||data!==app+'\\\\data') throw Error('BAD_SETUP_ARGUMENTS');
console.log('METAEXAM_PROGRESS:SERVICE_PERMISSIONS');
console.log('sensitive-ignored-output');
console.log('METAEXAM_PROGRESS:unknown-sensitive');
const fail=existsSync(${JSON.stringify(failureFile)});
writeFileSync(result,'\\uFEFF[result]\\r\\ncode='+(fail?'SETUP_FAILED':'OK')+'\\r\\nstep=SERVICE_PERMISSIONS\\r\\nexit='+(fail?'5':'0')+'\\r\\n','utf16le');
process.exitCode=fail?1:0;`,
);
writeFileSync(
  path.join(directory, 'fresh.iss'),
  `[Setup]
AppName=MetaExam fresh installation result regression
AppVersion=1
DefaultDirName=${directory}\\app
PrivilegesRequired=lowest
Uninstallable=no
CreateUninstallRegKey=no
DisableDirPage=yes
DisableProgramGroupPage=yes
OutputDir=${directory}
OutputBaseFilename=fresh-result
[Files]
Source: "${process.execPath}"; DestDir: "{app}\\runtime"; DestName: "node.exe"; Flags: ignoreversion
Source: "${directory}\\installation-launcher.mjs"; DestDir: "{app}\\maintenance"; Flags: ignoreversion
[Code]
#include "${path.join(root, 'installer/inno/install-result.iss')}"
#include "${path.join(root, 'installer/inno/install-progress.iss')}"
var Upgrading, MaintenanceCompleted: Boolean; NetworkPage: TInputQueryWizardPage;
function InstallationDataDirectory: String; begin Result := ExpandConstant('{app}\\data'); end;
procedure CommitInstallationLocation; begin Log('TEST_LOCATION_COMMITTED'); end;
procedure InitializeWizard;
begin
 NetworkPage := CreateInputQueryPage(wpSelectDir, 'Network', 'Settings', 'Fixture');
 NetworkPage.Add('Port', False); NetworkPage.Values[0] := '3000';
 NetworkPage.Add('Subnet', False); NetworkPage.Values[1] := 'LocalSubnet';
 NetworkPage.Add('Database', False); NetworkPage.Values[2] := '55432';
end;
${callback}
`,
);
execFileSync(path.join(root, '.tools/inno/ISCC.exe'), ['/Q', path.join(directory, 'fresh.iss')], {
  windowsHide: true,
  stdio: 'pipe',
});
for (const fail of [true, false]) {
  if (fail) writeFileSync(failureFile, 'fixture');
  else unlinkSync(failureFile);
  const log = path.join(directory, fail ? 'fresh-failure.log' : 'fresh-success.log');
  const run = spawnSync(
    path.join(directory, 'fresh-result.exe'),
    ['/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/LOG=' + log],
    { windowsHide: true, timeout: 60000 },
  );
  assert.ifError(run.error);
  const output = readFileSync(log, 'utf8');
  assert.equal(run.status, fail ? 10 : 0, output);
  assert.equal(output.includes('TEST_LOCATION_COMMITTED'), !fail, output);
  assert.match(output, /INSTALLATION_PROGRESS SERVICE_PERMISSIONS/);
  assert.doesNotMatch(output, /sensitive-ignored-output|unknown-sensitive/);
  if (fail) {
    assert.match(output, /SETUP_RESULT step=SERVICE_PERMISSIONS code=SETUP_FAILED exit=5/);
    assert.match(output, /Installation failed at SERVICE_PERMISSIONS: SETUP_FAILED \(exit 5\)/);
  }
}
console.log(
  'PASS product fresh-install callback reports the failing step and commits only on success',
);
