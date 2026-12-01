@echo off
rem Arathi Basin 3D - one-click local server
rem The 3D build uses ES modules, which browsers refuse to load from file://
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo  [ERROR] Node.js not found.
  echo  The 3D build needs a local static server. Install Node.js: https://nodejs.org/
  echo  Or use: python -m http.server 8123
  echo.
  pause
  exit /b 1
)

echo Starting local server at http://127.0.0.1:8123/ ...
start "Arathi Basin Server" /min cmd /c "node serve.js 8123"
ping -n 2 127.0.0.1 >nul

start "" "http://127.0.0.1:8123/"
echo Browser opened. The server runs in the minimized "Arathi Basin Server" window; close it to stop.
ping -n 4 127.0.0.1 >nul
exit /b 0
