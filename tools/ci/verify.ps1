param([switch]$Child,[ValidateSet('core','authoring','assessment','maintenance','coverage','product')][string]$Profile='product')
$ErrorActionPreference='Stop'
# pwsh callers can pass a module search path for another PowerShell edition.
Import-Module (Join-Path $PSHOME 'Modules/Microsoft.PowerShell.Security/Microsoft.PowerShell.Security.psd1')
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
$root=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
Set-Location $root
New-Item -ItemType Directory -Force '.local' | Out-Null
$log=Join-Path $root ('.local/ci-'+$Profile+'.log')
$tasksFile=Join-Path $root ('.local/ci-'+$Profile+'-tasks.json')
$catalog=Get-Content (Join-Path $PSScriptRoot 'profiles.json') -Raw -Encoding utf8 | ConvertFrom-Json
$selected=@($catalog.groups.$Profile)
if (-not $selected.Count) { throw 'CI_PROFILE_INVALID' }
$identity=[Security.Principal.WindowsIdentity]::GetCurrent()
$admin=([Security.Principal.WindowsPrincipal]::new($identity)).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $Child) {
  foreach($previousLog in @($log,($log+'.native'),$tasksFile,(Join-Path $root ('artifacts/ci-results/'+$Profile+'.json')))) {
    if(Test-Path -LiteralPath $previousLog){Remove-Item -LiteralPath $previousLog -Force}
  }
  Write-Output ('CI_PARENT_START admin='+$admin)
  $env:METAEXAM_CI_EXPECTED_SID=$identity.User.Value
  if ($admin) {
    if ($env:GITHUB_ACTIONS -ne 'true') { throw 'ELEVATED_CI_ONLY' }
    # Runner workspaces can inherit only the Administrators ACL; grant this same user
    # access before removing its admin group from the test token. No product ACL changes.
    & icacls.exe $root /grant:r ('*'+$identity.User.Value+':(OI)(CI)F') | Out-Null
    if ($LASTEXITCODE) { throw 'CI_WORKSPACE_ACL_FAILED' }
    $probe=Join-Path $root '.local/ci-admin-only.txt'
    [IO.File]::WriteAllText($probe,'CI permission probe; no secrets')
    $acl=[Security.AccessControl.FileSecurity]::new()
    $acl.SetAccessRuleProtection($true,$false)
    foreach($sid in @('S-1-5-32-544','S-1-5-18')) {
      $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new([Security.Principal.SecurityIdentifier]::new($sid),[Security.AccessControl.FileSystemRights]::FullControl,[Security.AccessControl.AccessControlType]::Allow))
    }
    Set-Acl -LiteralPath $probe -AclObject $acl
    $env:METAEXAM_CI_ADMIN_PROBE=$probe
    Add-Type -Path (Join-Path $PSScriptRoot 'RestrictedProcess.cs')
    $exe=Join-Path $env:SystemRoot 'System32/WindowsPowerShell/v1.0/powershell.exe'
    $command='"'+$exe+'" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "'+$PSCommandPath+'" -Child -Profile '+$Profile
    Write-Output 'CI_RESTRICTED_CHILD_START'
    $code=[MetaExamRestrictedProcess]::Run($exe,$command,$root,($log+'.native'))
    Write-Output ('CI_RESTRICTED_CHILD_EXIT='+$code)
    Remove-Item -LiteralPath $probe -Force
    Remove-Item Env:METAEXAM_CI_ADMIN_PROBE
  } else {
    & powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $PSCommandPath -Child -Profile $Profile
    $code=$LASTEXITCODE
  }
  if ($env:GITHUB_STEP_SUMMARY -and (Test-Path -LiteralPath $log)) {
    Get-Content -LiteralPath $log | Where-Object { $_.StartsWith('TASK_RESULT: ') } |
      ForEach-Object { '- '+$_.Substring(13) } |
      Add-Content -LiteralPath $env:GITHUB_STEP_SUMMARY -Encoding utf8
  }
  if ($code -eq 0) {
    $content=Get-Content -LiteralPath $log -Raw
    foreach($marker in @('CI_VERIFICATION_COMPLETE','PASS real non-administrator token, original Windows user preserved')) {
      if(-not $content.Contains($marker)){throw ('CI_VERIFICATION_INCOMPLETE: '+$marker)}
    }
  }
  if (Test-Path -LiteralPath $tasksFile) {
    $env:CI_PROCESS_EXIT=[string]$code
    & (Join-Path $root '.tools/node/node.exe') (Join-Path $PSScriptRoot 'results.mjs') record $Profile
    if ($LASTEXITCODE -ne 0 -and $code -eq 0) { $code=1 }
  } elseif ($code -eq 0) { throw 'CI_VERIFICATION_INCOMPLETE' }
  exit $code
}
& {
  if ($admin -or $identity.User.Value -ne $env:METAEXAM_CI_EXPECTED_SID) { throw 'CI_RESTRICTED_IDENTITY_REQUIRED' }
  Write-Output 'PASS real non-administrator token, original Windows user preserved'
  if ($env:METAEXAM_CI_ADMIN_PROBE) {
    $denied=$false
    try { [IO.File]::ReadAllText($env:METAEXAM_CI_ADMIN_PROBE) | Out-Null }
    catch [UnauthorizedAccessException] { $denied=$true }
    if(-not $denied){throw 'CI_ADMIN_FILE_ACCESS_NOT_REVOKED'}
    Write-Output 'PASS actual administrator-only file access denied'
  }
  $env:PATH=(Join-Path $root '.tools/node')+';'+(Join-Path $root '.tools/pnpm')+';'+$env:PATH
  $script:results=[Collections.Generic.List[object]]::new()
  function Task([string[]]$Arguments) {
    $taskName=$Arguments -join ' '
    if ($Arguments[0] -eq 'test') { $taskName='test '+$Arguments[1] }
    if ($Arguments[0] -eq 'exec') { $taskName='browser' }
    $timer=[Diagnostics.Stopwatch]::StartNew()
    Write-Output ('::group::'+$taskName)
    Write-Output ('TASK_START: '+$taskName)
    $exitCode=$null
    $global:LASTEXITCODE=$null
    $completed=$Arguments[0] -notin @('test','exec')
    $requiredMarker=if($Arguments[0] -eq 'test'){'TEST_SUITE_COMPLETE: '+$Arguments[1]}elseif($taskName -eq 'browser'){'CI_BROWSER_READY: msedge'}else{''}
    $evidence=[Collections.Generic.List[string]]::new()
    # Windows PowerShell represents native stderr as ErrorRecords; keep diagnostic
    # text, but determine success from exit status and actual test completion.
    $ErrorActionPreference='Continue'
    try {
      & (Join-Path $root '.tools/node/node.exe') (Join-Path $root '.tools/pnpm/node_modules/pnpm/bin/pnpm.cjs') @Arguments 2>&1 | ForEach-Object {
        $line=$_.ToString()
        if ($line -eq $requiredMarker) { $completed=$true }
        if ($line.StartsWith('PASS ') -or $line.StartsWith('ISOLATED_PACKAGE_SMOKE_PASSED') -or $line.StartsWith('SIGNING_OK:')) { $evidence.Add($line) }
        $line
      }
      $exitCode=$global:LASTEXITCODE
    } finally {
      $ErrorActionPreference='Stop'
      $timer.Stop()
      $seconds=[Math]::Round($timer.Elapsed.TotalSeconds,1)
      $success=$null -ne $exitCode -and $exitCode -eq 0 -and $completed
      $result=if($success){'success'}else{'failure'}
      $script:results.Add(@{name=$taskName;seconds=$seconds;exitCode=$exitCode;completed=$completed;status=$(if($success){'success'}else{'failure'})})
      Write-Output ('TASK_RESULT: '+$taskName+' '+$result+' '+$seconds+'s')
      Write-Output '::endgroup::'
    }
    if ($null -eq $exitCode -or $exitCode -ne 0) { throw ('CI_TASK_FAILED: '+($Arguments -join ' ')) }
    if (-not $completed) { throw ('CI_VERIFICATION_INCOMPLETE: '+$taskName) }
    $special=@{
      'test integration'='PASS closing Electron leaves API and worker running'
      'test package'='ISOLATED_PACKAGE_SMOKE_PASSED'
      'test issuer:package'='PASS packaged issuer real Electron'
      'test signing'='SIGNING_OK:'
    }
    if ($special.ContainsKey($taskName) -and -not @($evidence | Where-Object { $_.StartsWith($special[$taskName]) }).Count) {
      $script:results[$script:results.Count-1].completed=$false
      $script:results[$script:results.Count-1].status='failure'
      throw ('CI_VERIFICATION_INCOMPLETE: '+$taskName)
    }
    Write-Output ('TASK_OK: '+($Arguments -join ' '))
  }
  try {
    Task @('db:start')
    Task -Arguments @('exec','node','tools/ci/browser.mjs')
    foreach ($task in $selected) {
      if ($Profile -eq 'product' -and $task -eq 'signing' -and $env:CI_RESUME -eq 'true') { Task @('test',$task,'--verify-only','--packages') }
      else { Task @('test',$task) }
    }
  } finally {
    try { Task @('db:stop') }
    finally { @{restricted=$true;tasks=@($script:results.ToArray())} | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $tasksFile -Encoding utf8 }
  }
  Write-Output 'CI_VERIFICATION_COMPLETE'
} 2>&1 | ForEach-Object { $_.ToString() } | Tee-Object -FilePath $log
