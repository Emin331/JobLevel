@echo off
rem Opens job sites and fills in application forms. Add -Again to reopen skipped ones.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0automation-worker\setup-sites.ps1" %*
pause
