@echo off
setlocal
cd /d "%~dp0"
title SRTP Backend

where python >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Python was not found in PATH.
  echo Install Python 3.10+ and try again.
  pause
  exit /b 1
)

if not exist "venv\Scripts\python.exe" (
  echo [1/3] Creating virtual environment...
  python -m venv venv
  if errorlevel 1 (
    echo [ERROR] Failed to create virtual environment.
    pause
    exit /b 1
  )
)

echo [2/3] Checking dependencies...
"venv\Scripts\python.exe" -c "import fastapi, uvicorn, aiosqlite, jwt, bcrypt, multipart, pydantic, openpyxl, reportlab" >nul 2>nul
if errorlevel 1 (
  echo Installing dependencies...
  "venv\Scripts\python.exe" -m pip install -r requirements.txt
  if errorlevel 1 (
    echo [ERROR] Failed to install dependencies.
    pause
    exit /b 1
  )
)

if not defined JWT_SECRET (
  echo [WARNING] JWT_SECRET not set. Generating a temporary key...
  "venv\Scripts\python.exe" -c "import secrets; print(secrets.token_urlsafe(32))" > "%TEMP%\_srtp_jwt.txt"
  set /p JWT_SECRET=<"%TEMP%\_srtp_jwt.txt"
  del "%TEMP%\_srtp_jwt.txt" 2>nul
)

echo [3/3] Starting backend...
echo.

if not defined BACKEND_HOST set "BACKEND_HOST=127.0.0.1"
if not defined BACKEND_PORT set "BACKEND_PORT=8000"

echo Local API:
echo   http://127.0.0.1:%BACKEND_PORT%
echo.
echo Press Ctrl+C to stop.
echo.


rem AI model (DashScope)
if not defined QWEN_API_KEY set "QWEN_API_KEY=sk-41802da894fb4a23b4bd97223e193802"
if not defined QWEN_MODEL set "QWEN_MODEL=qwen-vl-max-latest"
"venv\Scripts\python.exe" -m uvicorn main:app --host %BACKEND_HOST% --port %BACKEND_PORT%

echo.
echo Backend stopped.
pause


