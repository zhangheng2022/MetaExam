import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { assertDatabasePathEncoding } from '../installer/runtime/windows-paths.mjs';

const root = mkdtempSync(path.resolve('artifacts/installer-startup-'));
let unicodeSupported = true;
try {
  assertDatabasePathEncoding(['D:\\软件安装目录\\MetaExam']);
} catch (error) {
  assert.equal(error.message, 'DATABASE_PATH_ENCODING_UNSUPPORTED');
  unicodeSupported = false;
}
const production = readFileSync('installer/inno/MetaExam.iss', 'utf8');
// Compile the actual product callbacks, rather than a substitute initialization
// callback. Stop before copying files, writing the registry or touching services.
const callbacks = production.slice(
  production.indexOf('procedure InitializeWizard;'),
  production.indexOf('function PrepareToInstall('),
);
assert.ok(
  callbacks.includes('procedure InitializeWizard;') &&
    callbacks.includes('function NextButtonClick'),
);
const script = path.join(root, 'startup.iss');
writeFileSync(
  script,
  `
[Setup]
AppName=MetaExam installer startup regression
AppVersion=1
DefaultDirName={code:RetainedInstallationDirectory}
PrivilegesRequired=lowest
Uninstallable=no
CreateUninstallRegKey=no
DisableDirPage=auto
DisableProgramGroupPage=yes
OutputDir=${root}
OutputBaseFilename=startup
[Files]
Source: "${path.resolve('installer/runtime/installation-discovery.ps1')}"; Flags: dontcopy
[Code]
#include "${path.resolve('installer/inno/data-location.iss')}"
#include "${path.resolve('installer/inno/windows-paths.iss')}"
var NetworkPage: TInputQueryWizardPage; DataPage: TInputQueryWizardPage; Upgrading: Boolean;
${callbacks}
function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
 if DatabasePathCompatibilityError('D:\\Install''s $value', 'D:\\Install''s $value\\data') <> '' then RaiseException('ASCII_PATH_REJECTED');
 if (DatabasePathCompatibilityError('D:\\软件安装目录\\MetaExam', 'D:\\软件安装目录\\MetaExam\\data') = '') <> ${unicodeSupported ? 'True' : 'False'} then RaiseException('PATH_CODEPAGE_MISMATCH');
 if InstallationDataDirectory <> WizardDirValue + '\\data' then RaiseException('INCORRECT_SELECTED_DATA');
 if Upgrading <> (ExpandConstant('{param:retained|0}') = '1') then RaiseException('INCORRECT_UPGRADE_MODE');
 Log('PRODUCT_WIZARD_READY');
 Result := 'EXPECTED_STOP_BEFORE_INSTALL';
end;
`,
  'utf8',
);
const originalScript = readFileSync(script, 'utf8');
for (const directoryPage of ['auto', 'yes']) {
  writeFileSync(
    script,
    originalScript.replace('DisableDirPage=auto', 'DisableDirPage=' + directoryPage),
  );
  execFileSync(path.resolve('.tools/inno/ISCC.exe'), ['/Q', script], {
    windowsHide: true,
    stdio: 'pipe',
  });
  for (const retained of [false, true]) {
    const app = path.join(root, retained ? '保留数据重装' : '首次安装');
    if (retained) {
      mkdirSync(path.join(app, 'data'), { recursive: true });
      writeFileSync(
        path.join(app, 'data/installation.json'),
        JSON.stringify({
          product: 'MetaExam',
          app,
          data: path.join(app, 'data'),
          phase: 'uninstalled',
        }),
      );
    }
    const log = path.join(root, retained ? 'retained.log' : 'fresh.log');
    const result = spawnSync(
      path.join(root, 'startup.exe'),
      [
        '/VERYSILENT',
        '/SUPPRESSMSGBOXES',
        '/NORESTART',
        '/DIR=' + app,
        '/LOG=' + log,
        '/retained=' + Number(retained),
      ],
      { windowsHide: true, timeout: 60000 },
    );
    assert.ifError(result.error);
    const output = readFileSync(log, 'utf8');
    assert.equal(result.status, 7, output);
    assert.match(output, /PRODUCT_WIZARD_READY/);
    assert.match(output, /EXPECTED_STOP_BEFORE_INSTALL/);
  }
}
console.log(
  'PASS real product InitializeWizard, directory selection and network page lifecycle for new install and retained-data reinstall',
);
