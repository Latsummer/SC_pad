@echo off
setlocal

"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "%~dp0capture_sc_pad_telemetry.ps1"
set "SC_PAD_CAPTURE_EXIT=%ERRORLEVEL%"
echo.
pause
exit /b %SC_PAD_CAPTURE_EXIT%
