@echo off
rem Switches cloud sending between REAL and TEST.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0set-mode.ps1" %*
pause
