# SYS-platform-beta/admin-console-cross-platform: the admin console on a Windows host, always on and one click away.
#   1. a scheduled task ("LazarusMUD Admin Console") runs it hidden on 127.0.0.1:<port> from sign-in on, starting it again if
#      it ends for any reason (keep-running.ps1; ADMIN_CONSOLE_PORT in the watchdog.env, default 3600);
#   2. "LazarusMUD Admin" in the Start menu signs you in; %LOCALAPPDATA%\LazarusMUD\lazarusmud-admin.cmd also starts, stops
#      and restarts it.
# Needs: Node.js 22+ and Docker Desktop, the repo's packages installed (pnpm install), your account in docker-users.
# Usage (PowerShell, as yourself, not as Administrator):
#   powershell -ExecutionPolicy Bypass -File deploy\windows\install-admin-console.ps1 [watchdog.env]
# With no path it finds the settings itself: the file the installed task already uses, else $env:LAZARUSMUD_DATA\watchdog.env.
# The default C:\lazarusmud-data is only suggested, never used unasked (any account can make a folder at C:\). Run again after moving the repo or the data folder.
# Uninstall: lazarusmud-admin.cmd stop, then Unregister-ScheduledTask -TaskName 'LazarusMUD Admin Console' -Confirm:$false, then delete
#            "LazarusMUD Admin.lnk" from the Start menu's Programs folder and %LOCALAPPDATA%\LazarusMUD.
param([Parameter(Position = 0)][string]$EnvFile)
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$engine = Join-Path $repo 'packages\engine'
$task = 'LazarusMUD Admin Console'
. (Join-Path $PSScriptRoot 'keep-running.ps1')

if (-not $EnvFile) {
  $tried = @()
  $installed = Get-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue
  if ($installed -and $installed.Actions[0].Arguments -match '-EnvFile "([^"]+)"') { $tried += $Matches[1] }
  if ($env:LAZARUSMUD_DATA) { $tried += (Join-Path $env:LAZARUSMUD_DATA 'watchdog.env') }
  $EnvFile = $tried | Where-Object { Test-Path $_ -PathType Leaf } | Select-Object -First 1
  if (-not $EnvFile) {
    # Any account can make a folder at C:\, so the default data folder is never used unasked: it is named back to you.
    $default = 'C:\lazarusmud-data\watchdog.env'
    $hint = if (Test-Path $default -PathType Leaf) { "Found $default. If it is yours, run this again with that path after it." }
            else { "If your data folder is somewhere else, run this again with <data folder>\watchdog.env after it." }
    throw ("Can't find your console settings (watchdog.env). Looked for: " + ((@($tried) + $default) -join ', ') + ". " +
      "If you haven't installed LazarusMUD yet, run the installer: node deploy\install.mjs. " + $hint)
  }
  Write-Host "Using the settings in $EnvFile"
}
$EnvFile = (Resolve-Path $EnvFile).Path

$node = (Get-Command node.exe -ErrorAction SilentlyContinue).Source
if (-not $node) { throw 'node.exe is not on PATH' }
$major = [int](& $node -p "process.versions.node.split('.')[0]")
if ($major -lt 22) { throw "Node $major is too old: --env-file needs Node 22 or newer" }
if (-not (Test-Path (Join-Path $engine 'node_modules\tsx'))) { throw "Run pnpm install in $repo first" }
if (-not (Test-DockerAnswers)) { Write-Warning "Docker isn't answering: install or start Docker Desktop, and make sure your account is in docker-users." }

# The same lookup as admin/consoleHost.ts: the token, session secret and log sit next to WATCHDOG_STATE.
$state = (Get-Content $EnvFile | Where-Object { $_ -match '^\s*WATCHDOG_STATE\s*=' } | Select-Object -Last 1)
if (-not $state) { throw "WATCHDOG_STATE is not set in $EnvFile" }
$state = ($state -replace '^\s*WATCHDOG_STATE\s*=\s*', '').Trim().Trim('"').Trim("'")
$stateDir = Split-Path ([IO.Path]::GetFullPath($state)) -Parent
$portLine = (Get-Content $EnvFile | Where-Object { $_ -match '^\s*ADMIN_CONSOLE_PORT\s*=' } | Select-Object -Last 1)
$port = 3600
if ($portLine) {
  $p = ($portLine -replace '^\s*ADMIN_CONSOLE_PORT\s*=\s*', '').Trim().Trim('"').Trim("'")
  if ($p -notmatch '^\d+$' -or [int]$p -lt 1024 -or [int]$p -gt 65535) {
    throw "ADMIN_CONSOLE_PORT in $EnvFile must be a number from 1024 to 65535"
  }
  $port = [int]$p
}
New-Item -ItemType Directory -Force -Path $stateDir | Out-Null
# Windows ignores the 0600 the console asks for: make the folder private before the console first writes its token and
# session secret there (new files inherit this), and the env file too (it holds the GitHub tokens).
& icacls.exe $stateDir /inheritance:r /grant:r "${env:USERNAME}:(OI)(CI)F" "SYSTEM:(OI)(CI)F" | Out-Null
if ($LASTEXITCODE -ne 0) { throw "Could not lock $stateDir to your account (icacls failed)" }
& icacls.exe $EnvFile /inheritance:r /grant:r "${env:USERNAME}:F" "SYSTEM:F" | Out-Null
if ($LASTEXITCODE -ne 0) { throw "Could not lock $EnvFile to your account (icacls failed)" }
$log = Join-Path $stateDir 'admin-console.log'

# Another program on the port stops the install here, before anything of an installed console is touched. A console of ours on
# it (the task's, or one started by hand) is stopped, so the task can take the port.
# SYS-platform-beta/windows-console-port-taken-not-refused: collected first, then foreach. A throw in a ForEach-Object after
# `-ErrorAction SilentlyContinue` did not stop the script.
function Get-PortHolder {
  $ids = @(Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique)
  foreach ($id in $ids) {
    $proc = Get-CimInstance Win32_Process -Filter "ProcessId = $id" -ErrorAction SilentlyContinue
    [pscustomobject]@{ Id = $id; Name = $proc.Name; Ours = [bool]($proc.CommandLine -match 'admin[\\/]console\.ts') }
  }
}
function Assert-PortNotTaken {
  foreach ($h in @(Get-PortHolder)) {
    if (-not $h.Ours) {
      $name = if ($h.Name) { " ($($h.Name))" } else { '' }
      Write-Host "Another program$name already uses port $port, so the console can't. Pick a free port, put ADMIN_CONSOLE_PORT=<port> in $EnvFile, and run this again."
      exit 1
    }
  }
}
Assert-PortNotTaken
if (Get-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue) {
  Disable-ScheduledTask -TaskName $task | Out-Null  # or its every-minute start could bring it back meanwhile
  Stop-ScheduledTask -TaskName $task
}
foreach ($h in @(Get-PortHolder)) { if ($h.Ours) { Stop-Process -Id $h.Id -Force -ErrorAction SilentlyContinue } }

$wrapper = Join-Path $repo 'deploy\windows\admin-console.ps1'
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -WorkingDirectory $engine -Argument (
  "-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$wrapper`" -EnvFile `"$EnvFile`" -Log `"$log`"")
$trigger = New-KeepRunningTrigger
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
  -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
$principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName $task -Action $action -Trigger $trigger -Settings $settings -Principal $principal `
  -Description "LazarusMUD admin console on 127.0.0.1:$port (deploy\windows\install-admin-console.ps1)" -Force | Out-Null
Start-ScheduledTask -TaskName $task

$up = $false
for ($i = 0; $i -lt 30 -and -not $up; $i++) {
  try { Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:$port/" -TimeoutSec 2 | Out-Null; $up = $true }
  catch { if ($_.Exception.Response -and [int]$_.Exception.Response.StatusCode -eq 401) { $up = $true } else { Start-Sleep 1 } }
}
if (-not $up) { throw "The console didn't answer on :$port; see $log" }
Assert-PortNotTaken  # the answer came from the console, not from a program that took the port meanwhile

# Files made by an older install before the folder was locked: let only this account (and SYSTEM) read them.
foreach ($f in 'admin-console.token', 'admin-console.session') {
  $p = Join-Path $stateDir $f
  if (Test-Path $p) { & icacls.exe $p /inheritance:r /grant:r "${env:USERNAME}:(R,W)" "SYSTEM:(F)" | Out-Null }
}

# lazarusmud-admin.cmd: open | url | status | start | stop | restart.
$binDir = Join-Path $env:LOCALAPPDATA 'LazarusMUD'
New-Item -ItemType Directory -Force -Path $binDir | Out-Null
$cmd = Join-Path $binDir 'lazarusmud-admin.cmd'
Set-Content -Path $cmd -Encoding Ascii -Value @(
  '@echo off',
  'rem LazarusMUD admin console: lazarusmud-admin [open ^| url ^| status ^| start ^| stop ^| restart] (install-admin-console.ps1)',
  "cd /d `"$engine`"",
  'set NODE_NO_WARNINGS=1',
  "`"$node`" --env-file=`"$EnvFile`" --import tsx src\admin\consoleCtl.ts %*")

$programs = [Environment]::GetFolderPath('Programs')
$shell = New-Object -ComObject WScript.Shell
$lnk = $shell.CreateShortcut((Join-Path $programs 'LazarusMUD Admin.lnk'))
$lnk.TargetPath = $cmd
$lnk.Arguments = 'open'
$lnk.WorkingDirectory = $engine
$lnk.WindowStyle = 7  # minimised: the window closes as soon as the browser opens
$lnk.Description = 'Sign in to the LazarusMUD admin console'
$lnk.Save()

Write-Host "Admin console: always on at http://127.0.0.1:$port (task '$task', log $log)"
Write-Host "Sign in: 'LazarusMUD Admin' in the Start menu, or $cmd. It keeps you signed in for 30 days; bookmark the page."
