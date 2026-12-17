@echo off
setlocal
cd /d "%~dp0"
echo Pharmacy Manager - put the Sleep button back
echo Windows will ask for administrator permission.
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "Start-Process powershell.exe -Verb RunAs -Wait -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-File','\"%~dp0scripts\restore-sleep.ps1\"'"
pause
