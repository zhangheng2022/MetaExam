param([Parameter(ValueFromRemainingArguments=$true)][string[]]$TaskArgs)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$node = Join-Path $root '.tools\node'
if (-not (Test-Path (Join-Path $node 'node.exe'))) { throw 'Run tools/bootstrap.ps1 first.' }
$callerPath = $env:PATH
Push-Location -LiteralPath $root
try {
  $env:PATH = $node + ';' + (Join-Path $root '.tools\pnpm') + ';' + $callerPath
  & (Join-Path $node 'node.exe') (Join-Path $root '.tools\pnpm\node_modules\pnpm\bin\pnpm.cjs') @TaskArgs
  $code = $LASTEXITCODE
} finally {
  $env:PATH = $callerPath
  Pop-Location
}
exit $code
