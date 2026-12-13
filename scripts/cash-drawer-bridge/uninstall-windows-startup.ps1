param(
  [switch]$RemoveConfig
)

$ErrorActionPreference = 'Stop'

Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" | Where-Object {
  $_.CommandLine -and $_.CommandLine -like "*cash-drawer-bridge*server.mjs*"
} | ForEach-Object {
  Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
}

$startupDir = [Environment]::GetFolderPath('Startup')
$vbsPath = Join-Path $startupDir 'FnB-CashDrawer-Bridge.vbs'
if (Test-Path $vbsPath) {
  Remove-Item -Path $vbsPath -Force
}

$configDir = Join-Path $env:LOCALAPPDATA 'FnB-CashDrawer-Bridge'
$cmdPath = Join-Path $configDir 'start-bridge.cmd'
if (Test-Path $cmdPath) {
  Remove-Item -Path $cmdPath -Force
}

if ($RemoveConfig -and (Test-Path $configDir)) {
  Remove-Item -Path $configDir -Recurse -Force
}

Write-Host 'Da go bo FnB Local Bridge khoi Windows Startup.' -ForegroundColor Green
