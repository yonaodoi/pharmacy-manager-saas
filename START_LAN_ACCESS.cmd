@echo off
setlocal
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0START_LAN_ACCESS.ps1"
if errorlevel 1 (
  echo.
  echo Could not prepare Pharmacy Manager LAN access.
  pause
  exit /b 1
)
pause
