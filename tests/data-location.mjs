import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, existsSync } from 'node:fs';
import path from 'node:path';

const directory = mkdtempSync(path.resolve('artifacts/data-location-'));
const app = path.join(directory, '软件安装目录', 'MetaExam');
const local = path.join(app, 'data'),
  legacy = path.join(directory, 'legacy'),
  saved = path.join(directory, 'retained');
for (const name of [local, legacy, saved]) mkdirSync(name, { recursive: true });
writeFileSync(
  path.join(directory, 'test.iss'),
  `
[Setup]
AppName=MetaExam data directory regression
AppVersion=1
DefaultDirName=${app}
PrivilegesRequired=lowest
Uninstallable=no
CreateUninstallRegKey=no
DisableDirPage=yes
DisableProgramGroupPage=yes
OutputDir=${directory}
OutputBaseFilename=data-location
[Files]
Source: "${path.resolve('installer/runtime/installation-discovery.ps1')}"; Flags: dontcopy
[Code]
#include "${path.resolve('installer/inno/data-location.iss')}"
procedure InitializeWizard;
var Actual, Expected, Discovery: String;
begin
 Expected := ExpandConstant('{param:expected}');
 Discovery := DiscoverInstallation('${app}', ExpandConstant('{param:explicit|}'));
 if GetIniString('result', 'code', '', Discovery) <> 'OK' then RaiseException('DATA_DISCOVERY_FAILED');
 Actual := GetIniString('result', 'data', '', Discovery);
 if Actual <> Expected then RaiseException('DATA_LOCATION_MISMATCH');
end;
`,
  'utf8',
);
execFileSync(path.resolve('.tools/inno/ISCC.exe'), ['/Q', path.join(directory, 'test.iss')], {
  windowsHide: true,
  stdio: 'pipe',
});
for (const candidate of [undefined, saved, legacy, local]) {
  if (candidate)
    writeFileSync(
      path.join(candidate, 'installation.json'),
      JSON.stringify({ product: 'MetaExam', phase: 'uninstalled', app, data: candidate }),
    );
  const result = spawnSync(
    path.join(directory, 'data-location.exe'),
    [
      '/VERYSILENT',
      '/SUPPRESSMSGBOXES',
      '/NORESTART',
      '/expected=' + (candidate ?? local),
      '/explicit=' + (candidate ?? ''),
    ],
    { windowsHide: true, timeout: 60000 },
  );
  assert.ifError(result.error);
  assert.equal(result.status, 0);
}
console.log(
  'PASS real Inno new installation, retained location, legacy and local data selection with Chinese paths',
);

// Exercise actual Inno file removal with the product's complete UninstallDelete
// section, without installing services, registry pointers or changing ACLs.
const retainedApp = path.join(directory, '卸载保留数据', 'MetaExam');
const sentinel = path.join(retainedApp, 'data', 'retained.txt');
const removals = readFileSync(path.resolve('installer/inno/MetaExam.iss'), 'utf8')
  .split('[UninstallDelete]')[1]
  .split('[Code]')[0];
writeFileSync(path.join(directory, 'program.txt'), 'installed program');
writeFileSync(
  path.join(directory, 'retention.iss'),
  `
[Setup]
AppName=MetaExam isolated uninstall retention test
AppVersion=1
DefaultDirName=${retainedApp}
PrivilegesRequired=lowest
CreateUninstallRegKey=no
DisableDirPage=yes
DisableProgramGroupPage=yes
OutputDir=${directory}
OutputBaseFilename=retention
[Files]
Source: "${path.join(directory, 'program.txt')}"; DestDir: "{app}"
Source: "${path.resolve('installer/runtime/installation-discovery.ps1')}"; DestDir: "{app}\\maintenance"
[UninstallDelete]
${removals}
[Code]
#include "${path.resolve('installer/inno/data-location.iss')}"
function InitializeUninstall: Boolean;
begin
 if InstallationDataDirectory <> ExpandConstant('{app}\\data') then RaiseException('UNINSTALL_DATA_LOCATION_MISMATCH');
 Result := True;
end;
`,
  'utf8',
);
execFileSync(path.resolve('.tools/inno/ISCC.exe'), ['/Q', path.join(directory, 'retention.iss')], {
  windowsHide: true,
  stdio: 'pipe',
});
const install = () => {
  const result = spawnSync(
    path.join(directory, 'retention.exe'),
    ['/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART'],
    { windowsHide: true, timeout: 60000 },
  );
  assert.ifError(result.error);
  assert.equal(result.status, 0);
};
install();
mkdirSync(path.dirname(sentinel));
writeFileSync(sentinel, 'preserved database/config/attachment sentinel');
writeFileSync(
  path.join(retainedApp, 'data/installation.json'),
  JSON.stringify({
    product: 'MetaExam',
    phase: 'installed',
    app: retainedApp,
    data: path.join(retainedApp, 'data'),
  }),
);
const uninstall = spawnSync(
  path.join(retainedApp, 'unins000.exe'),
  ['/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART'],
  { windowsHide: true, timeout: 60000 },
);
assert.ifError(uninstall.error);
assert.equal(uninstall.status, 0);
assert.equal(existsSync(path.join(retainedApp, 'program.txt')), false);
assert.equal(readFileSync(sentinel, 'utf8'), 'preserved database/config/attachment sentinel');
install();
assert.equal(existsSync(path.join(retainedApp, 'program.txt')), true);
assert.equal(readFileSync(sentinel, 'utf8'), 'preserved database/config/attachment sentinel');
console.log(
  'PASS actual Inno uninstall removes program files, retains data and reinstalls in Chinese directory',
);
