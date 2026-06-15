@echo off
setlocal
cd /d "%~dp0"
title SRTP Frontend

set "PORT=5500"
set "PAGE=srtp-systemprototype.html"
set "API_BASE=%~1"

set "PYEXE="
where python >nul 2>nul
if not errorlevel 1 set "PYEXE=python"
if not defined PYEXE (
  where py >nul 2>nul
  if not errorlevel 1 set "PYEXE=py -3"
)
if not defined PYEXE (
  echo [ERROR] Python was not found. Install Python 3.10+ or add it to PATH.
  echo Or in this folder run: py -3 -m http.server 5500
  pause
  exit /b 1
)

if not exist "%PAGE%" (
  echo [ERROR] %PAGE% was not found in:
  echo %~dp0
  pause
  exit /b 1
)

echo Starting frontend server...
echo.
echo Local page:
if defined API_BASE (
  echo   http://127.0.0.1:%PORT%/%PAGE%?api_base=%API_BASE%
  echo.
  echo Backend override:
  echo   %API_BASE%
) else (
  echo   http://127.0.0.1:%PORT%/%PAGE%
  echo.
  echo Backend default:
  echo   http://127.0.0.1:8000
)
echo.
echo Tip:
echo   If backend is on another PC, run:
echo   start_frontend.bat http://192.168.x.x:8000
echo.
echo Press Ctrl+C to stop.
echo.

if defined API_BASE (
  start "" "http://127.0.0.1:%PORT%/%PAGE%?api_base=%API_BASE%"
) else (
  start "" "http://127.0.0.1:%PORT%/%PAGE%"
)

%PYEXE% -m http.server %PORT% --bind 0.0.0.0

echo.
echo Frontend stopped.
pause
