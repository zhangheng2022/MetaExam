import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

// Execute the production orchestration in real Inno; only registry/process adapters
// are replaced. Never install runtimes or services on the development machine.
const root = process.cwd();
mkdirSync('artifacts', { recursive: true });
const directory = mkdtempSync(path.join(root, 'artifacts/prerequisites-'));
writeFileSync(path.join(directory, 'probe.txt'), 'application files');
writeFileSync(
  path.join(directory, 'test.iss'),
  `[Setup]
AppName=MetaExam prerequisite regression
AppVersion=1
DefaultDirName={tmp}\\MetaExam-prerequisite-test
PrivilegesRequired=lowest
Uninstallable=no
CreateUninstallRegKey=no
DisableDirPage=yes
DisableProgramGroupPage=yes
OutputDir=${directory}
OutputBaseFilename=prerequisites
[Files]
Source: "${directory}\\probe.txt"; DestDir: "{app}"
[Code]
#include "${path.join(root, 'installer/inno/prerequisites.iss')}"
var Scenario, Calls: String;
    NetReady, VCReady: Boolean;
function DependencyReady(Name: String): Boolean;
begin
  if Name = 'dotnet' then Result := NetReady else Result := VCReady;
end;
function InstallDependency(Name: String; var Code: Integer): Boolean;
begin
  Calls := Calls + Name + ';';
  Log('CALLED: ' + Name);
  Result := Scenario <> 'launch-failure';
  Code := 0;
  if Scenario = 'failure' then Code := 1603;
  if Scenario = 'cancel' then Code := 1602;
  if Scenario = 'requirements' then Code := 5100;
  if Scenario = 'restart' then Code := 3010;
  if Scenario = 'restarted' then Code := 1641;
  if (Scenario = 'already-newer') or (Scenario = 'false-newer') then Code := 1638;
  if (Scenario <> 'false-success') and (Scenario <> 'false-newer') then begin
    if Name = 'dotnet' then NetReady := True else VCReady := True;
  end;
end;
function InitializeSetup: Boolean;
begin
  if DotNetReady(0) or DotNetReady(393295) or DotNetReady(394254) or DotNetReady(394801) then RaiseException('DOTNET_TOO_OLD');
  if not DotNetReady(394802) or not DotNetReady(394806) or not DotNetReady(461308) or not DotNetReady(533325) then RaiseException('DOTNET_SUPPORTED');
  if VCRuntimeReady(0,14,44,35211) or VCRuntimeReady(1,14,43,99999) or VCRuntimeReady(1,14,44,35210) then RaiseException('VC_TOO_OLD');
  if not VCRuntimeReady(1,14,44,35211) or not VCRuntimeReady(1,14,45,0) or not VCRuntimeReady(1,15,0,0) then RaiseException('VC_SUPPORTED');
  Scenario := ExpandConstant('{param:scenario|ready}');
  NetReady := (Scenario = 'ready') or (Scenario = 'vc-only') or (Scenario = 'already-newer') or (Scenario = 'false-newer');
  VCReady := (Scenario = 'ready') or (Scenario = 'net-only');
  Result := True;
end;
function PrepareToInstall(var NeedsRestart: Boolean): String;
var Repeated: String;
begin
  Result := PrepareDependencies(NeedsRestart);
  if (Scenario = 'restart') or (Scenario = 'restarted') then begin
    NeedsRestart := False;
    Repeated := PrepareDependencies(NeedsRestart);
    if (Repeated = '') or not NeedsRestart or (Calls <> 'dotnet;') then RaiseException('RESTART_RETRY_BYPASS');
  end;
  Log('CALLS: ' + Calls);
  if (Result = '') and not (NetReady and VCReady) then RaiseException('NOT_READY');
end;
`,
);
execFileSync(path.join(root, '.tools/inno/ISCC.exe'), ['/Q', path.join(directory, 'test.iss')], {
  windowsHide: true,
  stdio: 'pipe',
});
const cases = [
  ['ready', 0, ''],
  ['both', 0, 'dotnet;vc;'],
  ['net-only', 0, 'dotnet;'],
  ['vc-only', 0, 'vc;'],
  ['already-newer', 0, 'vc;'],
  ['launch-failure', 7, 'dotnet;'],
  ['failure', 7, 'dotnet;'],
  ['cancel', 7, 'dotnet;'],
  ['requirements', 7, 'dotnet;'],
  ['false-success', 7, 'dotnet;'],
  ['false-newer', 7, 'vc;'],
  ['restart', 8, 'dotnet;'],
  ['restarted', 8, 'dotnet;'],
];
for (const [scenario, exitCode, calls] of cases) {
  const destination = path.join(directory, scenario);
  const log = destination + '.log';
  const result = spawnSync(
    path.join(directory, 'prerequisites.exe'),
    [
      '/VERYSILENT',
      '/SUPPRESSMSGBOXES',
      '/NORESTART',
      `/scenario=${scenario}`,
      `/DIR=${destination}`,
      `/LOG=${log}`,
    ],
    { windowsHide: true, timeout: 60000 },
  );
  assert.ifError(result.error);
  const content = readFileSync(log, 'utf8');
  assert.equal(result.status, exitCode, content);
  assert.ok(
    content.split(/\r?\n/).some((line) => line.endsWith('CALLS: ' + calls)),
    content,
  );
  assert.equal(existsSync(path.join(destination, 'probe.txt')), exitCode === 0);
}
const installer = readFileSync('installer/inno/MetaExam.iss', 'utf8');
assert.match(installer, /#include "prerequisites-windows\.iss"/);
assert.match(installer, /if Result = '' then Result := PrepareDependencies\(NeedsRestart\)/);
assert.doesNotMatch(installer, /NeedsVCRuntime/);
const adapter = readFileSync('installer/inno/prerequisites-windows.iss', 'utf8');
assert.match(adapter, /GetSHA256OfFile/);
assert.match(adapter, /\/norestart/);
assert.doesNotMatch(adapter, /param:|https?:/);
console.log(
  `PASS ${cases.length} real Inno prerequisite flows: offline install, skip, failure, postcheck, restart and no premature file copy`,
);
