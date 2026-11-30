[Console]::InputEncoding=[Text.UTF8Encoding]::new($false); [Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); 
$ErrorActionPreference = 'Stop'
try {
    $root = [IO.Path]::GetFullPath([Console]::In.ReadToEnd().Trim())
    $executable = Join-Path $root 'manager\MetaExam.Manager.exe'
    # Old managers do not yet veto Restart Manager queries. Do not interrupt
    # their maintenance subprocesses. The caller already holds the install lock.
    for ($idleAttempt = 0; $idleAttempt -lt 25; $idleAttempt++) {
        $all = @(Get-CimInstance Win32_Process)
        $owned = @($all | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.Equals($executable, [StringComparison]::OrdinalIgnoreCase) })
        if ($owned.Count -eq 0) { exit 0 }
        $ids = @($owned | ForEach-Object { [int]$_.ProcessId })
        $descendants = @($ids)
        do {
            $children = @($all | Where-Object { $_.ParentProcessId -in $descendants -and $_.ProcessId -notin $descendants })
            if ($children.Count) { $descendants += @($children | ForEach-Object { [int]$_.ProcessId }) }
        } while ($children.Count)
        if (@($descendants | Where-Object { $_ -notin $ids }).Count -eq 0) { break }
        if ($idleAttempt -eq 24) { throw 'MANAGER_EXIT_UNAVAILABLE' }
        Start-Sleep -Milliseconds 200
    }
    $main = @($owned | Where-Object { $_.ParentProcessId -notin $ids } | ForEach-Object { [int]$_.ProcessId })
    if ($main.Count -eq 0) { throw 'MANAGER_EXIT_UNAVAILABLE' }
    Add-Type -Path (Join-Path $PSScriptRoot 'manager-shutdown.cs')
    [MetaExamManagerShutdown]::Close([int[]]$main, $executable)
    for ($attempt = 0; $attempt -lt 50; $attempt++) {
        $remaining = @(Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.Equals($executable, [StringComparison]::OrdinalIgnoreCase) })
        if ($remaining.Count -eq 0) { exit 0 }
        Start-Sleep -Milliseconds 100
    }
    throw 'MANAGER_EXIT_UNAVAILABLE'
} catch {
    [Console]::Error.WriteLine('MANAGER_EXIT_UNAVAILABLE')
    exit 1
}
