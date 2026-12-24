# SYS-platform-beta/installer-tool-install: the first step on a Windows computer that may have no Node.js yet, which the
# installer itself needs. It offers Node.js (the version in .nvmrc), then the installer checks and offers the rest.
# Usage (PowerShell, from the game folder):  powershell -ExecutionPolicy Bypass -File deploy\windows\get-tools.ps1
# It shows each command and asks before it runs. With -Yes, or without a terminal, it installs nothing.
# Not run on Windows yet: SYS-platform-beta/installer-tool-install-windows-run.
param([switch]$Yes)
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$version = (Get-Content -Raw (Join-Path $repo '.nvmrc')).Trim().TrimStart('v')
if ($version -notmatch '^\d+\.\d+\.\d+$') { throw "Could not read the Node.js version from $repo\.nvmrc." }
$major = $version.Split('.')[0]

function Test-Node {
  # A Node.js from 16 on can run the installer, which says if it is too old for the game and offers the right one.
  if (-not (Get-Command node -ErrorAction SilentlyContinue)) { return $false }
  return [int]((& node --version).TrimStart('v').Split('.')[0]) -ge 16
}
function Invoke-Installer {
  $more = @('--tools'); if ($Yes) { $more += '--yes' }
  & node (Join-Path $repo 'deploy\install.mjs') @more
  exit $LASTEXITCODE
}
function Stop-Plain {
  Write-Host "`n  Problem: Node.js is missing or too old. Install Node.js $major ($version or newer) from nodejs.org."
  Write-Host "`nFix the above, then run this again. Details: deploy/guide/index.html#install-prereqs"
  exit 1
}
if (Test-Node) { Invoke-Installer }

$node = Get-Command node -ErrorAction SilentlyContinue
if ($node) { Write-Host "Node.js $(& node --version) at $($node.Source) is too old." }
else { Write-Host 'Node.js is not installed. The installer needs it.' }

# A version manager that is already here comes first: a second Node.js beside it would confuse both.
$steps = @()
if ($env:NVM_HOME -and (Get-Command nvm -ErrorAction SilentlyContinue)) { $steps = @(@('nvm', 'install', $version), @('nvm', 'use', $version)) }
elseif (Get-Command fnm -ErrorAction SilentlyContinue) { $steps = @(@('fnm', 'install', $version), @('fnm', 'default', $version)) }
elseif (Get-Command volta -ErrorAction SilentlyContinue) { $steps = @(, @('volta', 'install', "node@$version")) }
elseif (Get-Command winget -ErrorAction SilentlyContinue) {
  $steps = @(, @('winget', 'install', '--exact', '--id', 'OpenJS.NodeJS.LTS', '--version', $version, '--source', 'winget'))
}
if (-not $steps.Count) { Stop-Plain }
Write-Host 'This installs it:'
foreach ($s in $steps) { Write-Host "    $($s -join ' ')" }
if ($Yes -or [Console]::IsInputRedirected) {
  Write-Host 'Nothing was installed. To be asked, run this in a terminal without -Yes.'
  Stop-Plain
}
if ((Read-Host '  Install Node.js now? (y/N)') -notmatch '^\s*y(es)?\s*$') { Stop-Plain }
foreach ($s in $steps) {
  $rest = $s[1..($s.Count - 1)]
  & $s[0] @rest
  if ($LASTEXITCODE -ne 0) { Write-Host '  Node.js was not installed.'; Stop-Plain }
}
# An installer changes the saved PATH, not this window's.
$env:Path += ';' + [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
if (Test-Node) { Invoke-Installer }
Write-Host "`nNode.js is installed, but this window does not find it yet. Open a new PowerShell window, go to $repo and run:"
Write-Host '    powershell -ExecutionPolicy Bypass -File deploy\windows\get-tools.ps1'
exit 1
