@echo off
setlocal
set "APP_ROOT=%~dp0.."
if exist "%APP_ROOT%\runtime\node.exe" (
  set "PATH=%APP_ROOT%\runtime;%PATH%"
  "%APP_ROOT%\runtime\node.exe" "%APP_ROOT%\scripts\start-server.mjs"
) else (
  node.exe "%APP_ROOT%\scripts\start-server.mjs"
)
set "SERVER_EXIT=%ERRORLEVEL%"
endlocal & exit /b %SERVER_EXIT%
