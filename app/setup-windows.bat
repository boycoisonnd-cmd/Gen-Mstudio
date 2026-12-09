@echo off
setlocal
cd /d "%~dp0"
where py >nul 2>nul
if errorlevel 1 (
  echo Can Python 3.14 x64 da cai san. Khong tu cai Python hoac Chrome.
  pause
  exit /b 1
)
py -3.14 -m venv .venv
if errorlevel 1 exit /b 1
.venv\Scripts\python.exe -m pip install --require-hashes -r requirements.txt
if errorlevel 1 exit /b 1
.venv\Scripts\python.exe -m pip install --no-deps -e .
if errorlevel 1 exit /b 1
echo Hoan tat. Chay run.bat de mo ung dung.
echo Can Chrome hoac Edge, FFmpeg va ffprobe co san cho cac chuc nang tuong ung.
pause
