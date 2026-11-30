function PowerShellPathLiteral(Value: String): String;
begin
 StringChangeEx(Value, '''', '''''', True);
 Result := '''' + Value + '''';
end;

function DatabasePathCompatibilityError(AppDirectory, DataDirectory: String): String;
var Script, Args: String; Code: Integer;
begin
 Script := '$ErrorActionPreference=''Stop''; try { $e=[Text.Encoding]::GetEncoding([Text.Encoding]::Default.CodePage,[Text.EncoderExceptionFallback]::new(),[Text.DecoderExceptionFallback]::new()); foreach($p in @(' + PowerShellPathLiteral(AppDirectory) + ',' + PowerShellPathLiteral(DataDirectory) + ')) { try { $null=$e.GetBytes($p) } catch { exit 1 } }; exit 0 } catch { exit 2 }';
 Args := '-NoProfile -NonInteractive -Command "' + Script + '"';
 Result := '';
 if not Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'), Args, '', SW_HIDE, ewWaitUntilTerminated, Code) then
   Result := 'Cannot validate database path encoding. Installation has not started.'
 else if Code = 1 then
   Result := 'The current Windows system locale cannot represent this installation/data path. For a new installation choose an English path, for example D:\MetaExam. Keep existing installation data; do not move or delete it.'
 else if Code <> 0 then
   Result := 'Cannot validate database path encoding. Installation has not started.';
end;
