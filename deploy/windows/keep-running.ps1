# SYS-platform-beta/windows-tasks-no-crash-restart: what keeps the two scheduled tasks' programs up (console, watchdog).
# Task Scheduler's own "restart on failure" only covers a task that could not start, never one whose program ended. So:
#   - Invoke-KeepRunning (admin-console.ps1, watchdog.ps1) starts the program again whenever it ends, whatever the reason;
#   - New-KeepRunningTrigger (the install scripts) also has Task Scheduler start the task every minute. While the task runs
#     that does nothing (MultipleInstances IgnoreNew); if this PowerShell itself was ended, it is back within a minute.
# So only a disabled task stays stopped: `lazarusmud-admin stop` and the install scripts disable it before they end it.

# cap: engineering first wait before a restart, doubled for each quick exit in a row
$KeepRunningFirstWaitS = 5
# cap: engineering longest wait before a restart
$KeepRunningMaxWaitS = 60
# cap: engineering a run this long was healthy: the next wait is the first one again
$KeepRunningHealthyS = 300

function Invoke-KeepRunning([string]$Script, [string]$EnvFile, [string]$Log) {
  $engine = (Resolve-Path (Join-Path $PSScriptRoot '..\..\packages\engine')).Path
  Set-Location $engine
  $wait = $KeepRunningFirstWaitS
  while ($true) {
    $started = Get-Date
    $why = 'unknown'
    try {
      # A copy left over from an earlier run (its PowerShell or cmd was ended, not it) would hold the port or run twice.
      Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" |
        Where-Object { $_.CommandLine -and $_.CommandLine.Contains($Script) -and $_.CommandLine.Contains($EnvFile) } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
      # Looked up each time: a Node.js update can move it.
      $node = (Get-Command node.exe).Source
      # cmd's >> appends the bytes as they are (Windows PowerShell's own redirection would write UTF-16).
      & cmd.exe /d /s /c "`"`"$node`" --env-file=`"$EnvFile`" --import tsx $Script >> `"$Log`" 2>&1`""
      $why = "exit $LASTEXITCODE"
    } catch { $why = "$_" }
    if (((Get-Date) - $started).TotalSeconds -ge $KeepRunningHealthyS) { $wait = $KeepRunningFirstWaitS }
    $line = @{ event = 'task_program_ended'; at = (Get-Date).ToUniversalTime().ToString('o'); script = $Script; why = $why; restartInS = $wait } | ConvertTo-Json -Compress
    try { [IO.File]::AppendAllText($Log, "$line`n") } catch { }  # an unwritable log must not end the loop
    Start-Sleep -Seconds $wait
    $wait = [Math]::Min($wait * 2, $KeepRunningMaxWaitS)
  }
}

function New-KeepRunningTrigger {
  New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
  # cap: engineering how soon a task whose PowerShell was ended is started again (Task Scheduler's shortest interval)
  New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 1)
}

# SYS-platform-beta/windows-docker-info-throws: under ErrorActionPreference Stop a missing docker, or anything it writes to
# stderr, would end the install script where only a warning is meant.
function Test-DockerAnswers {
  $ErrorActionPreference = 'Continue'
  try { & docker info *> $null; return $LASTEXITCODE -eq 0 } catch { return $false }
}
