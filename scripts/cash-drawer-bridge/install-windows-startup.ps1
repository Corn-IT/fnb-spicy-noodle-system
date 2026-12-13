param(
  [int]$Port = 40214,
  [string[]]$AllowedOrigins = @('https://pos.anvattran.com', 'http://localhost:*', 'http://127.0.0.1:*')
)

$ErrorActionPreference = 'Stop'

$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
if (-not $nodeCmd) {
  throw 'Node.js chua duoc cai dat hoac khong co trong PATH. Vui long cai Node.js >= 20.'
}
$nodePath = $nodeCmd.Source

$bridgeDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$serverJs = Join-Path $bridgeDir 'server.mjs'
if (-not (Test-Path $serverJs)) {
  throw "Khong tim thay $serverJs"
}

$configDir = Join-Path $env:LOCALAPPDATA 'FnB-CashDrawer-Bridge'
$configPath = Join-Path $configDir 'bridge-config.json'
New-Item -ItemType Directory -Force -Path $configDir | Out-Null

$existingToken = $null
if (Test-Path $configPath) {
  try {
    $existingJson = Get-Content -Raw -Encoding UTF8 -Path $configPath | ConvertFrom-Json
    if ($existingJson.token -and $existingJson.token.Length -ge 16) {
      $existingToken = [string]$existingJson.token
    }
  } catch {
    # Ignore corrupted config and regenerate below
  }
}

if (-not $existingToken) {
  $bytes = New-Object byte[] 32
  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  $existingToken = -join ($bytes | ForEach-Object { $_.ToString('x2') })
}

$configObj = [ordered]@{
  host = '127.0.0.1'
  port = $Port
  token = $existingToken
  allowedOrigins = $AllowedOrigins
}
$jsonText = $configObj | ConvertTo-Json -Depth 4
[System.IO.File]::WriteAllText($configPath, $jsonText, (New-Object System.Text.UTF8Encoding($false)))

# Stop any previously running bridge process targeting server.mjs
Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" | Where-Object {
  $_.CommandLine -and $_.CommandLine -like "*cash-drawer-bridge*server.mjs*"
} | ForEach-Object {
  Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
}

$startupDir = [Environment]::GetFolderPath('Startup')
$cmdPath = Join-Path $configDir 'start-bridge.cmd'
$vbsPath = Join-Path $startupDir 'FnB-CashDrawer-Bridge.vbs'

$cmdContent = "@echo off`r`n`"$nodePath`" `"$serverJs`"`r`n"
Set-Content -Path $cmdPath -Value $cmdContent -Encoding ASCII

$vbsContent = "Set WshShell = CreateObject(`"WScript.Shell`")`r`nWshShell.Run `"`"`"$cmdPath`"`"`", 0, False`r`n"
Set-Content -Path $vbsPath -Value $vbsContent -Encoding ASCII

# Launch bridge hidden now
Start-Process -FilePath 'wscript.exe' -ArgumentList "`"$vbsPath`"" -WindowStyle Hidden

$baseUrl = "http://127.0.0.1:$Port"
$healthy = $false
for ($i = 0; $i -lt 15; $i++) {
  Start-Sleep -Milliseconds 300
  try {
    $health = Invoke-RestMethod -Uri "$baseUrl/health" -Headers @{ 'X-Bridge-Token' = $existingToken } -Method Get -TimeoutSec 2
    if ($health.ok) {
      $healthy = $true
      break
    }
  } catch {
    # Retry while process warms up
  }
}

if (-not $healthy) {
  throw "Local Bridge khong phan hoi tai $baseUrl/health sau khi khoi dong."
}

$printersResp = Invoke-RestMethod -Uri "$baseUrl/printers" -Headers @{ 'X-Bridge-Token' = $existingToken } -Method Get -TimeoutSec 5

Write-Host ''
Write-Host '=== FnB Local Bridge da cai dat & dang chay ngam ===' -ForegroundColor Green
Write-Host "URL:            $baseUrl"
Write-Host "Token:          $existingToken"
Write-Host "Config file:    $configPath"
Write-Host "Startup file:   $vbsPath"
Write-Host ("May in OS:      " + (($printersResp.printers) -join ', '))
Write-Host ''
Write-Host 'Luu y quan trong tren Windows Driver (vd: Sapo SPR02 / XP-80C):' -ForegroundColor Yellow
Write-Host '  Mo Printer Properties -> Device Settings -> Cash Select -> chon "No Cash Drawer"'
Write-Host '  de tranh bung ket nham khi in phieu bep/tam tinh hoac bung 2 lan.'
