@echo off
setlocal
pushd "%~dp0" || exit /b 1
if not exist "server\bist\borsapy_reader.py" (echo Bu komutu MemoBot-Hisse-v1 klasorunde calistirin. & exit /b 1)
where py >nul 2>nul
if errorlevel 1 (
    python -m venv "runtime\borsapy-venv"
) else (
    py -3 -m venv "runtime\borsapy-venv"
)
if errorlevel 1 exit /b 1
"runtime\borsapy-venv\Scripts\python.exe" -m pip install --force-reinstall --only-binary=:all: "borsapy==0.11.0" "Pillow==13.0.0" "openpyxl>=3.1,<4"
if errorlevel 1 exit /b 1
echo borsapy hazir. Baslat.cmd ile MemoBot'u acabilirsiniz.
popd
