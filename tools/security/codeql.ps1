$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
Set-Location $root
function Get-Sha256([string]$File) {
  $stream = [IO.File]::OpenRead($File)
  $hash = [Security.Cryptography.SHA256]::Create()
  try { return ([BitConverter]::ToString($hash.ComputeHash($stream))).Replace('-', '').ToLowerInvariant() }
  finally { $hash.Dispose(); $stream.Dispose() }
}
$lock = Get-Content (Join-Path $PSScriptRoot 'codeql-lock.json') -Raw -Encoding utf8 | ConvertFrom-Json
$cli = Join-Path $root '.local/codeql/codeql/codeql.exe'
$version = (& $cli version --format=json | ConvertFrom-Json)
if ($LASTEXITCODE -ne 0 -or $version.version -cne $lock.version -or $version.sha -cne $lock.cliCommit) { throw 'CODEQL_VERSION_MISMATCH' }
$id = [Guid]::NewGuid().ToString('N')
$work = Join-Path $root ('.local/codeql/run-' + $id)
$source = Join-Path $work 'source'
$database = Join-Path $work 'database'
$report = Join-Path $root ('artifacts/codeql/' + $id)
New-Item -ItemType Directory -Path $source,$report | Out-Null
$files = @(git -c core.quotepath=false ls-files --cached --others --exclude-standard | Sort-Object -Unique)
if ($LASTEXITCODE -ne 0 -or $files.Count -eq 0) { throw 'CODEQL_SOURCE_EMPTY' }
$inventory = @()
foreach ($file in $files) {
  $destination = [IO.Path]::GetFullPath((Join-Path $source $file))
  if (-not $destination.StartsWith($source + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) { throw 'CODEQL_SOURCE_PATH_INVALID' }
  New-Item -ItemType Directory -Force (Split-Path $destination -Parent) | Out-Null
  Copy-Item -LiteralPath (Join-Path $root $file) -Destination $destination
  $inventory += [ordered]@{ file=$file; sha256=(Get-Sha256 $destination) }
}
$inventory | ConvertTo-Json -Depth 4 | Set-Content (Join-Path $report 'source-inventory.json') -Encoding utf8
$sourceDigest = Get-Sha256 (Join-Path $report 'source-inventory.json')
# Process scope only: the official Windows extractor launches a PowerShell script.
$env:PSExecutionPolicyPreference = 'Bypass'
$ErrorActionPreference = 'Continue' # Windows PowerShell wraps native stderr as records, including progress.
& $cli database create $database --db-cluster '--language=javascript-typescript,actions' --build-mode=none ('--source-root=' + $source) --threads=4 --ram=8192 *> (Join-Path $report 'create.log')
$ErrorActionPreference = 'Stop'
if ($LASTEXITCODE -ne 0) { throw ('CODEQL_CREATE_FAILED: ' + $report) }
$scans = @()
foreach ($language in @('javascript','actions')) {
  $sarif = Join-Path $report ($language + '.sarif')
  $query = 'codeql/' + $language + '-queries:codeql-suites/' + $language + '-security-and-quality.qls'
  $ErrorActionPreference = 'Continue'
  & $cli database analyze (Join-Path $database $language) $query --format=sarif-latest ('--output=' + $sarif) --threads=4 --ram=8192 *> (Join-Path $report ($language + '.log'))
  $ErrorActionPreference = 'Stop'
  if ($LASTEXITCODE -ne 0) { throw ('CODEQL_ANALYZE_FAILED: ' + $report) }
  $document = Get-Content $sarif -Raw -Encoding utf8 | ConvertFrom-Json
  if (@($document.runs).Count -ne 1) { throw 'CODEQL_RUN_INVALID' }
  $run = $document.runs[0]
  if (@($run.invocations).Count -eq 0 -or @($run.invocations | Where-Object executionSuccessful -ne $true).Count) { throw 'CODEQL_EXECUTION_FAILED' }
  $pack = @($run.tool.extensions | Where-Object name -eq ('codeql/' + $language + '-queries'))
  if ($pack.Count -ne 1 -or ($pack[0].semanticVersion -split '\+')[0] -cne $lock.queryPacks.$language) { throw 'CODEQL_PACK_MISMATCH' }
  $prefix = if ($language -eq 'javascript') { 'js' } else { 'actions' }
  $notifications = @($run.invocations.toolExecutionNotifications)
  $extractedFiles = @($notifications | Where-Object { $_.descriptor.id -eq ($prefix + '/diagnostics/successfully-extracted-files') } | ForEach-Object { $_.locations.physicalLocation.artifactLocation.uri } | Sort-Object -Unique)
  $expectedFiles = @($notifications | Where-Object { $_.descriptor.id -eq ($prefix + '/baseline/expected-extracted-files') } | ForEach-Object { $_.locations.physicalLocation.artifactLocation.uri } | Sort-Object -Unique)
  if ($language -eq 'actions') { $expectedFiles = @($files | Where-Object { $_ -match '^\.github/(workflows/[^/]+\.ya?ml|actions/.*/action\.ya?ml)$' }) }
  $missing = @($expectedFiles | Where-Object { $_ -cnotin $extractedFiles })
  $expected = $expectedFiles.Count
  $extracted = $expected - $missing.Count
  if ($expected -eq 0 -or $missing.Count -ne 0 -or @($notifications | Where-Object level -eq 'error').Count) { throw 'CODEQL_EXTRACTION_INCOMPLETE' }
  $count = @($run.results).Count
  $scans += [ordered]@{language=$language; query=$query; extracted=$extracted; expected=$expected; alerts=$count; sarifSha256=(Get-Sha256 $sarif)}
}
$success = @($scans | Where-Object alerts -ne 0).Count -eq 0
[ordered]@{format=1; baselineCommit='fa5d18bc6eca7352680ee0bfd0f0e2919243b2a9'; checkedOutCommit=(git rev-parse HEAD); sourceDigest=$sourceDigest; codeql=$lock.version; queryPacks=$lock.queryPacks; success=$success; scans=$scans} | ConvertTo-Json -Depth 6 | Set-Content (Join-Path $report 'result.json') -Encoding utf8
if (-not $success) { throw ('CODEQL_ALERTS_REMAIN: ' + $report) }
Write-Output ('CODEQL_ZERO_ALERTS: ' + $report)
