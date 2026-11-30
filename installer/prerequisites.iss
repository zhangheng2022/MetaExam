{ Shared dependency orchestration. OS adapters are supplied by the production
  installer; the isolated regression harness supplies its own adapters. }
function DependencyReady(Name: String): Boolean; forward;
function InstallDependency(Name: String; var Code: Integer): Boolean; forward;

var
  DependencyRestartRequired: Boolean;

function DotNetReady(Release: Cardinal): Boolean;
begin
  Result := Release >= 394802;
end;

function VCRuntimeReady(Installed, Major, Minor, Build: Cardinal): Boolean;
begin
  { Minimum matches the pinned 14.44.35211.0 x64 redistributable. }
  Result := (Installed = 1) and ((Major > 14) or
    ((Major = 14) and ((Minor > 44) or ((Minor = 44) and (Build >= 35211)))));
end;

function PrepareDependencies(var NeedsRestart: Boolean): String;
var
  Index, Code: Integer;
  Name: String;
begin
  Result := '';
  if DependencyRestartRequired then begin
    NeedsRestart := True;
    Result := 'DEPENDENCY_RESTART_REQUIRED: Restart Windows, then run this same installer again to finish installation.';
    Exit;
  end;
  for Index := 0 to 1 do begin
    if Index = 0 then Name := 'dotnet' else Name := 'vc';
    if not DependencyReady(Name) then begin
      Log('DEPENDENCY_INSTALL: ' + Name);
      if not InstallDependency(Name, Code) then begin
        Result := 'DEPENDENCY_START_FAILED: ' + Name + '. Retry this installer. See the setup log.';
        Exit;
      end;
      Log('DEPENDENCY_RESULT: ' + Name + ' ' + IntToStr(Code));
      if (Code = 3010) or (Code = 1641) then begin
        DependencyRestartRequired := True;
        NeedsRestart := True;
        Result := 'DEPENDENCY_RESTART_REQUIRED: Restart Windows, then run this same installer again to finish installation.';
        Exit;
      end;
      if (Code <> 0) and not ((Name = 'vc') and (Code = 1638)) then begin
        Result := 'DEPENDENCY_INSTALL_FAILED: ' + Name + ' (exit ' + IntToStr(Code) + '). Retry this installer. See the setup log.';
        Exit;
      end;
      if not DependencyReady(Name) then begin
        Result := 'DEPENDENCY_NOT_READY: ' + Name + '. The required runtime was not detected after installation.';
        Exit;
      end;
    end;
  end;
end;
