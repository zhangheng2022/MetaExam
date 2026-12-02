param([Parameter(Mandatory=$true)][ValidatePattern('^[a-f0-9]{64}$')][string]$Identity)
$ErrorActionPreference = 'Stop'
$mutex = [System.Threading.Mutex]::new($false, ('Global\MetaExam.Install.' + $Identity))
$owned = $false
try {
  try { $owned = $mutex.WaitOne(0) } catch [System.Threading.AbandonedMutexException] { $owned = $true }
  if (-not $owned) { [Console]::Out.WriteLine('BUSY'); exit 2 }
  [Console]::Out.WriteLine('READY')
  [Console]::Out.Flush()
  # EOF releases the mutex if the parent exits unexpectedly.
  $null = [Console]::In.ReadLine()
} finally {
  if ($owned) { $mutex.ReleaseMutex() }
  $mutex.Dispose()
}
