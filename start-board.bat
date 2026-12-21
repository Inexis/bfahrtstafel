@echo off
rem ===========================================================================
rem  Abfahrtstafel Zuerich - Start
rem  Oeffnet die App in einem eigenen App-Fenster (Chrome oder Edge).
rem  Ist keiner der beiden Browser installiert, wird der Standardbrowser genutzt.
rem ===========================================================================
setlocal

set "APP=%~dp0index.html"
if not exist "%APP%" (
  echo index.html wurde nicht gefunden.
  pause
  exit /b 1
)

rem Dateipfad in eine gueltige file://-Adresse umwandeln (Leerzeichen usw.)
set "URL="
for /f "usebackq delims=" %%U in (`powershell -NoProfile -Command "[uri]::new('%APP%').AbsoluteUri"`) do set "URL=%%U"
if not defined URL set "URL=%APP%"

set "CHROME="
if exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" set "CHROME=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
if not defined CHROME if exist "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" set "CHROME=%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"
if not defined CHROME if exist "%LocalAppData%\Google\Chrome\Application\chrome.exe" set "CHROME=%LocalAppData%\Google\Chrome\Application\chrome.exe"

if defined CHROME (
  start "" "%CHROME%" --app="%URL%"
  exit /b 0
)

set "EDGE="
if exist "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" set "EDGE=%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
if not defined EDGE if exist "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe" set "EDGE=%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"

if defined EDGE (
  start "" "%EDGE%" --app="%URL%"
  exit /b 0
)

start "" "%APP%"
