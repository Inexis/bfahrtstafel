@echo off
rem Aktualisiert den Ordner "docs" (der auf GitHub Pages veroeffentlichte Stand).
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0build-site.ps1"
pause
