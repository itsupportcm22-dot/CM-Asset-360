@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo กรุณาติดตั้ง Node.js ก่อนเปิดใช้งาน
  pause
  exit /b 1
)
if not exist "node_modules" (
  call npm ci
  if errorlevel 1 (
    pause
    exit /b 1
  )
)
call npm run build
if errorlevel 1 (
  pause
  exit /b 1
)
echo เปิด http://127.0.0.1:5173 แล้วเลือก เข้าสู่ระบบทดลอง
call npm run local
pause
