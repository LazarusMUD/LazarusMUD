# SYS-platform-beta/watchdog-backup-cross-platform: what the "LazarusMUD Watchdog" scheduled task runs (hidden).
# Runs src/admin/watchdogLoop.ts, which makes one watchdog pass a minute, and appends its output to watchdog.log next to
# WATCHDOG_STATE. Don't schedule it by hand: deploy\windows\install-watchdog.ps1 does (deploy/guide/index.html#watchdog).
param([Parameter(Mandatory = $true)][string]$EnvFile, [Parameter(Mandatory = $true)][string]$Log)
$ErrorActionPreference = 'Stop'
$env:NODE_NO_WARNINGS = '1'
. (Join-Path $PSScriptRoot 'keep-running.ps1')
Invoke-KeepRunning -Script 'src\admin\watchdogLoop.ts' -EnvFile $EnvFile -Log $Log
