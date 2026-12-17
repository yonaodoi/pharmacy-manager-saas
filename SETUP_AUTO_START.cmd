@echo off
setlocal
cd /d "%~dp0"
echo Pharmacy Manager - keep serving other devices
echo.
echo This sets up the main computer so the tills keep working when its screen locks,
echo turns off or the computer restarts. Windows will ask for administrator permission.
echo.
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "Start-Process powershell.exe -Verb RunAs -Wait -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-File','\"%~dp0scripts\setup-auto-start.ps1\"'"
echo.
pause
