@echo off
setlocal EnableExtensions
title Yonru Clip
chcp 65001 >nul 2>&1
set "PYTHONUTF8=1"
set "PYTHONIOENCODING=utf-8"

if not "%~1"=="" goto :reject_args

pushd "%~dp0" >nul 2>&1
if errorlevel 1 goto :missing_dir

if not exist "run.py" goto :missing_runpy

set "VIRTUAL_ENV="
set "PYTHON_CMD="
set "PY_CHECK=import os, sys; r = os.path.normcase(os.path.abspath('.')); p = os.path.normcase(os.path.abspath(sys.prefix)); pd = os.path.splitdrive(p)[0]; vs = [os.path.join(r, 'backend', n) for n in ('venv', 'venv_win', '.venv')]; bad = any(os.path.splitdrive(v)[0] == pd and os.path.commonpath([v, p]) == v for v in vs); raise SystemExit(0 if sys.version_info >= (3, 10) and sys.version_info < (3, 13) and not bad else 1)"
set "PY_CHECK_313=import os, sys; r = os.path.normcase(os.path.abspath('.')); p = os.path.normcase(os.path.abspath(sys.prefix)); pd = os.path.splitdrive(p)[0]; vs = [os.path.join(r, 'backend', n) for n in ('venv', 'venv_win', '.venv')]; bad = any(os.path.splitdrive(v)[0] == pd and os.path.commonpath([v, p]) == v for v in vs); raise SystemExit(0 if sys.version_info >= (3, 10) and not bad else 1)"

py -3.12 -c "%PY_CHECK%" >nul 2>&1
if not errorlevel 1 (
    set "PYTHON_CMD=py -3.12"
    goto :launch
)

py -3.11 -c "%PY_CHECK%" >nul 2>&1
if not errorlevel 1 (
    set "PYTHON_CMD=py -3.11"
    goto :launch
)

py -3.10 -c "%PY_CHECK%" >nul 2>&1
if not errorlevel 1 (
    set "PYTHON_CMD=py -3.10"
    goto :launch
)

py -3 -c "%PY_CHECK%" >nul 2>&1
if not errorlevel 1 (
    set "PYTHON_CMD=py -3"
    goto :launch
)

python -c "%PY_CHECK%" >nul 2>&1
if not errorlevel 1 (
    set "PYTHON_CMD=python"
    goto :launch
)

python3 -c "%PY_CHECK%" >nul 2>&1
if not errorlevel 1 (
    set "PYTHON_CMD=python3"
    goto :launch
)

set "HAS_UV=0"
where uv >nul 2>&1
if not errorlevel 1 set "HAS_UV=1"
if exist "%USERPROFILE%\.local\bin\uv.exe" set "HAS_UV=1"
if exist "%USERPROFILE%\.cargo\bin\uv.exe" set "HAS_UV=1"
if exist "%USERPROFILE%\scoop\shims\uv.exe" set "HAS_UV=1"

if "%HAS_UV%"=="1" (
    py -3 -c "%PY_CHECK_313%" >nul 2>&1
    if not errorlevel 1 (
        set "PYTHON_CMD=py -3"
        goto :launch
    )
    python -c "%PY_CHECK_313%" >nul 2>&1
    if not errorlevel 1 (
        set "PYTHON_CMD=python"
        goto :launch
    )
    python3 -c "%PY_CHECK_313%" >nul 2>&1
    if not errorlevel 1 (
        set "PYTHON_CMD=python3"
        goto :launch
    )
)

py -3 -c "%PY_CHECK_313%" >nul 2>&1
if not errorlevel 1 goto :unsupported_313
python -c "%PY_CHECK_313%" >nul 2>&1
if not errorlevel 1 goto :unsupported_313
python3 -c "%PY_CHECK_313%" >nul 2>&1
if not errorlevel 1 goto :unsupported_313

echo [Yonru Clip] Python 3.10 to 3.12 was not found on this computer.
echo [Yonru Clip] Download Python 3.12 from https://www.python.org/downloads/
echo [Yonru Clip] Tip: Check "Add Python to PATH" during installation, then try again.
echo.
pause
popd >nul 2>&1
exit /b 1

:unsupported_313
echo [Yonru Clip] Detected Python 3.13+, which needs uv (to auto-install Python 3.12) or Python 3.10-3.12.
echo [Yonru Clip] Run one of these commands, then try launching again:
echo   winget install astral-sh.uv
echo   winget install Python.Python.3.12
echo [Yonru Clip] Or download Python 3.12 from https://www.python.org/downloads/
echo.
pause
popd >nul 2>&1
exit /b 1

:launch
%PYTHON_CMD% run.py
set "EXIT_CODE=%ERRORLEVEL%"
if not "%EXIT_CODE%"=="0" (
    echo.
    echo [Yonru Clip] Yonru Clip stopped with exit code %EXIT_CODE%.
    pause
)
popd >nul 2>&1
exit /b %EXIT_CODE%

:reject_args
echo [Yonru Clip] This desktop launcher only starts Yonru Clip in production mode.
echo [Yonru Clip] For development mode or custom flags, open a terminal in this folder and run:
echo   python run.py --dev
echo.
pause
exit /b 1

:missing_dir
echo [Yonru Clip] Could not open the Yonru Clip folder.
echo.
pause
exit /b 1

:missing_runpy
echo [Yonru Clip] Could not find run.py in: %CD%
echo [Yonru Clip] Keep this launcher inside the Yonru Clip folder, or create a shortcut to it instead of copying it.
echo.
pause
popd >nul 2>&1
exit /b 1
