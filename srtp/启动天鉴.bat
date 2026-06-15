@echo off
cd /d "%~dp0"
set BACKEND_HOST=0.0.0.0

echo ==========================================
echo   正在启动天鉴系统...
echo ==========================================
echo.

echo [启动] 后端服务 (0.0.0.0:8000)
start "天鉴后端" cmd /c start_backend.bat

echo [等待] 后端初始化中，请稍候...
timeout /t 8 /nobreak >nul

echo [启动] 前端服务 (0.0.0.0:5500)

rem Auto-detect LAN IP
for /f "tokens=2 delims=:" %%a in ('ipconfig ^| findstr /c:"IPv4"') do (
  for /f "tokens=*" %%b in ("%%a") do (
    echo %%b | findstr /r "^192\.168\." >nul && set "LAN_IP=%%b"
  )
)
if not defined LAN_IP set "LAN_IP=127.0.0.1"

start "天鉴前端" cmd /c start_frontend.bat http://%LAN_IP%:8000

echo.
echo ==========================================
echo   天鉴系统
echo   本机访问: http://127.0.0.1:5500/srtp-systemprototype.html
echo   局域网:   http://%LAN_IP%:5500/srtp-systemprototype.html
echo ==========================================
echo.
pause