# SYS-platform-beta/watchdog-backup-cross-platform: deploy/backup-offhost.sh for a Windows host (deploy/guide/index.html#offsite-backups). Copies
# the player-file backups (and the world snapshots, content-r*-*.db.age with their editor-r*-*.db.age twins: the newest 7 worlds) off this computer, so one disk failure does not lose the game and its backups together.
#   backup-offhost.ps1 <destination>             copy now
#   backup-offhost.ps1 -Install <destination>    copy now, then every day at 05:00 (a scheduled task, "LazarusMUD Off-host Backup")
#   backup-offhost.ps1 -Uninstall                stop the daily copy
#   -Plain                                       copy the unencrypted backups instead (not recommended)
#   -Data <folder>                               the data folder (default: $env:LAZARUSMUD_DATA, else %USERPROFILE%\lazarusmud-data)
# What leaves the computer is encrypted by default: the engine keeps an age-encrypted twin of every backup in
# <backups>\offhost\ (key: <data>\db\keys\backup-age-key.txt; keep a copy in a password manager), and this copies that
# folder. <destination> is a folder on another disk, a network share (\\server\share\lazarusmud) or a cloud-synced folder
# (OneDrive, Dropbox). It mirrors the backup folder: the same copies kept there. After each copy it writes
# .offhost-last in the backup folder; the console's Server › Backups card reads it.
# Run it as (PowerShell, as yourself):  powershell -ExecutionPolicy Bypass -File deploy\windows\backup-offhost.ps1 ...
param([Parameter(Position = 0)][string]$Destination, [switch]$Install, [switch]$Uninstall, [switch]$Plain, [string]$Data)
$ErrorActionPreference = 'Stop'
$task = 'LazarusMUD Off-host Backup'

if ($Uninstall) {
  Unregister-ScheduledTask -TaskName $task -Confirm:$false -ErrorAction SilentlyContinue
  Write-Host 'daily off-host copy removed'
  exit 0
}
if (-not $Destination) { throw 'usage: backup-offhost.ps1 [-Install] [-Plain] [-Data <folder>] <destination> | -Uninstall' }
if (-not $Data) { $Data = if ($env:LAZARUSMUD_DATA) { $env:LAZARUSMUD_DATA } else { Join-Path $env:USERPROFILE 'lazarusmud-data' } }
$Data = [IO.Path]::GetFullPath($Data)
$src = Join-Path $Data 'db\backups'
if (-not (Test-Path $src -PathType Container)) { throw "no backup folder at $src (pass -Data or set LAZARUSMUD_DATA)" }

# The same names rsync takes in the .sh: only finished backups (never the marker, a -wal/-shm, or a .part).
if ($Plain) {
  $from = $src; $pattern = '^players-.*Z\.db$'; $mode = 'plain'
} else {
  $from = Join-Path $src 'offhost'; $pattern = '^players-.*Z\.db\.age$'; $mode = 'encrypted'
  if (-not (Test-Path $from -PathType Container)) { throw "no encrypted copies at $from yet: the engine makes them with its next backup once the backup key is made (console: Server > Backups)" }
}
New-Item -ItemType Directory -Force -Path $Destination | Out-Null
$Destination = (Resolve-Path $Destination).Path
$files = @(Get-ChildItem -LiteralPath $from -File | Where-Object { $_.Name -match $pattern })
foreach ($f in $files) {
  $to = Join-Path $Destination $f.Name
  $old = Get-Item -LiteralPath $to -ErrorAction SilentlyContinue
  if (-not $old -or $old.Length -ne $f.Length -or $old.LastWriteTimeUtc -ne $f.LastWriteTimeUtc) {
    Copy-Item -LiteralPath $f.FullName -Destination $to -Force  # keeps the modified time, as rsync -a does
  }
}
# Mirror: backups the engine has rotated out go here too (rsync --delete); other files in the folder stay.
$keep = @{}; foreach ($f in $files) { $keep[$f.Name] = $true }
Get-ChildItem -LiteralPath $Destination -File | Where-Object { $_.Name -match $pattern -and -not $keep[$_.Name] } |
  Remove-Item -Force
# Plain copies an earlier run left there go once the copies are encrypted.
if (-not $Plain) {
  Get-ChildItem -LiteralPath $Destination -File | Where-Object { $_.Name -match '^players-.*Z\.db$' } | Remove-Item -Force
}
# The world snapshots (SYS-platform-beta/editor-content-offhost-windows; the .sh's content_names/prune_content): the engine keeps
# content-r<rev>-<hash12>.db[.age] beside the backups when the world changed. Bring the newest $contentKeep the destination
# lacks or holds only part of (a name holds its content hash, so one is copied once) and keep the newest $contentKeep there
# (by time, with a .json sidecar if any). A host with no snapshots copies players only. Nothing here fails the players copy. editor-addon-move M2:
# each snapshot has an editor twin editor-r<rev>-<hash12>.db[.age] written with it, so the 14 files are 7 worlds' pairs.
$contentKeep = 14
$contentPattern = if ($Plain) { '^(content|editor)-r[0-9]+-[0-9a-f]{12}\.db$' } else { '^(content|editor)-r[0-9]+-[0-9a-f]{12}\.db\.age$' }
$prunePattern = '^(content|editor)-r[0-9]+-[0-9a-f]{12}\.db(\.age)?$'
try {
  $worlds = @(Get-ChildItem -LiteralPath $from -File | Where-Object { $_.Name -match $contentPattern } |
    Sort-Object LastWriteTimeUtc -Descending | Select-Object -First $contentKeep)
  foreach ($w in $worlds) {
    $to = Join-Path $Destination $w.Name
    $old = Get-Item -LiteralPath $to -ErrorAction SilentlyContinue
    if (-not $old -or $old.Length -ne $w.Length) {
      # Under another name until it is whole, as rsync does: a copy cut short must not pass for the finished one.
      try { Copy-Item -LiteralPath $w.FullName -Destination "$to.part" -Force; Move-Item -LiteralPath "$to.part" -Destination $to -Force }
      catch { Write-Warning "could not copy the world snapshot $($w.Name)" }
    }
  }
  Get-ChildItem -LiteralPath $Destination -File | Where-Object { $_.Name -match $prunePattern } |
    Sort-Object LastWriteTimeUtc -Descending | Select-Object -Skip $contentKeep | ForEach-Object {
      Remove-Item -LiteralPath $_.FullName, "$($_.FullName).json" -Force -ErrorAction SilentlyContinue
    }
} catch { Write-Warning "could not copy the world snapshots" }
# The console's Server › Backups card reads the time; the privacy notice reads the mode. LF endings, no BOM, as the .sh writes.
$stamp = [DateTime]::UtcNow.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'")
[IO.File]::WriteAllText((Join-Path $src '.offhost-last'), "$stamp`n$mode`n", (New-Object Text.UTF8Encoding $false))
Write-Host "copied $($files.Count) $mode backups to $Destination ($($worlds.Count) world snapshot(s) checked)"

if ($Install) {
  $plainArg = if ($Plain) { ' -Plain' } else { '' }
  $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument (
    "-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$PSCommandPath`"$plainArg -Data `"$Data`" `"$Destination`"")
  $trigger = New-ScheduledTaskTrigger -Daily -At '05:00'
  # StartWhenAvailable: a copy missed while the computer was off runs at the next chance (systemd's Persistent).
  $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
    -ExecutionTimeLimit (New-TimeSpan -Hours 2) -MultipleInstances IgnoreNew
  $principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited
  Register-ScheduledTask -TaskName $task -Action $action -Trigger $trigger -Settings $settings -Principal $principal `
    -Description 'LazarusMUD: copy the backups off this computer (deploy\windows\backup-offhost.ps1)' -Force | Out-Null
  Write-Host "daily copy at 05:00 to $Destination installed (task '$task')"
}
