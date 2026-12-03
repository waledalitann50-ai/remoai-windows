@echo off
setlocal
cd /d "%~dp0"
if not exist assets mkdir assets
if not exist "assets\icon.png" curl -L -s -o "assets\icon.png" "https://base44.app/api/apps/6b11b47799fc0fb19789a99e/files/mp/public/6b11b47799fc0fb19789a99e/0c34b0526e240a475599243cf6941db8_57590.jpg"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is required to build the installer.
  echo Install the LTS version from https://nodejs.org and run this file again.
  pause
  exit /b 1
)
call npm install
call npm run dist
if errorlevel 1 (
  echo Build failed. Read the messages above.
  pause
  exit /b 1
)
echo.
echo Done. Your installer is in the dist folder.
pause
