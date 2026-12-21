@echo off
rem Aktualisiert docs/ und laedt die Aenderungen zu GitHub hoch.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0publish.ps1"
echo.
pause
