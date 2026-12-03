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
  # Compare the UTF-8 argument bytes independently of the Windows console code page.
  $argument=([string][char]0x4e24)+[char]0x4e2a+' words'
  $echoed=& $run exec node -e "console.log(Buffer.from(process.argv[1]).toString('hex'))" -- $argument
  if ($LASTEXITCODE -ne 0 -or $echoed -cne 'e4b8a4e4b8aa20776f726473') { throw 'LAUNCH_SHORT_OPTION_CHANGED' }
  if ($env:PATH -cne $originalPath -or (Get-Location).ProviderPath -ne $fixture) { throw 'LAUNCH_ENVIRONMENT_CHANGED' }

  $cli=Join-Path $bin 'pnpm.cjs'
  'verified' | Set-Content -LiteralPath $cli
  $archive=Join-Path $fixture 'pnpm.tgz'
  & tar.exe -czf $archive -C $source package
  if ($LASTEXITCODE) { throw 'FIXTURE_ARCHIVE_FAILED' }
  $pin=@{version='1.0.0';sha256=(Get-FileHash -LiteralPath $archive).Hash}
  $cache=Join-Path $fixture 'cached.tgz'
  $download=Join-Path $root 'tools/cache-download.ps1'
  $localUrl=([Uri]$archive).AbsoluteUri
  & {
    function curl.exe {
      [IO.File]::WriteAllText($args[-1],'first chunk')
      $global:LASTEXITCODE=18
    }
    try { & $download $cache $localUrl $pin.sha256; throw 'PARTIAL_DOWNLOAD_ACCEPTED' }
    catch { if($_.Exception.Message -notlike 'Download failed:*'){throw} }
  }
  if((Test-Path -LiteralPath $cache) -or @(Get-ChildItem -LiteralPath $fixture -Filter 'cached.tgz.*.tmp').Count){throw 'PARTIAL_DOWNLOAD_PUBLISHED'}
  [IO.File]::WriteAllText($cache,'old partial')
  try { & $download $cache $localUrl ('0'*64); throw 'BAD_DOWNLOAD_ACCEPTED' }
  catch { if($_.Exception.Message -notlike 'Checksum mismatch:*'){throw} }
  & $download $cache $localUrl $pin.sha256
  & $download $cache ($localUrl+'-missing') $pin.sha256
  $isolated=@(Get-ChildItem -LiteralPath $fixture -Filter 'cached.tgz.*.invalid')
  if ((Get-FileHash -LiteralPath $cache).Hash -ne $pin.sha256 -or $isolated.Count -ne 1 -or [IO.File]::ReadAllText($isolated[0].FullName) -ne 'old partial') { throw 'CACHE_RETRY_FAILED' }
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
