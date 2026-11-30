#ifndef MyAppVersion
#define MyAppVersion "0.1.28"
#endif
[Setup]
SetupIconFile=..\packages\ui\public\brand\icon.ico
SignTool=metaexam
SignedUninstaller=yes
AppId={{5F3FDD48-CFEC-4F32-A343-50D44B341446}
AppName=元考 MetaExam 内部测试版
AppVersion={#MyAppVersion}
DefaultDirName={autopf}\MetaExam
DefaultGroupName=MetaExam
OutputDir=..\artifacts
OutputBaseFilename=MetaExam-Setup-{#MyAppVersion}-win-x64-internal
ArchitecturesAllowed=x64compatible and not arm64
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
PrivilegesRequired=admin
Compression=lzma2/fast
SolidCompression=yes
WizardStyle=modern
DisableProgramGroupPage=yes
UninstallDisplayIcon={app}\manager\MetaExam.Manager.exe
CloseApplications=no
SetupLogging=yes
[Files]
Source: "..\artifacts\payload\*"; DestDir: "{code:PayloadDirectory}"; Flags: ignoreversion recursesubdirs createallsubdirs
[Icons]
Name: "{autoprograms}\MetaExam"; Filename: "{app}\manager\MetaExam.Manager.exe"; WorkingDir: "{app}"
Name: "{autodesktop}\MetaExam"; Filename: "{app}\manager\MetaExam.Manager.exe"; WorkingDir: "{app}"
[UninstallDelete]
Type: files; Name: "{app}\release.json"
Type: files; Name: "{app}\maintenance\release.mjs"
Type: files; Name: "{app}\maintenance\upgrade.mjs"
Type: files; Name: "{app}\maintenance\upgrade-engine.mjs"
Type: files; Name: "{app}\maintenance\http-network.mjs"
Type: files; Name: "{app}\maintenance\http-network.md"
Type: files; Name: "{app}\maintenance\upgrade-windows.mjs"
Type: files; Name: "{app}\maintenance\repair-engine.mjs"
Type: files; Name: "{app}\maintenance\repair-windows.mjs"
Type: files; Name: "{app}\maintenance\operation-lock.mjs"
Type: files; Name: "{app}\maintenance\manager-shutdown.mjs"
Type: files; Name: "{app}\maintenance\manager-shutdown.ps1"
Type: files; Name: "{app}\maintenance\manager-shutdown.cs"
Type: files; Name: "{app}\maintenance\uninstall-state.mjs"
Type: files; Name: "{app}\maintenance\install-health.mjs"
Type: files; Name: "{app}\maintenance\restart-database.mjs"
Type: files; Name: "{app}\maintenance\bootstrap-database.mjs"
Type: files; Name: "{app}\maintenance\service-config.mjs"
Type: files; Name: "{app}\maintenance\postgres-shutdown.mjs"
Type: files; Name: "{app}\maintenance\UPGRADE.md"
Type: files; Name: "{app}\maintenance\DIAGNOSTICS.md"
[Code]
#include "windows-compatibility.iss"
#include "install-result.iss"

function InitializeSetup: Boolean;
begin
  Result := RequireCompatibleWindows(CurrentWindowsCompatibilityError);
end;

var
  NetworkPage: TInputQueryWizardPage;
  Upgrading: Boolean;
function PayloadDirectory(Param: String): String;
begin
 if Upgrading then Result := ExpandConstant('{tmp}\upgrade-payload') else Result := ExpandConstant('{app}');
end;
function InitializeUninstall: Boolean;
var Code: Integer; Args: String;
begin
 Args := '"' + ExpandConstant('{app}\maintenance\setup.mjs') + '" uninstall "' + ExpandConstant('{app}') + '" "' + ExpandConstant('{commonappdata}\MetaExam') + '"';
 Result := Exec(ExpandConstant('{app}\runtime\node.exe'), Args, ExpandConstant('{app}'), SW_HIDE, ewWaitUntilTerminated, Code);
 if Result then Result := Code = 0;
 if not Result then MsgBox('Services could not be stopped safely. Uninstall cancelled; inspect logs and retry.', mbError, MB_OK);
end;
function NeedsVCRuntime: Boolean;
var Installed: Cardinal;
begin
  Result := not RegQueryDWordValue(HKLM64, 'SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\x64', 'Installed', Installed);
  if not Result then Result := Installed <> 1;
end;
procedure InitializeWizard;
begin
  Upgrading := FileExists(ExpandConstant('{commonappdata}\MetaExam\installation.json'));
  NetworkPage := CreateInputQueryPage(wpSelectDir, 'Network settings', 'LAN access over HTTP', 'Access using the server IP and application port. HTTP traffic is not encrypted. Database stays on loopback.');
  NetworkPage.Add('Application port:', False); NetworkPage.Values[0] := '3000';
  NetworkPage.Add('Allowed LAN subnet (CIDR or LocalSubnet):', False); NetworkPage.Values[1] := 'LocalSubnet';
  NetworkPage.Add('Database port:', False); NetworkPage.Values[2] := '55432';
end;
function ShouldSkipPage(PageID: Integer): Boolean;
begin
 Result := Upgrading and (PageID = NetworkPage.ID);
end;
function NextButtonClick(CurPageID: Integer): Boolean;
var Port, DatabasePort: Integer;
begin
 Result := True;
 if CurPageID = NetworkPage.ID then begin
   Port := StrToIntDef(NetworkPage.Values[0], 0);
   if (Port < 1) or (Port > 65535) then begin MsgBox('Enter a valid port.', mbError, MB_OK); Result := False; end;
   DatabasePort := StrToIntDef(NetworkPage.Values[2], 0);
   if (DatabasePort < 1) or (DatabasePort > 65535) or (DatabasePort = Port) then begin MsgBox('Database port must be valid and different from the application port.', mbError, MB_OK); Result := False; end;
   if Trim(NetworkPage.Values[1]) = '' then begin MsgBox('Enter an allowed subnet or LocalSubnet.', mbError, MB_OK); Result := False; end;
 end;

end;
function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
 Result := '';
 if Upgrading and not DirExists(ExpandConstant('{commonappdata}\MetaExam\reinstall')) and (not FileExists(ExpandConstant('{app}\release.json')) or not FileExists(ExpandConstant('{app}\runtime\node.exe'))) then
   Result := 'Select the existing MetaExam installation directory. Existing data will not be initialized again.';
end;
procedure CurStepChanged(CurStep: TSetupStep);
var Code: Integer; Args: String;
begin
 if CurStep = ssPostInstall then begin
   BeginPostInstall;
   WizardForm.StatusLabel.Caption := 'Configuring services and initializing the database...';
   if Upgrading then begin
     Args := '--use-system-ca "' + ExpandConstant('{tmp}\upgrade-payload\maintenance\upgrade.mjs') + '" apply "' + ExpandConstant('{app}') + '" "' + ExpandConstant('{commonappdata}\MetaExam') + '"';
     if not Exec(ExpandConstant('{tmp}\upgrade-payload\runtime\node.exe'), Args, ExpandConstant('{tmp}\upgrade-payload'), SW_HIDE, ewWaitUntilTerminated, Code) or (Code <> 0) then
       RaiseException('Upgrade or incomplete-install repair did not complete. The installer requests the old manager to exit automatically. If it is busy or cannot exit, wait for its operation to finish and exit it from the tray. Inspect ProgramData\MetaExam\upgrade.log and rerun the SAME package. Keep existing data and maintenance markers; do not install an older version.');
     CompletePostInstall;
     Exit;
   end;
   if NeedsVCRuntime then
     if not Exec(ExpandConstant('{app}\vendor\vc_redist.x64.exe'), '/install /quiet /norestart', ExpandConstant('{app}'), SW_HIDE, ewWaitUntilTerminated, Code) or ((Code <> 0) and (Code <> 3010) and (Code <> 1638)) then
       RaiseException('Visual C++ runtime installation failed.');
    Args := '--use-system-ca "' + ExpandConstant('{app}\maintenance\setup.mjs') + '" install "' + ExpandConstant('{app}') + '" "' + ExpandConstant('{commonappdata}\MetaExam') + '" "' + NetworkPage.Values[0] + '" "' + NetworkPage.Values[1] + '" "' + NetworkPage.Values[2] + '"';
   if not Exec(ExpandConstant('{app}\runtime\node.exe'), Args, ExpandConstant('{app}'), SW_HIDE, ewWaitUntilTerminated, Code) or (Code <> 0) then
     RaiseException('Service configuration failed. Inspect installer and service logs. Existing data has been retained.');
   CompletePostInstall;
 end;
end;
