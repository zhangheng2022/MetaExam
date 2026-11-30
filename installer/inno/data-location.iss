var
 RequestedDataDirectory, ResolvedDataDirectory, ResolutionError, ResolutionKey: String;

function DiscoverInstallation(AppDirectory, ExplicitData: String): String;
var ScriptFile, OutputFile, Args: String; Code: Integer;
begin
 if IsUninstaller then ScriptFile := ExpandConstant('{app}\maintenance\installation-discovery.ps1')
 else begin
   ScriptFile := ExpandConstant('{tmp}\installation-discovery.ps1');
   if not FileExists(ScriptFile) then ExtractTemporaryFile('installation-discovery.ps1');
 end;
 OutputFile := ExpandConstant('{tmp}\installation-discovery.ini');
 DeleteFile(OutputFile);
 Args := '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' + ScriptFile + '" -AppDirectory "' + AppDirectory + '" -ExplicitData "' + ExplicitData + '" -OutputFile "' + OutputFile + '"';
 if IsUninstaller then Args := Args + ' -CurrentInstallation';
 if not Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'), Args, '', SW_HIDE, ewWaitUntilTerminated, Code) then
   SetIniString('result', 'code', 'INSTALLATION_DISCOVERY_FAILED', OutputFile);
 Result := OutputFile;
end;

function RetainedInstallationDirectory(Param: String): String;
var Discovery, SavedApp: String;
begin
 Result := ExpandConstant('{autopf}\MetaExam');
 Discovery := DiscoverInstallation('', '');
 SavedApp := GetIniString('result', 'app', '', Discovery);
 if (GetIniString('result', 'code', '', Discovery) = 'OK') and (SavedApp <> '') then Result := SavedApp;
end;

function InstallationDataDirectory: String;
var AppDirectory, Discovery, Key: String;
begin
 if IsUninstaller then AppDirectory := ExpandConstant('{app}') else AppDirectory := WizardDirValue;
 Key := AppDirectory + '|' + RequestedDataDirectory;
 if Key <> ResolutionKey then begin
   Discovery := DiscoverInstallation(AppDirectory, RequestedDataDirectory);
   ResolutionError := GetIniString('result', 'code', 'INSTALLATION_DISCOVERY_FAILED', Discovery);
   if ResolutionError = 'OK' then ResolutionError := '';
   ResolvedDataDirectory := GetIniString('result', 'data', '', Discovery);
   ResolutionKey := Key;
 end;
 Result := ResolvedDataDirectory;
end;

function InstallationDataConstant(Param: String): String;
begin
 Result := InstallationDataDirectory;
end;
