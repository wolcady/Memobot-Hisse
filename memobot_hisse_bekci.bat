@echo off
setlocal
cd /d "%~dp0"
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
