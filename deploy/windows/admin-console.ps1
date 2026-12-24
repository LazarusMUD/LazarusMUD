# SYS-platform-beta/admin-console-cross-platform: what the "LazarusMUD Admin Console" scheduled task runs (hidden).
# Runs the console on 127.0.0.1:3600 against the live compose stack and appends its output to admin-console.log next
# to WATCHDOG_STATE. Don't schedule it by hand: deploy\windows\install-admin-console.ps1 does (deploy/guide/index.html#console-install).
param([Parameter(Mandatory = $true)][string]$EnvFile, [Parameter(Mandatory = $true)][string]$Log)
$ErrorActionPreference = 'Stop'
$env:ADMIN_TARGET = 'container'
$env:NODE_NO_WARNINGS = '1'
# Server › Settings writes this file (SYS-platform-beta/console-settings).
$env:LAZARUSMUD_WATCHDOG_ENV_FILE = $EnvFile
. (Join-Path $PSScriptRoot 'keep-running.ps1')
Invoke-KeepRunning -Script 'src\admin\console.ts' -EnvFile $EnvFile -Log $Log
