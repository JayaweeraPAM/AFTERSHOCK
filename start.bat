@echo off
setlocal
title Streetline - Server
cd /d "%~dp0"
set "PATH=%PATH%;%ProgramFiles%\nodejs"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Run install.bat first.
  pause
  exit /b 1
)
if not exist node_modules (
  echo Packages missing - running install first...
  call npm install || (pause & exit /b 1)
)

echo ============================================
echo   STREETLINE
echo ============================================
echo   1) Play on PC (keyboard + mouse)        http://localhost:5173
echo   2) Play with PHONE controller (HTTPS)   https://localhost:5173
echo ============================================
choice /c 12 /n /m "Choose 1 or 2: "
if errorlevel 2 goto phone

echo Starting... the game opens in your browser. Close this window to stop.
start "" cmd /c "timeout /t 4 >nul & start http://localhost:5173"
call npm run dev
goto end

:phone
echo Starting HTTPS server for the phone controller...
echo In the browser click Advanced - Proceed on the certificate warning.
echo Then press Esc in game - Phone Controller - scan the QR code with your phone (same Wi-Fi).
start "" cmd /c "timeout /t 4 >nul & start https://localhost:5173"
call npm run phone

:end
pause
