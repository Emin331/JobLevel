@echo off
rem JobLevel cloud setup: works even when your computer is off. Double-click and answer the questions.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup-cloud.ps1"
pause
