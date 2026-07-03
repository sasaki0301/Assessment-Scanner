@echo off
setlocal
set "NODE_EXE=node"
where node >nul 2>nul
if not errorlevel 1 goto run
set "NODE_EXE=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe"
if not exist "%NODE_EXE%" (
  echo Marksheet needs Node.js 22.5 or newer.
  echo Install it from https://nodejs.org and run this file again.
  pause
  exit /b 1
)
:run
echo.
echo   Marksheet is starting at http://127.0.0.1:4173
echo   Keep this window open while using the app.
echo.
start "" powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Seconds 2; Start-Process 'http://127.0.0.1:4173'"
"%NODE_EXE%" "%~dp0server.js"
