@echo off
rem JobLevel worker: one-time setup. Double-click and answer the questions.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup-windows.ps1" %*
pause
