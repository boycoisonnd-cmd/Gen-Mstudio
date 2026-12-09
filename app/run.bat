@echo off
cd /d "%~dp0"
if exist .venv\Scripts\python.exe (
  .venv\Scripts\python.exe -m gen_mstudio %*
) else (
  echo Hay chay setup-windows.bat truoc.
  pause
  exit /b 1
)
