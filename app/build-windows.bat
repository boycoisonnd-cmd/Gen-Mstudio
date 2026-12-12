@echo off
setlocal
cd /d "%~dp0"
if not exist .venv\Scripts\python.exe (
  echo Chay setup-windows.bat truoc.
  exit /b 1
)
.venv\Scripts\python.exe -m pip install "pyinstaller==6.22.3"
if errorlevel 1 exit /b 1
set "PATH=%USERPROFILE%\.cargo\bin;%PATH%"
if exist native\gen_mstudio_native\Cargo.toml (
  where cargo >nul 2>&1
  if not errorlevel 1 (
    if exist .venv\Scripts\maturin.exe (
      echo Building required Rust extension gen_mstudio_native...
      set "PYO3_USE_ABI3_FORWARD_COMPATIBILITY=1"
      pushd native\gen_mstudio_native
      ..\..\.venv\Scripts\maturin.exe develop --release
      if errorlevel 1 (
        popd
        echo ERROR: Failed to build required Rust extension gen_mstudio_native.
        exit /b 1
      )
      popd
    )
  )
)
.venv\Scripts\python.exe -c "import gen_mstudio_native"
if errorlevel 1 (
  echo ERROR: Required Rust extension gen_mstudio_native is not installed in .venv.
  echo Install Rust/cargo and maturin, then run: maturin develop --release in app\native\gen_mstudio_native with PYO3_USE_ABI3_FORWARD_COMPATIBILITY=1.
  exit /b 1
)
.venv\Scripts\python.exe -m PyInstaller --noconfirm Gen-Mstudio.spec
if errorlevel 1 exit /b 1
echo Output: dist\Gen-Mstudio\Gen-Mstudio.exe
echo Build Windows nay can duoc chay va kiem thu tren Windows x64.
