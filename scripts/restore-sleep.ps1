# Pharmacy Manager: put the Sleep button back.
# Release R9 switched the Sleep button off and removed Sleep from the Start menu. This puts the
# Windows defaults back: Sleep button = sleep, power button = sleep, Sleep and Hibernate in the
# Start menu, hibernation available. Pharmacy Manager still stops Windows falling asleep on its
# own while it runs; if you press Sleep, tills keep selling offline and send sales when it wakes.
# Run RESTORE_SLEEP_BUTTON.cmd, or Settings > Network & VPN > Restore Sleep button.
param([switch]$Quiet)
$ErrorActionPreference = 'Continue'
$Root = Split-Path -Parent $PSScriptRoot
foreach ($mode in @('/setacvalueindex', '/setdcvalueindex')) {
  powercfg $mode SCHEME_CURRENT SUB_BUTTONS SBUTTONACTION 1 | Out-Null   # Sleep button: sleep
  powercfg $mode SCHEME_CURRENT SUB_BUTTONS PBUTTONACTION 1 | Out-Null   # Power button: sleep
}
powercfg /setactive SCHEME_CURRENT | Out-Null
powercfg /hibernate on 2>$null | Out-Null
$flyout = 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Explorer\FlyoutMenuSettings'
if (Test-Path $flyout) {
  Remove-ItemProperty -Path $flyout -Name ShowSleepOption -ErrorAction SilentlyContinue
  Remove-ItemProperty -Path $flyout -Name ShowHibernateOption -ErrorAction SilentlyContinue
}
try {
  $f = Join-Path (Join-Path $Root 'data') 'auto-start-setup.json'
  $j = if (Test-Path $f) { Get-Content $f -Raw | ConvertFrom-Json } else { [pscustomobject]@{ version = 3 } }
  $out = @{ version = [Math]::Max(3, [int]$j.version); at = (Get-Date).ToString('o'); buttons = $false; sleepRestored = (Get-Date).ToString('o') }
  $out | ConvertTo-Json | Set-Content -Path $f -Encoding UTF8
} catch {}
Write-Host 'Sleep button restored. Pressing Sleep (or the power button) now puts the computer to sleep.' -ForegroundColor Green
if (-not $Quiet) { Start-Sleep -Seconds 3 }
