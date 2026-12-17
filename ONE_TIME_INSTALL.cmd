@echo off
setlocal EnableExtensions
cd /d "%~dp0"
title Pharmacy Manager - One-Time Installer

rem Elevate only because the installer configures the Windows Firewall and shortcuts.
net session >nul 2>&1
if errorlevel 1 (
  echo Requesting Administrator permission for the one-time installation...
  powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "Start-Process -FilePath '%~f0' -Verb RunAs -WorkingDirectory '%~dp0'"
  exit /b 0
)

color 0A
echo ================================================================
echo   PHARMACY MANAGER - ONE-TIME INSTALLATION
echo ================================================================
echo.
echo This verifies the bundled app, configures the local firewall rule,
echo and creates shortcuts. The full installer package works offline.
echo Your existing data\pharmacy-manager.json database will not be deleted.
echo.
echo When run from the full offline installer ZIP, Node.js, npm, dependencies
echo and the checked production build are included. Update ZIPs are not installers.
echo Internet is only needed for optional remote access with Tailscale.
echo.
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0INSTALL_WINDOWS.ps1"
set "INSTALL_RESULT=%ERRORLEVEL%"
echo.
if not "%INSTALL_RESULT%"=="0" (
  color 0C
  echo INSTALLATION FAILED. Read the error above, correct it, and run this file again.
  pause
  exit /b %INSTALL_RESULT%
)
color 0A
echo INSTALLATION COMPLETED.
echo Use the Pharmacy Manager desktop shortcut to start the application.
echo.
echo Do not delete the data folder. It contains the local pharmacy database.
pause
exit /b 0
