@echo off
setlocal
title Streetline - Install
cd /d "%~dp0"

echo ============================================
echo   STREETLINE - installing requirements
echo ============================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js not found. Installing Node.js LTS with winget...
  where winget >nul 2>nul
  if errorlevel 1 (
    echo winget is not available. Please install Node.js LTS from https://nodejs.org and run this again.
    pause
    exit /b 1
  )
  winget install --id OpenJS.NodeJS.LTS -e --accept-source-agreements --accept-package-agreements
  if errorlevel 1 (
    echo Node.js install failed. Install it from https://nodejs.org and run this again.
    pause
    exit /b 1
  )
  rem make the freshly installed node visible in this window
  set "PATH=%PATH%;%ProgramFiles%\nodejs"
)

echo Node.js version:
call node -v
echo.
echo Installing game packages (npm install)...
call npm install
if errorlevel 1 (
  echo.
  echo npm install failed. Check your internet connection and try again.
  pause
  exit /b 1
)

echo.
echo ============================================
echo   Done! Run start.bat to play.
echo ============================================
pause
