@echo off
setlocal
cd /d "%~dp0"
net session >nul 2>&1
if errorlevel 1 (
  echo Requesting Administrator permission to install Pharmacy Manager...
  powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b 0
)
echo ==================================================
echo Pharmacy Manager - Central Local Installation
echo ==================================================
echo.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0INSTALL_WINDOWS.ps1"
if errorlevel 1 (
  echo.
  echo Installation failed. Read the error above, correct it, then run INSTALL_PHARMACY.cmd again.
  pause
  exit /b 1
)
echo.
echo Installation completed. Use the Pharmacy Manager shortcut on the Desktop to start it.
echo Your central database is stored on this pharmacy computer. Tailscale is required for VPN/remote access. Nearby devices on the same private Wi-Fi/hotspot can connect without internet. No cloud database or email reporting is used.
echo.
pause
exit /b 0
