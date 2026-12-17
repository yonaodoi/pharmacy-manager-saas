@echo off
setlocal
cd /d "%~dp0"
start "" wscript.exe "%~dp0OPEN_PHARMACY.vbs"
exit /b 0
