@echo off
setlocal
title Pharmacy Manager - Allow Nearby Devices
net session >nul 2>&1
if errorlevel 1 (
  echo Requesting Administrator permission to configure private Wi-Fi and hotspot access...
  powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b 0
)
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\setup-firewall.ps1"
if errorlevel 1 (
  echo.
  echo Network access was not configured. Approve the Administrator prompt and try again.
  pause
  exit /b 1
)
echo.
echo Connect nearby devices to the same Wi-Fi or this computer's hotspot.
echo Internet access is not required for Pharmacy Manager on the local network.
pause
exit /b 0
