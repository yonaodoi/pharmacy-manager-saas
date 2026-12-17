@echo off
setlocal
cd /d "%~dp0"
title Pharmacy Manager - Apply Refresh Safely
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0APPLY_REFRESH_TO_EXISTING_INSTALL.ps1"
if errorlevel 1 (
  echo.
  echo Refresh did not complete. Read the message above before trying again.
  pause
  exit /b 1
)
echo.
echo Refresh completed. Use the Pharmacy Manager desktop shortcut.
pause
