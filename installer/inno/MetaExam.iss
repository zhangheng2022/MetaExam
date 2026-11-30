#ifndef MyAppVersion
#define MyAppVersion "0.1.37"
#endif
[Setup]
SetupIconFile=..\..\packages\ui\public\brand\icon.ico
SignTool=metaexam
SignedUninstaller=yes
AppId={{5F3FDD48-CFEC-4F32-A343-50D44B341446}
AppName=元考 MetaExam 内部测试版
AppVersion={#MyAppVersion}
DefaultDirName={code:RetainedInstallationDirectory}
UsePreviousAppDir=no
DefaultGroupName=MetaExam
OutputDir=..\..\artifacts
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
Source: "..\runtime\installation-discovery.ps1"; Flags: dontcopy
Source: "..\..\artifacts\payload\vendor\dotnetfx462.exe"; Flags: dontcopy
Source: "..\..\artifacts\payload\vendor\vc_redist.x64.exe"; Flags: dontcopy
Source: "..\..\artifacts\payload\*"; DestDir: "{tmp}\upgrade-payload"; Flags: dontcopy recursesubdirs createallsubdirs
Source: "..\..\artifacts\payload\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs; Check: IsFreshInstallation
[UninstallDelete]
Type: files; Name: "{autoprograms}\MetaExam.lnk"
Type: files; Name: "{autodesktop}\MetaExam.lnk"
Type: files; Name: "{app}\installation-location.json"
Type: filesandordirs; Name: "{app}\server"
Type: filesandordirs; Name: "{app}\web"
Type: filesandordirs; Name: "{app}\manager"
Type: filesandordirs; Name: "{app}\maintenance"
Type: filesandordirs; Name: "{app}\licenses"
Type: filesandordirs; Name: "{app}\runtime"
Type: filesandordirs; Name: "{app}\postgres"
Type: filesandordirs; Name: "{app}\vendor"
Type: filesandordirs; Name: "{app}\services"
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
Type: files; Name: "{app}\maintenance\initialize-postgres.mjs"
Type: files; Name: "{app}\maintenance\windows-paths.mjs"
Type: files; Name: "{app}\maintenance\installation-layout.mjs"
Type: files; Name: "{app}\maintenance\uninstall-services.mjs"
Type: files; Name: "{app}\maintenance\UPGRADE.md"
Type: files; Name: "{app}\maintenance\DIAGNOSTICS.md"
[Code]
#include "windows-compatibility.iss"
#include "install-result.iss"
#include "prerequisites-windows.iss"
#include "data-location.iss"
#include "windows-paths.iss"

function InitializeSetup: Boolean;
begin
  Result := RequireCompatibleWindows(CurrentWindowsCompatibilityError);
end;

var
  NetworkPage: TInputQueryWizardPage;
  DataPage: TInputQueryWizardPage;
  Upgrading, MaintenanceCompleted: Boolean;
function IsFreshInstallation: Boolean;
begin
 Result := not Upgrading;
end;
function InitializeUninstall: Boolean;
var Code: Integer; Args: String;
begin
 if InstallationDataDirectory = '' then begin Result := False; Exit; end;
 if ResolutionError <> '' then begin Result := False; Exit; end;
 Args := '"' + ExpandConstant('{app}\maintenance\setup.mjs') + '" uninstall "' + ExpandConstant('{app}') + '" "' + InstallationDataDirectory + '"';
 Result := Exec(ExpandConstant('{app}\runtime\node.exe'), Args, ExpandConstant('{app}'), SW_HIDE, ewWaitUntilTerminated, Code);
 if Result then Result := Code = 0;
 if not Result then MsgBox('Uninstall cancelled. Existing data was retained. Inspect ' + InstallationDataDirectory + '\logs\setup.log. Run the updated installer in the original directory to repair this installation before retrying uninstall.', mbError, MB_OK);
end;
procedure InitializeWizard;
begin
  { The destination is not initialized yet. Inspect it when entering its pages. }
  Upgrading := False;
  DataPage := CreateInputQueryPage(wpSelectDir, 'Existing data', 'Retain existing installation data', 'Leave blank for automatic discovery. If multiple installations are found, enter the retained data directory containing installation.json. Data will stay in this directory.');
  DataPage.Add('Retained data directory (optional):', False);
  NetworkPage := CreateInputQueryPage(DataPage.ID, 'Network settings', 'LAN access over HTTP', 'Access using the server IP and application port. HTTP traffic is not encrypted. Database stays on loopback.');
  NetworkPage.Add('Application port:', False); NetworkPage.Values[0] := '3000';
  NetworkPage.Add('Allowed LAN subnet (CIDR or LocalSubnet):', False); NetworkPage.Values[1] := 'LocalSubnet';
  NetworkPage.Add('Database port:', False); NetworkPage.Values[2] := '55432';
end;
function ShouldSkipPage(PageID: Integer): Boolean;
begin
 if PageID = NetworkPage.ID then Upgrading := FileExists(InstallationDataDirectory + '\installation.json');
 Result := Upgrading and (PageID = NetworkPage.ID);
end;
function NextButtonClick(CurPageID: Integer): Boolean;
var Port, DatabasePort: Integer;
begin
 Result := True;
 if CurPageID = DataPage.ID then begin
   RequestedDataDirectory := Trim(DataPage.Values[0]);
   ResolutionKey := '';
   Upgrading := FileExists(InstallationDataDirectory + '\installation.json');
   if ResolutionError <> '' then begin
     MsgBox('Cannot select installation data: ' + ResolutionError + '. Select the retained data directory; do not delete existing data.', mbError, MB_OK);
     Result := False;
   end;
 end;
 if CurPageID = wpSelectDir then Upgrading := FileExists(InstallationDataDirectory + '\installation.json');
 if CurPageID = NetworkPage.ID then begin
   Port := StrToIntDef(NetworkPage.Values[0], 0);
   if (Port < 1) or (Port > 65535) then begin MsgBox('Enter a valid port.', mbError, MB_OK); Result := False; end;
   DatabasePort := StrToIntDef(NetworkPage.Values[2], 0);
   if (DatabasePort < 1) or (DatabasePort > 65535) or (DatabasePort = Port) then begin MsgBox('Database port must be valid and different from the application port.', mbError, MB_OK); Result := False; end;
   if Trim(NetworkPage.Values[1]) = '' then begin MsgBox('Enter an allowed subnet or LocalSubnet.', mbError, MB_OK); Result := False; end;
 end;

end;
function PrepareToInstall(var NeedsRestart: Boolean): String;
var Code: Integer; Args, ResultFile, StepCode: String;
begin
 Result := '';
 ResolutionKey := '';
 Upgrading := FileExists(InstallationDataDirectory + '\installation.json');
 if ResolutionError <> '' then Result := ResolutionError + ': select the retained data directory on the Existing data page.';
 if Result = '' then Result := DatabasePathCompatibilityError(WizardDirValue, InstallationDataDirectory);
 if Result = '' then Result := PrepareDependencies(NeedsRestart);
 if (Result <> '') or NeedsRestart then Exit;
 try
   ExtractTemporaryFiles('{tmp}\upgrade-payload\*');
   ResultFile := ExpandConstant('{tmp}\installation-result.ini');
   DeleteFile(ResultFile);
   Args := '--use-system-ca "' + ExpandConstant('{tmp}\upgrade-payload\maintenance\installation-launcher.mjs') + '" ';
   if Upgrading then Args := Args + 'apply' else Args := Args + 'preflight';
   Args := Args + ' "' + WizardDirValue + '" "' + InstallationDataDirectory + '" "' + ResultFile + '"';
   Log('INSTALLATION_PREFLIGHT_START');
   if not Exec(ExpandConstant('{tmp}\upgrade-payload\runtime\node.exe'), Args, ExpandConstant('{tmp}\upgrade-payload'), SW_HIDE, ewWaitUntilTerminated, Code) then Code := -1;
   StepCode := GetIniString('result', 'code', 'INSTALLATION_RUNTIME_START_FAILED', ResultFile);
   Log('INSTALLATION_RESULT ' + StepCode + ' exit=' + IntToStr(Code));
   if (Code <> 0) or (StepCode <> 'OK') then
     Result := 'Installation stopped: ' + StepCode + '. Existing data and recovery markers were retained. Log: ' + ExpandConstant('{log}')
   else MaintenanceCompleted := Upgrading;
 except
   Log('INSTALLATION_PREPARATION_FAILED');
   Result := 'Cannot prepare installation. Existing data was retained. Log: ' + ExpandConstant('{log}');
 end;
end;

procedure CommitInstallationLocation;
begin
 if not RegWriteStringValue(HKLM64, 'Software\MetaExam\Installation', 'App', ExpandConstant('{app}')) or
    not RegWriteStringValue(HKLM64, 'Software\MetaExam\Installation', 'Data', InstallationDataDirectory) then
   RaiseException('Cannot save installation location. Rerun the same package. Log: ' + ExpandConstant('{log}'));
 CreateShellLink(ExpandConstant('{autoprograms}\MetaExam.lnk'), 'MetaExam', ExpandConstant('{app}\manager\MetaExam.Manager.exe'), '', ExpandConstant('{app}'), '', 0, SW_SHOWNORMAL);
 CreateShellLink(ExpandConstant('{autodesktop}\MetaExam.lnk'), 'MetaExam', ExpandConstant('{app}\manager\MetaExam.Manager.exe'), '', ExpandConstant('{app}'), '', 0, SW_SHOWNORMAL);
 Log('INSTALLATION_LOCATION_COMMITTED');
end;
procedure CurStepChanged(CurStep: TSetupStep);
var Code: Integer; Args: String;
begin
 if CurStep = ssPostInstall then begin
   BeginPostInstall;
   WizardForm.StatusLabel.Caption := 'Configuring services and initializing the database...';
   if Upgrading then begin
     if not MaintenanceCompleted then RaiseException('INSTALLATION_NOT_COMPLETED');
     CommitInstallationLocation;
     CompletePostInstall;
     Exit;
   end;
    Args := '--use-system-ca "' + ExpandConstant('{app}\maintenance\setup.mjs') + '" install "' + ExpandConstant('{app}') + '" "' + InstallationDataDirectory + '" "' + NetworkPage.Values[0] + '" "' + NetworkPage.Values[1] + '" "' + NetworkPage.Values[2] + '"';
   if not Exec(ExpandConstant('{app}\runtime\node.exe'), Args, ExpandConstant('{app}'), SW_HIDE, ewWaitUntilTerminated, Code) or (Code <> 0) then
     RaiseException('Service configuration failed. Existing data has been retained. Log: ' + ExpandConstant('{log}') + '. Service log: ' + InstallationDataDirectory + '\logs\setup.log');
   CommitInstallationLocation;
   CompletePostInstall;
 end;
end;
