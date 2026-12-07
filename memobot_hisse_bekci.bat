@echo off
setlocal
cd /d "%~dp0"
if /i "%~1"=="--remove-startup" (
  powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\watchdog-startup.ps1" -Remove
  exit /b
)
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\watchdog-startup.ps1"
if errorlevel 1 echo Otomatik baslatma kaydi basarisiz. Bekci elle baslatiliyor.
where node >nul 2>&1
if errorlevel 1 (
  if exist "runtime\node.exe" (
    "runtime\node.exe" "scripts\watchdog.mjs" %*
  ) else (
    echo Node.js 22.18 veya ustu gerekli.
    exit /b 1
  )
) else (
  node "scripts\watchdog.mjs" %*
)
exit /b %errorlevel%
