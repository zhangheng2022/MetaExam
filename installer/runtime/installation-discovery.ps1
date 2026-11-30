param([string]$AppDirectory, [string]$OutputFile, [switch]$CurrentInstallation)
$ErrorActionPreference = 'Stop'
function Get-ActiveServiceDataDirectory([string]$App, [object[]]$Services) {
  if ($Services.Count -eq 0) { return $null }
  $config = $null
  $seen = @{}
  foreach ($service in $Services) {
    $id = $service.Name
    if ($id -notin @('MetaExam.Api','MetaExam.Worker','MetaExam.Postgres') -or $seen.ContainsKey($id)) { throw 'INSTALLATION_SERVICE_OWNERSHIP' }
    $seen[$id] = $true
    $exe = Join-Path $App ('services\' + $id + '.exe')
    if ($service.PathName.Trim().Trim('"') -ine $exe -or $service.StartName -ine ('NT SERVICE\' + $id)) { throw 'INSTALLATION_SERVICE_DIRECTORY_MISMATCH' }
    $xmlFile = Join-Path $App ('services\' + $id + '.xml')
    $item = Get-Item -LiteralPath $xmlFile
    if ($item.Length -gt 65536 -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'INSTALLATION_SERVICE_CONFIG_INVALID' }
    $settings = [Xml.XmlReaderSettings]::new()
    $settings.DtdProcessing = [Xml.DtdProcessing]::Prohibit
    $settings.XmlResolver = $null
    $reader = [Xml.XmlReader]::Create($xmlFile, $settings)
    try {
      $xml = [Xml.XmlDocument]::new()
      $xml.XmlResolver = $null
      $xml.Load($reader)
    } finally { $reader.Dispose() }
    $nodes = @($xml.SelectNodes('/service/env[@name="METAEXAM_CONFIG"]'))
    if ($nodes.Count -ne 1 -or $xml.service.id -cne $id -or
        $xml.service.executable -ine (Join-Path $App 'runtime\node.exe') -or
        $xml.service.workingdirectory -ine $App) { throw 'INSTALLATION_SERVICE_CONFIG_INVALID' }
    $candidate = $nodes[0].GetAttribute('value')
    if ($candidate -notmatch '^[a-zA-Z]:[\\/]' -or [IO.Path]::GetFileName($candidate) -ine 'config.json') { throw 'INSTALLATION_SERVICE_CONFIG_INVALID' }
    $candidate = [IO.Path]::GetFullPath($candidate)
    if ($config -and $config -ine $candidate) { throw 'INSTALLATION_SERVICE_DATA_MISMATCH' }
    $config = $candidate
  }
  if (-not (Test-Path -LiteralPath $config -PathType Leaf)) { throw 'INSTALLATION_SERVICE_CONFIG_MISSING' }
  return Split-Path -Parent $config
}

# Dot-sourcing exposes the read-only classifier for isolated inventory tests.
if (-not $AppDirectory) { return }
try {
  if (-not [IO.Path]::IsPathRooted($AppDirectory)) { throw 'INSTALLATION_DIRECTORY_REQUIRED' }
  $app = [IO.Path]::GetFullPath($AppDirectory).TrimEnd('\')
  $data = Join-Path $app 'data'
  $mode = 'new'
  $file = Join-Path $data 'installation.json'
  # Follow only services registered to this exact program directory. Never scan
  # ProgramData, registry pointers or retained location files for old installs.
  if (-not (Test-Path -LiteralPath $file)) {
    $services = @(Get-CimInstance Win32_Service | Where-Object { $_.Name -in @('MetaExam.Api','MetaExam.Worker','MetaExam.Postgres') })
    $owned = @($services | Where-Object { $_.PathName.Trim().Trim('"') -ieq (Join-Path $app ('services\' + $_.Name + '.exe')) })
    $activeData = if ($owned.Count) { Get-ActiveServiceDataDirectory $app $services } else { $null }
    if ($activeData) {
      $data = $activeData
      $file = Join-Path $data 'installation.json'
      $mode = 'recover'
    }
  }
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
