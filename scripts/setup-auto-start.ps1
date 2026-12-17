# Pharmacy Manager: keep the main computer serving other devices.
#  1. Start the Pharmacy Manager server when Windows starts - before anyone signs in -
#     and restart it automatically if it ever stops.
#  2. Keep Pharmacy Manager serving when the screen locks (the screen may
#     still turn off and lock; that does not affect other devices).
#  3. Closing the laptop lid while plugged in does nothing (instead of sleeping).
#  4. Stay on Wi-Fi when the screen turns off (newer laptops). The Sleep and power buttons
#     are NOT changed: pressing Sleep still puts the computer to sleep.
# Run SETUP_AUTO_START.cmd (it asks for administrator permission). Safe to run again.
param([switch]$Quiet)
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$TaskName = 'Pharmacy Manager Server'
Write-Host "Pharmacy Manager folder: $Root" -ForegroundColor Cyan

$bundledNode = Join-Path $Root 'runtime\node.exe'
$node = if (Test-Path -LiteralPath $bundledNode) { $bundledNode } else { (Get-Command node.exe -ErrorAction SilentlyContinue).Source }
if (-not $node) { $node = Join-Path $env:ProgramFiles 'nodejs\node.exe' }
if (-not (Test-Path $node)) { throw 'Node.js was not found. Install Pharmacy Manager first (ONE_TIME_INSTALL.cmd).' }
$server = Join-Path $Root 'backend\central-server.mjs'
if (-not (Test-Path $server)) { throw "Server file not found: $server" }

Write-Host '[1/4] Creating the start-at-boot task...' -ForegroundColor Cyan
$runner = Join-Path $PSScriptRoot 'start-central-server.cmd'
if (Test-Path -LiteralPath $runner) {
  $action = New-ScheduledTaskAction -Execute (Join-Path $env:SystemRoot 'System32\cmd.exe') -Argument ('/d /c ""' + $runner + '""') -WorkingDirectory $Root
} else {
  $log = Join-Path $Root 'pharmacy-manager-server.log'
  $action = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument "/c `"`"$node`" `"$server`" >> `"$log`" 2>&1`"" -WorkingDirectory $Root
}
$trigger = New-ScheduledTaskTrigger -AtStartup
$principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null
Write-Host "  Task '$TaskName' created." -ForegroundColor Green

Write-Host '[2/4] Setting Windows power options for continuous service...' -ForegroundColor Cyan
powercfg /change standby-timeout-ac 0 | Out-Null
powercfg /change hibernate-timeout-ac 0 | Out-Null
try {
  powercfg /setacvalueindex SCHEME_CURRENT SUB_BUTTONS LIDACTION 0 | Out-Null
  powercfg /setactive SCHEME_CURRENT | Out-Null
} catch { Write-Warning 'Could not change the lid-close setting (desktop computers have no lid).' }
Write-Host '  Done. The screen may still turn off and lock - other devices keep working.' -ForegroundColor Green

Write-Host '[3/4] Keeping the network on while the screen is off...' -ForegroundColor Cyan
try {
  # Newer laptops ("Modern Standby"): stay connected to Wi-Fi when the screen turns off,
  # on AC and battery where Windows and the hardware expose this setting.
  powercfg /setacvalueindex SCHEME_CURRENT SUB_NONE CONNECTIVITYINSTANDBY 1 2>$null | Out-Null
  powercfg /setdcvalueindex SCHEME_CURRENT SUB_NONE CONNECTIVITYINSTANDBY 1 2>$null | Out-Null
  powercfg /setactive SCHEME_CURRENT | Out-Null
} catch {}
# The Sleep and power buttons are left as they are: pressing Sleep still puts the computer to
# sleep. While it sleeps, tills keep selling offline and send their sales when it wakes.
$buttons = $false
Write-Host '  Done. The Sleep button still works.' -ForegroundColor Green

# Remember what was set up, so Settings -> Network & VPN can show it.
try {
  $dataDir = Join-Path $Root 'data'
  if (-not (Test-Path $dataDir)) { New-Item -ItemType Directory -Path $dataDir -Force | Out-Null }
  @{ version = 3; at = (Get-Date).ToString('o'); buttons = $buttons } | ConvertTo-Json | Set-Content -Path (Join-Path $dataDir 'auto-start-setup.json') -Encoding UTF8
} catch {}

# Undo the R9 change that switched the Sleep button off.
try { & (Join-Path $PSScriptRoot 'restore-sleep.ps1') -Quiet } catch {}

Write-Host '[4/4] Starting the server now...' -ForegroundColor Cyan
$running = $false
try { $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 'http://127.0.0.1:4174/api/health'; $running = $r.StatusCode -eq 200 } catch {}
if ($running) {
  Write-Host '  The server is already running. From the next restart Windows starts it automatically.' -ForegroundColor Green
} else {
  Start-ScheduledTask -TaskName $TaskName
  Write-Host '  Started.' -ForegroundColor Green
}
Write-Host ''
Write-Host 'Finished. Keep Pharmacy Manager running and Wi-Fi enabled; plugging in is recommended for long shifts.' -ForegroundColor Yellow
Write-Host 'To undo: open Task Scheduler and delete the task "Pharmacy Manager Server".'
if (-not $Quiet) { Start-Sleep -Seconds 3 }
