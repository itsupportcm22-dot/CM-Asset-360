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
if not exist "dist\index.html" (
  call npm run build
  if errorlevel 1 (
    pause
    exit /b 1
  )
)
echo กำลังเปิดเซิร์ฟเวอร์ CM Asset 360 สำหรับใช้งานผ่านวง LAN (พอร์ต 5173)...
echo หมายเหตุ: หากเครื่องอื่นในวง LAN เข้าไม่ได้ ให้เปิด Windows Firewall ขาเข้าพอร์ต 5173 (TCP)
call npm run local:lan
pause
