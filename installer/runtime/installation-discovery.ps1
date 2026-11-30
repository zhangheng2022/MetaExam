param([string]$AppDirectory, [string]$OutputFile, [switch]$CurrentInstallation)
$ErrorActionPreference = 'Stop'
try {
  if (-not [IO.Path]::IsPathRooted($AppDirectory)) { throw 'INSTALLATION_DIRECTORY_REQUIRED' }
  $app = [IO.Path]::GetFullPath($AppDirectory).TrimEnd('\')
  $data = Join-Path $app 'data'
  $mode = 'new'
  $file = Join-Path $data 'installation.json'
  # Do not scan registry pointers, ProgramData or old location files.
  if (Test-Path -LiteralPath $file) {
    $record = Get-Content -LiteralPath $file -Encoding UTF8 -Raw | ConvertFrom-Json
    if ($record.product -ne 'MetaExam' -or $record.phase -notin @('installed', 'configuring', 'uninstalled') -or
        $record.app -ine $app -or $record.data -ine $data) { throw 'INSTALLATION_RECORD_INVALID' }
    if ($record.phase -eq 'uninstalled' -and -not $CurrentInstallation) { throw 'INSTALLATION_OLD_DATA_PRESENT' }
    $mode = $record.phase
  } elseif ($CurrentInstallation) { throw 'INSTALLATION_RECORD_REQUIRED' }
  [IO.File]::WriteAllText($OutputFile, "[result]`r`ncode=OK`r`ndata=$data`r`napp=$app`r`nmode=$mode`r`n", [Text.Encoding]::Unicode)
} catch {
  $code = $_.Exception.Message
  if ($code -cnotmatch '^[A-Z_]+$') { $code = 'INSTALLATION_DISCOVERY_FAILED' }
  [IO.File]::WriteAllText($OutputFile, "[result]`r`ncode=$code`r`n", [Text.Encoding]::Unicode)
  exit 1
}
