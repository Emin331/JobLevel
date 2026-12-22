@echo off
rem Stops the JobLevel worker and turns off autostart.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup-windows.ps1" -Uninstall
pause
