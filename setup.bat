@echo off
setlocal
cd /d "%~dp0"

where py >nul 2>nul
if %errorlevel%==0 (
  py -3.11 --version >nul 2>nul
  if %errorlevel%==0 (
    py -3.11 -m venv .venv
  ) else (
    py -3 -m venv .venv
  )
) else (
  where python >nul 2>nul
  if errorlevel 1 (
    echo Python 3.10 or newer is required. Install it from https://www.python.org/downloads/windows/
    echo During setup, enable "Add python.exe to PATH", then run setup.bat again.
    pause
    exit /b 1
  )
  python -m venv .venv
)
if errorlevel 1 goto failed

call ".venv\Scripts\activate.bat"
python -c "import sys; print(sys.version); assert sys.version_info >= (3, 10), 'Python 3.10 or newer is required.'"
if errorlevel 1 goto failed
python -m pip install --upgrade pip
if errorlevel 1 goto failed
python -m pip install -r requirements.txt
if errorlevel 1 goto failed

echo.
echo Base offline studio setup complete.
choice /c YN /m "Install optional Demucs AI separation (large PyTorch download)"
if errorlevel 2 goto done
python -m pip install demucs
if errorlevel 1 goto failed

:done
echo.
echo Run start.bat to launch the studio.
pause
exit /b 0

:failed
echo.
echo Setup failed. Check the Python install and internet access, then try again.
pause
exit /b 1
