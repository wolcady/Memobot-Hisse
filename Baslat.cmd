@echo off
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Kur-ve-Baslat.ps1" %*
if errorlevel 1 pause
