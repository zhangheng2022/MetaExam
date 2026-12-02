param(
  [Parameter(Mandatory=$true)][string]$ToolsDirectory,
  [Parameter(Mandatory=$true)]$Package,
  [Parameter(Mandatory=$true)][string]$PackageManager
)
$ErrorActionPreference='Stop'
Import-Module (Join-Path $PSHOME 'Modules/Microsoft.PowerShell.Utility/Microsoft.PowerShell.Utility.psd1')
if ($PackageManager -cne ('pnpm@' + $Package.version)) { throw 'PNPM_VERSION_MISMATCH' }
$toolsRoot = (Resolve-Path -LiteralPath $ToolsDirectory).ProviderPath
$archive = Join-Path $toolsRoot 'pnpm.tgz'
if ((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash -ne $Package.sha256) { throw 'PNPM_CHECKSUM_MISMATCH' }
$modules = Join-Path $toolsRoot 'pnpm\node_modules'
[IO.Directory]::CreateDirectory($modules) | Out-Null
$target = Join-Path $modules 'pnpm'
$staging = Join-Path $modules ('pnpm-stage-' + [Guid]::NewGuid().ToString('N'))
$previous = Join-Path $modules ('pnpm-old-' + [Guid]::NewGuid().ToString('N'))
$locked = [IO.File]::Open((Join-Path $modules '.install.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
$installed = $false
try {
  New-Item -ItemType Directory -Path $staging | Out-Null
  & tar.exe -xf $archive -C $staging --strip-components=1
  if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath (Join-Path $staging 'bin\pnpm.cjs') -PathType Leaf)) { throw 'PNPM_EXTRACTION_FAILED' }
  if ([IO.Directory]::Exists($target)) {
    if ((Get-Item -LiteralPath $target -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'UNSAFE_PNPM_DIRECTORY' }
    [IO.Directory]::Move($target, $previous)
  }
  try {
    [IO.Directory]::Move($staging, $target)
    $installed = $true
  }
  catch {
    if ([IO.Directory]::Exists($previous)) { [IO.Directory]::Move($previous, $target) }
    throw
  }
} finally {
  try {
    foreach ($candidate in @($staging, $previous)) {
      if (-not (Test-Path -LiteralPath $candidate)) { continue }
      $resolved = (Resolve-Path -LiteralPath $candidate).ProviderPath
      if ([IO.Path]::GetDirectoryName($resolved) -ne $modules) { throw 'UNSAFE_PNPM_DIRECTORY' }
      if ($candidate -eq $previous -and -not $installed) { continue }
      Remove-Item -LiteralPath $resolved -Recurse -Force
    }
  } finally { $locked.Dispose() }
}
