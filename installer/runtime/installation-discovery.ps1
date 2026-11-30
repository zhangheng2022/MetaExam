param([string]$AppDirectory, [string]$ExplicitData, [string]$OutputFile, [switch]$CurrentInstallation)
$ErrorActionPreference = 'Stop'
function Read-InstallationRecord([string]$Directory) {
  $file = Join-Path $Directory 'installation.json'
  if (-not (Test-Path -LiteralPath $file)) { return $null }
  $record = Get-Content -LiteralPath $file -Encoding UTF8 -Raw | ConvertFrom-Json
  if ($record.product -ne 'MetaExam' -or $record.phase -notin @('installed', 'configuring', 'uninstalled') -or
      -not [IO.Path]::IsPathRooted($record.app) -or
      [IO.Path]::GetFullPath($record.data).TrimEnd('\') -ine [IO.Path]::GetFullPath($Directory).TrimEnd('\')) {
    throw 'INSTALLATION_RECORD_INVALID'
  }
  return $record
}
try {
  $saved = Get-ItemProperty -LiteralPath 'HKLM:\SOFTWARE\MetaExam\Installation' -ErrorAction SilentlyContinue
  $candidates = @()
  if ($ExplicitData) {
    $candidates += $ExplicitData
  } else {
    if ($AppDirectory) {
      $candidates += Join-Path $AppDirectory 'data'
      $locator = Join-Path $AppDirectory 'installation-location.json'
      if (Test-Path -LiteralPath $locator) {
        $binding = Get-Content -LiteralPath $locator -Encoding UTF8 -Raw | ConvertFrom-Json
        if ($binding.format -ne 1 -or $binding.app -ine $AppDirectory) { throw 'INSTALLATION_LOCATION_INVALID' }
        $candidates += $binding.data
      }
    }
    if ($saved.Data) { $candidates += $saved.Data }
    if ($saved.App) { $candidates += Join-Path $saved.App 'data' }
    $candidates += Join-Path $env:ProgramData 'MetaExam'
  }
  $records = @($candidates | Where-Object { $_ } | ForEach-Object { [IO.Path]::GetFullPath($_).TrimEnd('\') } |
    Sort-Object -Unique | ForEach-Object { Read-InstallationRecord $_ } | Where-Object { $_ })
  if ($CurrentInstallation) {
    $records = @($records | Where-Object { $_.app -ieq $AppDirectory })
    if ($records.Count -ne 1) { throw 'INSTALLATION_RECORD_REQUIRED' }
  }
  if ($records.Count -gt 1) { throw 'INSTALLATION_MULTIPLE_RECORDS' }
  if ($ExplicitData -and $records.Count -ne 1) { throw 'INSTALLATION_RECORD_REQUIRED' }
  $data = ''; $original = ''; $mode = 'new'
  if ($records.Count -eq 1) {
    $record = $records[0]; $data = $record.data; $original = $record.app; $mode = $record.phase
    $pendingFile = Join-Path $data 'upgrade-pending.json'
    if (Test-Path -LiteralPath $pendingFile) {
      $pending = Get-Content -LiteralPath $pendingFile -Encoding UTF8 -Raw | ConvertFrom-Json
      if ($pending.data -ine $data -or -not [IO.Path]::IsPathRooted($pending.app)) { throw 'INSTALLATION_PENDING_INVALID' }
      $original = $pending.app
    }
  } elseif ($AppDirectory) { $data = Join-Path $AppDirectory 'data' }
  [IO.File]::WriteAllText($OutputFile, "[result]`r`ncode=OK`r`ndata=$data`r`napp=$original`r`nmode=$mode`r`n", [Text.Encoding]::Unicode)
} catch {
  $code = $_.Exception.Message
  if ($code -cnotmatch '^[A-Z_]+$') { $code = 'INSTALLATION_DISCOVERY_FAILED' }
  [IO.File]::WriteAllText($OutputFile, "[result]`r`ncode=$code`r`n", [Text.Encoding]::Unicode)
  exit 1
}
