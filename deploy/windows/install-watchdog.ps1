# SYS-platform-beta/watchdog-backup-cross-platform: the watchdog on a Windows host (deploy/guide/index.html#watchdog), the Task Scheduler
# version of the Mac's launchd job. A scheduled task ("LazarusMUD Watchdog") starts src\admin\watchdogLoop.ts hidden at
# sign-in and starts it again if it ends for any reason (keep-running.ps1); the loop makes one pass a minute (a task repeating every minute would flash a
# window each time). Docker Desktop also runs only while you are signed in, so sign-in is when there is a game to watch.
# Needs: Node.js 22+ and Docker Desktop, the repo's packages installed (pnpm install), your account in docker-users.
# A dry run first (prints the actions, takes none), from packages\engine:
#   node --env-file=C:\lazarusmud-data\watchdog.env --import tsx src\admin\watchdog.ts --dry-run
# Usage (PowerShell, as yourself, not as Administrator):
#   powershell -ExecutionPolicy Bypass -File deploy\windows\install-watchdog.ps1 C:\lazarusmud-data\watchdog.env
#   powershell -ExecutionPolicy Bypass -File deploy\windows\install-watchdog.ps1 -Uninstall
# Run again after moving the repo or the data folder.
param([Parameter(Position = 0)][string]$EnvFile, [switch]$Uninstall)
$ErrorActionPreference = 'Stop'
$task = 'LazarusMUD Watchdog'
. (Join-Path $PSScriptRoot 'keep-running.ps1')

function Stop-Loop {
  if (Get-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue) {
    Disable-ScheduledTask -TaskName $task | Out-Null  # or its every-minute start could bring it back meanwhile
    Stop-ScheduledTask -TaskName $task
  }
  # Ending the task stops the PowerShell wrapper; the node it started can outlive it.
  Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" |
    Where-Object { $_.CommandLine -like '*watchdogLoop.ts*' } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
}

if ($Uninstall) {
  Stop-Loop
  Unregister-ScheduledTask -TaskName $task -Confirm:$false -ErrorAction SilentlyContinue
  Write-Host 'watchdog removed'
  exit 0
}
if (-not $EnvFile) { throw 'usage: install-watchdog.ps1 <watchdog.env> | -Uninstall' }
$EnvFile = (Resolve-Path $EnvFile).Path
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$engine = Join-Path $repo 'packages\engine'

$node = (Get-Command node.exe -ErrorAction SilentlyContinue).Source
if (-not $node) { throw 'node.exe is not on PATH' }
$major = [int](& $node -p "process.versions.node.split('.')[0]")
if ($major -lt 22) { throw "Node $major is too old: --env-file needs Node 22 or newer" }
if (-not (Test-Path (Join-Path $engine 'node_modules\tsx'))) { throw "Run pnpm install in $repo first" }
if (-not (Test-DockerAnswers)) { Write-Warning "Docker isn't answering: install or start Docker Desktop, and make sure your account is in docker-users." }

# The log sits next to WATCHDOG_STATE, in the folder the admin console's installer locks (and this one does too).
$state = (Get-Content $EnvFile | Where-Object { $_ -match '^\s*WATCHDOG_STATE\s*=' } | Select-Object -Last 1)
if (-not $state) { throw "WATCHDOG_STATE is not set in $EnvFile" }
$state = ($state -replace '^\s*WATCHDOG_STATE\s*=\s*', '').Trim().Trim('"').Trim("'")
$stateDir = Split-Path ([IO.Path]::GetFullPath($state)) -Parent
New-Item -ItemType Directory -Force -Path $stateDir | Out-Null
& icacls.exe $stateDir /inheritance:r /grant:r "${env:USERNAME}:(OI)(CI)F" "SYSTEM:(OI)(CI)F" | Out-Null
& icacls.exe $EnvFile /inheritance:r /grant:r "${env:USERNAME}:F" "SYSTEM:F" | Out-Null
$log = Join-Path $stateDir 'watchdog.log'
$before = if (Test-Path $log) { @(Select-String -Path $log -Pattern 'watchdog_pass' -SimpleMatch).Count } else { 0 }

Stop-Loop
$wrapper = Join-Path $repo 'deploy\windows\watchdog.ps1'
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -WorkingDirectory $engine -Argument (
  "-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$wrapper`" -EnvFile `"$EnvFile`" -Log `"$log`"")
$trigger = New-KeepRunningTrigger
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
  -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
$principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName $task -Action $action -Trigger $trigger -Settings $settings -Principal $principal `
  -Description 'LazarusMUD watchdog, one pass a minute (deploy\windows\install-watchdog.ps1)' -Force | Out-Null
Start-ScheduledTask -TaskName $task

# The first pass runs at once; wait for it to log.
$passed = $false
for ($i = 0; $i -lt 60 -and -not $passed; $i++) {
  Start-Sleep 1
  if (Test-Path $log) { $passed = @(Select-String -Path $log -Pattern 'watchdog_pass' -SimpleMatch).Count -gt $before }
}
if (-not $passed) { throw "No watchdog pass logged yet; see $log" }
Write-Host "Watchdog: one pass a minute (task '$task', log $log). Last line:"
Get-Content $log -Tail 1
