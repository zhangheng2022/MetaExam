#ifndef DotNetSha256
  #error DotNetSha256 must come from the verified toolchain lock
#endif
#ifndef VCRuntimeSha256
  #error VCRuntimeSha256 must come from the verified toolchain lock
#endif
#include "prerequisites.iss"

function DependencyReady(Name: String): Boolean;
var
  Release, Installed, Major, Minor, Build: Cardinal;
  Key: String;
begin
  Result := False;
  if Name = 'dotnet' then begin
    Release := 0;
    RegQueryDWordValue(HKLM64, 'SOFTWARE\Microsoft\NET Framework Setup\NDP\v4\Full', 'Release', Release);
    Result := DotNetReady(Release);
  end else if Name = 'vc' then begin
    Installed := 0; Major := 0; Minor := 0; Build := 0;
    Key := 'SOFTWARE\Microsoft\VisualStudio\14.0\VC\Runtimes\x64';
    RegQueryDWordValue(HKLM64, Key, 'Installed', Installed);
    RegQueryDWordValue(HKLM64, Key, 'Major', Major);
    RegQueryDWordValue(HKLM64, Key, 'Minor', Minor);
    RegQueryDWordValue(HKLM64, Key, 'Bld', Build);
    Result := VCRuntimeReady(Installed, Major, Minor, Build);
  end;
end;

function InstallDependency(Name: String; var Code: Integer): Boolean;
var
  FileName, Hash, Args, Title: String;
  Progress: TOutputProgressWizardPage;
begin
  Result := False;
  if Name = 'dotnet' then begin
    FileName := 'dotnetfx462.exe'; Hash := '{#DotNetSha256}';
    Title := 'Installing Microsoft .NET Framework 4.6.2...';
    Args := '/q /norestart /log "' + ExpandConstant('{tmp}\MetaExam-dotnet.log') + '"';
  end else if Name = 'vc' then begin
    FileName := 'vc_redist.x64.exe'; Hash := '{#VCRuntimeSha256}';
    Title := 'Installing Microsoft Visual C++ x64 Runtime...';
    Args := '/install /quiet /norestart /log "' + ExpandConstant('{tmp}\MetaExam-vc.log') + '"';
  end else Exit;
  Progress := CreateOutputProgressPage('Installing required components', 'Required components are included for offline installation.');
  Progress.SetText(Title, 'Please wait. Windows will not restart automatically.');
  Progress.Show;
  try
    ExtractTemporaryFile(FileName);
    FileName := ExpandConstant('{tmp}\') + FileName;
    if CompareText(GetSHA256OfFile(FileName), Hash) <> 0 then begin
      Log('DEPENDENCY_HASH_MISMATCH: ' + Name);
      Exit;
    end;
    Result := Exec(FileName, Args, ExpandConstant('{tmp}'), SW_HIDE, ewWaitUntilTerminated, Code);
  finally
    Progress.Hide;
  end;
end;
