$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$serverScript = Join-Path $root 'scripts\start-server.mjs'
$healthUrl = 'http://127.0.0.1:4174/api/health'

if (-not (Test-Path -LiteralPath $serverScript)) {
  throw 'This helper must be placed in the Pharmacy Manager installation folder.'
}

$ready = $false
try {
  Invoke-RestMethod -Uri $healthUrl -TimeoutSec 2 | Out-Null
  $ready = $true
} catch {
  $node = Get-Command node.exe -ErrorAction SilentlyContinue
  if (-not $node) {
    throw 'Node.js was not found. Install Pharmacy Manager or repair its Node.js installation.'
  }
  Start-Process -FilePath $node.Source -ArgumentList ('"' + $serverScript + '"') -WorkingDirectory $root -WindowStyle Hidden
}

for ($attempt = 0; -not $ready -and $attempt -lt 20; $attempt++) {
  Start-Sleep -Milliseconds 500
  try {
    Invoke-RestMethod -Uri $healthUrl -TimeoutSec 2 | Out-Null
    $ready = $true
  } catch {
  }
}

if (-not $ready) {
  throw 'The server did not start. Check pharmacy-manager-server.log and confirm port 4174 is available.'
}

$physicalIndexes = @(Get-NetAdapter -Physical -ErrorAction SilentlyContinue |
  Where-Object { $_.Status -eq 'Up' } |
  Select-Object -ExpandProperty ifIndex)
$addresses = @(Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
  Where-Object {
    ($physicalIndexes -contains $_.InterfaceIndex) -and
    ($_.IPAddress -match '^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)') -and
    $_.IPAddress -notlike '169.254.*'
  } |
  Sort-Object InterfaceAlias, IPAddress)

if ($addresses.Count -eq 0) {
  throw 'The server is running, but no active Wi-Fi or Ethernet LAN address was found.'
}

Write-Host ''
Write-Host 'Pharmacy Manager is running. On another device connected to the same Wi-Fi/network, open:' -ForegroundColor Green
foreach ($address in $addresses) {
  Write-Host ('  http://' + $address.IPAddress + ':4174/') -ForegroundColor Cyan
}
Write-Host ''
Write-Host 'Do not use a guest Wi-Fi network if it blocks communication between devices.'
