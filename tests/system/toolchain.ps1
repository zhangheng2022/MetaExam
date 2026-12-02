$ErrorActionPreference='Stop'
Import-Module (Join-Path $PSHOME 'Modules/Microsoft.PowerShell.Utility/Microsoft.PowerShell.Utility.psd1')
$root=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
$fixture=Join-Path ([IO.Path]::GetTempPath()) ('MetaExam-tools-'+[Guid]::NewGuid().ToString('N'))
$source=Join-Path $fixture 'source'
$bin=Join-Path $source 'package/bin'
[IO.Directory]::CreateDirectory($bin) | Out-Null
Push-Location -LiteralPath $fixture
try {
  $originalPath=$env:PATH
  $run=Join-Path $root 'tools/run.ps1'
  & $run --version
  if ($LASTEXITCODE -ne 0) { throw 'LAUNCH_FAILED' }
  $exitScript=Join-Path $fixture 'exit.cjs'
  'process.exit(23)' | Set-Content -LiteralPath $exitScript
  & $run exec node $exitScript
  if ($LASTEXITCODE -ne 23) { throw 'LAUNCH_EXIT_CODE_CHANGED' }
  if ($env:PATH -cne $originalPath -or (Get-Location).ProviderPath -ne $fixture) { throw 'LAUNCH_ENVIRONMENT_CHANGED' }

  $cli=Join-Path $bin 'pnpm.cjs'
  'verified' | Set-Content -LiteralPath $cli
  $archive=Join-Path $fixture 'pnpm.tgz'
  & tar.exe -czf $archive -C $source package
  if ($LASTEXITCODE) { throw 'FIXTURE_ARCHIVE_FAILED' }
  $pin=@{version='1.0.0';sha256=(Get-FileHash -LiteralPath $archive).Hash}
  $install=Join-Path $root 'tools/install-pnpm.ps1'
  & $install $fixture $pin 'pnpm@1.0.0'
  $installed=Join-Path $fixture 'pnpm/node_modules/pnpm/bin/pnpm.cjs'
  'altered' | Set-Content -LiteralPath $installed
  & $install $fixture $pin 'pnpm@1.0.0'
  if ((Get-Content -LiteralPath $installed) -cne 'verified') { throw 'CACHED_CLI_NOT_VERIFIED' }
  'invalid' | Set-Content -LiteralPath $archive
  try { & $install $fixture $pin 'pnpm@1.0.0'; throw 'CORRUPT_ARCHIVE_ACCEPTED' }
  catch { if ($_.Exception.Message -ne 'PNPM_CHECKSUM_MISMATCH') { throw } }
  try { & $install $fixture $pin 'pnpm@2.0.0'; throw 'VERSION_DRIFT_ACCEPTED' }
  catch { if ($_.Exception.Message -ne 'PNPM_VERSION_MISMATCH') { throw } }
  if ((Get-Content -LiteralPath $installed) -cne 'verified') { throw 'FAILED_INSTALL_CHANGED_CLI' }
} finally {
  Pop-Location
  $resolved=(Resolve-Path -LiteralPath $fixture).ProviderPath
  if ([IO.Path]::GetDirectoryName($resolved) -ne ([IO.Path]::GetTempPath()).TrimEnd('\')) { throw 'UNSAFE_TEST_DIRECTORY' }
  Remove-Item -LiteralPath $resolved -Force -Recurse
}
