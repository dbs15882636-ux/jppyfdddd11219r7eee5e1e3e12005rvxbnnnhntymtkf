@echo off
setlocal
chcp 65001 >nul
set PYTHONUTF8=1
if "%~1"=="" (
  python "%~dp0install.py" uninstall
) else (
  python "%~dp0install.py" uninstall "%~1"
)
echo.
pause
