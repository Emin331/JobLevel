@echo off
rem Reads matching jobsearch.az listings with their e-mail addresses.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0automation-worker\setup-sites.ps1" -Az %*
pause
