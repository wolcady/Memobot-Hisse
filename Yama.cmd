@echo off
setlocal
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0Yama.ps1" %*
set "yama_sonuc=%errorlevel%"
if "%~1"=="" pause
exit /b %yama_sonuc%
