function RetainedInstallationDirectory(Param: String): String;
var SavedApp, SavedData: String;
begin
 Result := ExpandConstant('{autopf}\MetaExam');
 if RegQueryStringValue(HKLM64, 'Software\MetaExam\Installation', 'App', SavedApp) and
    RegQueryStringValue(HKLM64, 'Software\MetaExam\Installation', 'Data', SavedData) and
    FileExists(SavedData + '\installation.json') then Result := SavedApp;
end;

function SelectInstallationDataDirectory(LocalData, LegacyData, SavedData: String): String;
begin
 if FileExists(LocalData + '\installation.json') then Result := LocalData
 else if FileExists(LegacyData + '\installation.json') then Result := LegacyData
 else if (SavedData <> '') and FileExists(SavedData + '\installation.json') then Result := SavedData
 else Result := LocalData;
end;

function InstallationDataDirectory: String;
var SavedData, AppDirectory: String;
begin
 SavedData := '';
 RegQueryStringValue(HKLM64, 'Software\MetaExam\Installation', 'Data', SavedData);
 if IsUninstaller then AppDirectory := ExpandConstant('{app}') else AppDirectory := WizardDirValue;
 Result := SelectInstallationDataDirectory(AddBackslash(AppDirectory) + 'data', ExpandConstant('{commonappdata}\MetaExam'), SavedData);
end;

function InstallationDataConstant(Param: String): String;
begin
 Result := InstallationDataDirectory;
end;
