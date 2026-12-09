@echo off
setlocal
cd /d "%~dp0"
if not exist .venv\Scripts\python.exe (
  echo Chay setup-windows.bat truoc.
  exit /b 1
)
.venv\Scripts\python.exe -m pip install "pyinstaller==6.22.3"
if errorlevel 1 exit /b 1
.venv\Scripts\python.exe -m PyInstaller --noconfirm Gen-Mstudio.spec
if errorlevel 1 exit /b 1
echo Output: dist\Gen-Mstudio\Gen-Mstudio.exe
echo Build Windows nay can duoc chay va kiem thu tren Windows x64.
