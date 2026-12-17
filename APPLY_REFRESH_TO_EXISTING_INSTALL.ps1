$ErrorActionPreference = 'Stop'
$SourceRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$Desktop = [Environment]::GetFolderPath('Desktop')
$ShortcutPath = Join-Path $Desktop 'Pharmacy Manager.lnk'
$TaskbarShortcutPath = Join-Path $env:APPDATA 'Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar\Pharmacy Manager.lnk'

Write-Host ''
Write-Host 'PHARMACY MANAGER - SAFE REFRESH' -ForegroundColor Green
Write-Host 'This updates the existing installation and preserves its database.' -ForegroundColor Green
Write-Host 'Do not close this window until the refresh finishes.' -ForegroundColor Yellow

if (-not (Test-Path $ShortcutPath)) { throw "Desktop shortcut not found: $ShortcutPath. Restore the existing Pharmacy Manager shortcut or ask for help; no files were changed." }
$ws = New-Object -ComObject WScript.Shell
$sc = $ws.CreateShortcut($ShortcutPath)
$argsText = [string]$sc.Arguments
$m = [regex]::Match($argsText, '(?i)(?:"([^"]*OPEN_PHARMACY\.vbs)"|([^\s]*OPEN_PHARMACY\.vbs))')
if (-not $m.Success) { throw "Could not identify the current installation from the desktop shortcut. Shortcut arguments: $argsText. No files were changed." }
$launcher = if ($m.Groups[1].Success) { $m.Groups[1].Value } else { $m.Groups[2].Value }
$TargetRoot = Split-Path -Parent $launcher
if (-not (Test-Path (Join-Path $TargetRoot 'scripts\central-server.mjs')) -or -not (Test-Path (Join-Path $TargetRoot 'package.json'))) { throw "The shortcut points to an unexpected folder: $TargetRoot. No files were changed." }
if ([IO.Path]::GetFullPath($TargetRoot).TrimEnd('\') -eq [IO.Path]::GetFullPath($SourceRoot).TrimEnd('\')) {
  Write-Host 'The shortcut already points to this extracted package. The installer will refresh this folder in place.' -ForegroundColor Cyan
}
Write-Host "Existing installation: $TargetRoot"
Write-Host "Refresh package:       $SourceRoot"
if ([IO.Path]::GetFullPath($TargetRoot).TrimEnd('\') -eq [IO.Path]::GetFullPath($SourceRoot).TrimEnd('\')) {
  throw 'Extract this ZIP to a separate folder first, then run APPLY_REFRESH_TO_EXISTING_INSTALL.cmd from that extracted folder. No files were changed.'
}

$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$BackupRoot = Join-Path (Split-Path -Parent $TargetRoot) ("PharmacyManager-Refresh-Backup-" + $stamp)
New-Item -ItemType Directory -Path $BackupRoot -Force | Out-Null
Write-Host '[1/6] Backing up existing database and configuration...' -ForegroundColor Cyan
foreach ($item in @('data','.env')) {
  $p = Join-Path $TargetRoot $item
  if (Test-Path $p) { Copy-Item $p (Join-Path $BackupRoot $item) -Recurse -Force }
}
Write-Host "Database/configuration backup: $BackupRoot" -ForegroundColor Green

Write-Host '[2/6] Backing up current application source...' -ForegroundColor Cyan
$codeBackup = Join-Path $BackupRoot 'application-files'
New-Item -ItemType Directory -Path $codeBackup -Force | Out-Null
& robocopy $TargetRoot $codeBackup /E /R:1 /W:1 /XD 'data' 'node_modules' 'dist' '.git' /XF '.env' '*.log' | Out-Null
if ($LASTEXITCODE -ge 8) { throw 'Could not complete source backup. No application files were updated.' }

Write-Host '[3/6] Updating application files while preserving data, .env, and dependencies...' -ForegroundColor Cyan
& robocopy $SourceRoot $TargetRoot /E /R:1 /W:1 /XD 'data' 'node_modules' 'dist' '.git' 'updates' 'update-backups' /XF '.env' '*.log' 'APPLY_REFRESH_TO_EXISTING_INSTALL.ps1' 'APPLY_REFRESH_TO_EXISTING_INSTALL.cmd' | Out-Null
if ($LASTEXITCODE -ge 8) { throw 'File update failed. Your database backup is preserved. Review the error and backup folder.' }

Push-Location $TargetRoot
try {
  $targetRuntime = Join-Path $TargetRoot 'runtime'
  if (Test-Path -LiteralPath (Join-Path $targetRuntime 'node.exe')) { $env:Path = $targetRuntime + ';' + $env:Path }
  $npmExe = Join-Path $targetRuntime 'npm.cmd'
  if (-not (Test-Path -LiteralPath $npmExe)) {
    $npmCommand = Get-Command npm.cmd -ErrorAction SilentlyContinue
    if ($npmCommand) { $npmExe = $npmCommand.Source }
  }
  if (-not (Test-Path -LiteralPath $npmExe)) { throw 'npm is unavailable. Reinstall Node.js or restore the bundled runtime before refreshing.' }
  $dependenciesChanged = $false
  foreach ($manifest in @('package.json', 'package-lock.json')) {
    $oldManifest = Join-Path $codeBackup $manifest
    $newManifest = Join-Path $TargetRoot $manifest
    if (-not (Test-Path -LiteralPath $oldManifest) -or -not (Test-Path -LiteralPath $newManifest) -or (Get-FileHash -LiteralPath $oldManifest -Algorithm SHA256).Hash -ne (Get-FileHash -LiteralPath $newManifest -Algorithm SHA256).Hash) {
      $dependenciesChanged = $true
      break
    }
  }
  $packageManifest = Get-Content -LiteralPath (Join-Path $TargetRoot 'package.json') -Raw | ConvertFrom-Json
  $requiredPackages = @('node_modules\typescript\bin\tsc', 'node_modules\vite\bin\vite.js')
  foreach ($packageName in @($packageManifest.dependencies.PSObject.Properties.Name) + @($packageManifest.devDependencies.PSObject.Properties.Name)) {
    $requiredPackages += Join-Path 'node_modules' $packageName
  }
  $dependenciesReady = $true
  foreach ($packagePath in $requiredPackages) {
    if (-not (Test-Path -LiteralPath (Join-Path $TargetRoot $packagePath))) { $dependenciesReady = $false; break }
  }
  if ($dependenciesChanged -or -not $dependenciesReady) {
    Write-Host '[4/6] Installing changed or missing dependencies, then running checks...' -ForegroundColor Cyan
    & $npmExe ci --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { throw 'npm ci failed. Your database is preserved in the backup folder.' }
  } else {
    Write-Host '[4/6] Dependencies are unchanged; reusing installed packages and running checks...' -ForegroundColor Cyan
  }
  & $npmExe run audit
  if ($LASTEXITCODE -ne 0) { throw 'Static audit failed. Your database is preserved in the backup folder.' }
  & $npmExe run typecheck
  if ($LASTEXITCODE -ne 0) { throw 'TypeScript check failed. Your database is preserved in the backup folder.' }
  & $npmExe run selftest
  if ($LASTEXITCODE -ne 0) { throw 'Business-logic self-test failed. Your database is preserved in the backup folder.' }
  & $npmExe run build
  if ($LASTEXITCODE -ne 0 -or -not (Test-Path (Join-Path $TargetRoot 'dist\index.html'))) { throw 'Production build failed. Your database is preserved in the backup folder.' }
} finally { Pop-Location }

Write-Host '[5/6] Restarting only the Pharmacy Manager server for this installation...' -ForegroundColor Cyan
$targetFull = [IO.Path]::GetFullPath($TargetRoot).TrimEnd('\')
try {
  $connections = Get-NetTCPConnection -LocalPort 4174 -State Listen -ErrorAction SilentlyContinue
  foreach ($conn in $connections) {
    $proc = Get-CimInstance Win32_Process -Filter "ProcessId = $($conn.OwningProcess)" -ErrorAction SilentlyContinue
    if ($proc -and $proc.Name -match '^node(\.exe)?$' -and $proc.CommandLine -and ($proc.CommandLine.Contains((Join-Path $targetFull 'backend\central-server.mjs')) -or $proc.CommandLine.Contains((Join-Path $targetFull 'scripts\central-server.mjs')))) {
      Stop-Process -Id $proc.ProcessId -Force -ErrorAction SilentlyContinue
    }
  }
} catch { Write-Warning 'Could not automatically restart the existing server. Close Pharmacy Manager and run the desktop shortcut after this completes.' }

try {
  Write-Host 'Setting up start-at-boot and no-sleep so other devices keep working when this screen locks...' -ForegroundColor Cyan
  & (Join-Path $TargetRoot 'scripts\setup-auto-start.ps1')
} catch { Write-Warning ('Start-at-boot was not set up: ' + $_.Exception.Message + ' Run SETUP_AUTO_START.cmd later.') }
try {
  Write-Host 'Updating the private Wi-Fi/hotspot firewall rule...' -ForegroundColor Cyan
  & (Join-Path $TargetRoot 'scripts\setup-firewall.ps1')
} catch { Write-Warning ('Nearby-device firewall setup was not completed: ' + $_.Exception.Message + ' Run SETUP_LOCAL_NETWORK.cmd as Administrator later.') }
Write-Host '[6/6] Repointing the desktop shortcut to the refreshed existing installation...' -ForegroundColor Cyan
$wscript = Join-Path $env:SystemRoot 'System32\wscript.exe'
$iconFile = Join-Path $TargetRoot 'pharmacy-manager-icon.ico'
$sc = $ws.CreateShortcut($ShortcutPath)
$sc.TargetPath = $wscript
$sc.Arguments = '"' + (Join-Path $TargetRoot 'OPEN_PHARMACY.vbs') + '"'
$sc.WorkingDirectory = $TargetRoot
$sc.Description = 'Open Pharmacy Manager'
if (Test-Path $iconFile) { $sc.IconLocation = $iconFile + ',0' }
$sc.Save()
if (Test-Path -LiteralPath $TaskbarShortcutPath) { Remove-Item -LiteralPath $TaskbarShortcutPath -Force }
Start-Sleep -Seconds 2
Write-Host ''
Write-Host 'REFRESH COMPLETED.' -ForegroundColor Green
Write-Host 'Your existing data folder was preserved; a separate backup was created.' -ForegroundColor Green
Write-Host 'Only the Desktop shortcut remains; the running app still appears normally on the taskbar.' -ForegroundColor Green
Write-Host "Backup folder: $BackupRoot" -ForegroundColor Green
Write-Host 'Starting the refreshed Pharmacy Manager now...' -ForegroundColor Cyan
try {
  Start-Process -FilePath (Join-Path $env:SystemRoot 'explorer.exe') -ArgumentList ('"' + $ShortcutPath + '"') -ErrorAction Stop
  Write-Host 'The refreshed app is opening once. This does not configure its window to open at sign-in.' -ForegroundColor Green
} catch {
  Write-Warning 'The update is complete, but the app could not be opened automatically. Use the Pharmacy Manager desktop shortcut.'
}
