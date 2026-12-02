param([string]$Destination, [string]$Url, [string]$Sha256, [string]$Proxy)
$ErrorActionPreference='Stop'
$target=$ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Destination)
$temp=$target+'.'+[Guid]::NewGuid().ToString('N')+'.tmp'
# The OS releases this handle after a crash. Keep the lock file so concurrent
# installers always lock the same object.
$lock=[IO.File]::Open($target+'.lock','OpenOrCreate','ReadWrite','None')
try {
  if([IO.File]::Exists($target) -and (Get-FileHash -LiteralPath $target).Hash -eq $Sha256){return}
  $downloadArgs=@('-L','--fail','--retry','2','--tlsv1.2','--tls-max','1.2',$Url,'-o',$temp)
  if($Proxy){$downloadArgs=@('--proxy',$Proxy)+$downloadArgs}
  & curl.exe @downloadArgs
  if($LASTEXITCODE -ne 0){throw "Download failed: $Url"}
  if((Get-FileHash -LiteralPath $temp).Hash -ne $Sha256){throw "Checksum mismatch: $Destination"}
  if([IO.File]::Exists($target)){
    $quarantine=$target+'.'+[Guid]::NewGuid().ToString('N')+'.invalid'
    [IO.File]::Replace($temp,$target,$quarantine)
  } else {
    [IO.File]::Move($temp,$target)
  }
} finally {
  try { [IO.File]::Delete($temp) } finally { $lock.Dispose() }
}
