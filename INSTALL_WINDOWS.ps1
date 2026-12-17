# Pharmacy Manager Offline Edition - Windows installer
$ErrorActionPreference = 'Stop'
$AppRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$Desktop = [Environment]::GetFolderPath('Desktop')
$osArchitecture = [System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture.ToString().ToLowerInvariant()
if ($osArchitecture -notin @('x64', 'arm64')) { throw "Unsupported Windows architecture: $osArchitecture. Use a 64-bit Windows computer." }
$targetRuntime = Join-Path $AppRoot ("runtime\win32-" + $osArchitecture)
$NodeExe = Join-Path $targetRuntime 'node.exe'
$BundledRuntime = $true

Write-Host ''
Write-Host '=== Pharmacy Manager | Central Local + Tailscale Installer ===' -ForegroundColor Green
Write-Host "Install folder: $AppRoot"
Write-Host 'Database: central local JSON database file on this host; Tailscale is required for remote VPN access. Nearby devices can connect over the trusted local network.' -ForegroundColor Green
Write-Host ''
try {
  Get-ChildItem -Path $AppRoot -Recurse -File -ErrorAction SilentlyContinue | Unblock-File -ErrorAction SilentlyContinue
  Write-Host 'Windows downloaded-file security marks cleared.' -ForegroundColor Green
} catch { Write-Warning 'Some file security marks could not be cleared.' }

# A folder that is synced (OneDrive) or cleaned up (Downloads, Temp) is not a safe home for the database.
if ($AppRoot -match '\\(OneDrive|Dropbox|Google Drive)[^\\]*\\' -or $AppRoot -match '\\Downloads\\' -or $AppRoot -match '\\Temp\\') {
  Write-Warning "This folder may be synced or cleaned up: $AppRoot"
  Write-Warning 'Best place: C:\PharmacyManager. Move the folder there and run INSTALL_PHARMACY.cmd again, or continue at your own risk.'
}
if (-not (Test-Path -LiteralPath $NodeExe)) {
  throw "The Windows $osArchitecture runtime is missing from '$targetRuntime'. Use the complete Pharmacy_Manager_Offline_Installer_<version>_All_Desktop.zip package and extract the entire archive before installing. An in-app update ZIP or source-folder ZIP is not a full installer."
}
$nodeVersion = (& $NodeExe -p 'process.versions.node' | Out-String).Trim()
if ($LASTEXITCODE -ne 0) { throw 'Node.js could not start. Re-extract the full installer package and try again.' }
$nodeMajor = [int]($nodeVersion.Split('.')[0])
if ($nodeMajor -lt 20) { throw "Node.js 20 or newer is required. Current version: $nodeVersion" }
Write-Host "Node.js runtime: $nodeVersion$(if ($BundledRuntime) { ' (included in this folder)' } else { ' (system installation)' })" -ForegroundColor Green

Push-Location $AppRoot
try {
  Write-Host '[1/2] Verifying the all-computer offline package...' -ForegroundColor Cyan
  & $NodeExe (Join-Path $AppRoot 'scripts\verify-installer.mjs')
  if ($LASTEXITCODE -ne 0) { throw 'Offline package verification failed. Re-extract the complete installer archive.' }
  $runtimeDir = Join-Path $AppRoot 'runtime'
  $installedNode = Join-Path $runtimeDir 'node.exe'
  $bundledHash = (Get-FileHash -LiteralPath $NodeExe -Algorithm SHA256).Hash
  $installedHash = if (Test-Path -LiteralPath $installedNode) { (Get-FileHash -LiteralPath $installedNode -Algorithm SHA256).Hash } else { '' }
  if ($installedHash -eq $bundledHash) {
    Write-Host 'The bundled Node.js runtime is already installed.' -ForegroundColor Green
  } else {
    $stagedNode = Join-Path $runtimeDir ("node.installing-" + [Guid]::NewGuid().ToString('N') + '.exe')
    $previousNode = Join-Path $runtimeDir ("node.previous-" + [Guid]::NewGuid().ToString('N') + '.exe')
    try {
      Copy-Item -LiteralPath $NodeExe -Destination $stagedNode
      $stagedVersion = (& $stagedNode -p 'process.versions.node' | Out-String).Trim()
      if ($LASTEXITCODE -ne 0) { throw 'The bundled Node.js runtime could not be staged.' }
      if (Test-Path -LiteralPath $installedNode) {
        try {
          [System.IO.File]::Replace($stagedNode, $installedNode, $previousNode)
        } catch {
          $replaceError = $_
          $replaceException = $replaceError.Exception
          if ($replaceException.InnerException) { $replaceException = $replaceException.InnerException }
          $win32Error = $replaceException.HResult -band 0xFFFF
          if ($win32Error -notin @(32, 33)) { throw $replaceError }
          $existingVersion = (& $installedNode -p 'process.versions.node' | Out-String).Trim()
          if ($LASTEXITCODE -ne 0 -or [int]($existingVersion.Split('.')[0]) -lt 20) { throw $replaceError }
          Write-Warning "The existing Node.js runtime ($existingVersion) is in use by Pharmacy Manager and could not be replaced. Installation will continue; stop Pharmacy Manager and run this installer again to update the runtime."
        }
      } else {
        Move-Item -LiteralPath $stagedNode -Destination $installedNode
      }
      if (Test-Path -LiteralPath $previousNode) {
        try { Remove-Item -LiteralPath $previousNode -Force -ErrorAction Stop }
        catch {
          $cleanupError = $_
          $cleanupException = $cleanupError.Exception
          if ($cleanupException.InnerException) { $cleanupException = $cleanupException.InnerException }
          $cleanupCode = $cleanupException.HResult -band 0xFFFF
          if ($cleanupCode -notin @(5, 32, 33)) { throw $cleanupError }
          Write-Warning 'The previous Node.js runtime is still in use and was kept temporarily. It can be removed after Pharmacy Manager is fully stopped.'
        }
      }
      if (-not (Test-Path -LiteralPath $stagedNode)) { Write-Host "Installed Node.js runtime: $stagedVersion" -ForegroundColor Green }
    } finally {
      if (Test-Path -LiteralPath $stagedNode) { Remove-Item -LiteralPath $stagedNode -Force }
    }
  }
  Set-Content -LiteralPath (Join-Path $runtimeDir 'npm.cmd') -Value @('@echo off', '"%~dp0node.exe" "%~dp0node_modules\npm\bin\npm-cli.js" %*') -Encoding ASCII
  Set-Content -LiteralPath (Join-Path $runtimeDir 'npx.cmd') -Value @('@echo off', '"%~dp0node.exe" "%~dp0node_modules\npm\bin\npx-cli.js" %*') -Encoding ASCII
  $env:Path = $runtimeDir + ';' + $env:Path
  Write-Host '      Runtime and production build are integrity-verified; no downloads are required.' -ForegroundColor Green
} finally { Pop-Location }

Write-Host '[2/2] Allowing private LAN/hotspot and Tailscale devices, and creating the Desktop shortcut...' -ForegroundColor Cyan
try {
  & (Join-Path $AppRoot 'scripts\setup-firewall.ps1')
} catch { Write-Warning ('Could not create the private network firewall rule: ' + $_.Exception.Message + ' Run SETUP_LOCAL_NETWORK.cmd as Administrator.') }
$ws = New-Object -ComObject WScript.Shell
$shortcutName = 'Pharmacy Manager.lnk'
$desktopShortcut = Join-Path $Desktop $shortcutName
$taskbarDir = Join-Path $env:APPDATA 'Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar'
$taskbarShortcut = Join-Path $taskbarDir $shortcutName
$launcher = Join-Path $AppRoot 'OPEN_PHARMACY.vbs'
$wscriptExe = Join-Path $env:SystemRoot 'System32\wscript.exe'
$iconFile = Join-Path $AppRoot 'pharmacy-manager-icon.ico'
function New-PharmacyShortcut([string]$Path) {
  $parent = Split-Path -Parent $Path
  if (-not (Test-Path $parent)) { New-Item -ItemType Directory -Path $parent -Force | Out-Null }
  $sc = $ws.CreateShortcut($Path); $sc.TargetPath = $wscriptExe; $sc.Arguments = '"' + $launcher + '"'
  $sc.WorkingDirectory = $AppRoot; $sc.Description = 'Open Pharmacy Manager Central Local Edition'
  if (Test-Path $iconFile) { $sc.IconLocation = $iconFile + ',0' }
  $sc.WindowStyle = 1; $sc.Save()
}
New-PharmacyShortcut $desktopShortcut
if (Test-Path -LiteralPath $taskbarShortcut) { Remove-Item -LiteralPath $taskbarShortcut -Force }
try {
  Write-Host 'Setting up start-at-boot and no-sleep so other devices keep working when this screen locks...' -ForegroundColor Cyan
  & (Join-Path $AppRoot 'scripts\setup-auto-start.ps1')
} catch { Write-Warning ('Start-at-boot was not set up: ' + $_.Exception.Message + ' Run SETUP_AUTO_START.cmd later.') }
$carrySource = Join-Path (Split-Path -Parent $AppRoot) 'CARRY_ME_ONLY_TO_INSTALL_ANOTHER_COMPUTER.zip'
$carryTarget = Join-Path $AppRoot 'updates\CARRY_ME_ONLY_TO_INSTALL_ANOTHER_COMPUTER.zip'
if (Test-Path -LiteralPath $carrySource -PathType Leaf) {
  $carryStaged = Join-Path (Split-Path -Parent $carryTarget) ("CARRY_ME_ONLY_TO_INSTALL_ANOTHER_COMPUTER.installing-" + [Guid]::NewGuid().ToString('N') + '.zip')
  $carryPrevious = "$carryTarget.previous-" + [Guid]::NewGuid().ToString('N')
  try {
    Copy-Item -LiteralPath $carrySource -Destination $carryStaged
    if (Test-Path -LiteralPath $carryTarget) {
      [System.IO.File]::Replace($carryStaged, $carryTarget, $carryPrevious)
      Remove-Item -LiteralPath $carryPrevious -Force
    } else {
      Move-Item -LiteralPath $carryStaged -Destination $carryTarget
    }
    Write-Host 'The matching offline carry installer was copied into the updates folder.' -ForegroundColor Green
  } catch {
    Write-Warning ('The offline carry installer could not be copied into updates: ' + $_.Exception.Message)
  } finally {
    if (Test-Path -LiteralPath $carryStaged) { Remove-Item -LiteralPath $carryStaged -Force }
  }
} else {
  Write-Warning 'Keep the original CARRY_ME_ONLY_TO_INSTALL_ANOTHER_COMPUTER.zip beside the extracted installer folder and rerun this installer to place its copy in updates.'
}
Write-Host ''
Write-Host 'Installation completed successfully.' -ForegroundColor Green
Write-Host 'Desktop shortcut created: Pharmacy Manager' -ForegroundColor Green
Write-Host 'No taskbar shortcut was created; any existing Pharmacy Manager pinned shortcut was removed.' -ForegroundColor Green
Write-Host 'The normal Pharmacy Manager taskbar button will still appear while the app is running.' -ForegroundColor Green
Write-Host 'Database file: data\pharmacy-manager.json' -ForegroundColor Green
Write-Host 'Tailscale is REQUIRED for VPN/remote access: install and sign in on the host and each authorized remote device.' -ForegroundColor Yellow
Write-Host 'Nearby devices can connect over the same trusted Wi-Fi/LAN using the host computer local IP and port 4174.' -ForegroundColor Yellow
Write-Host 'If Windows Firewall setup was skipped or failed, run SETUP_LOCAL_NETWORK.cmd and approve the Administrator prompt. It permits TCP 4174 only from the directly connected subnet and Tailscale.' -ForegroundColor Yellow
Write-Host 'Use Windows Private network profile for LAN access; the app is not exposed through public internet port forwarding.' -ForegroundColor Yellow
Write-Host 'Automatic email reporting has been removed from this edition.' -ForegroundColor Green
