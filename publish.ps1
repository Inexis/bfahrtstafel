# Aktualisiert den Ordner "docs" und laedt alles zu GitHub hoch (Branch main).
# Nach Aenderungen an der App einfach publish.bat doppelklicken.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $root

& (Join-Path $root 'build-site.ps1') | Out-Null

$git = (Get-Command git -ErrorAction SilentlyContinue).Source
if (-not $git) {
  foreach ($p in @("$env:ProgramFiles\Git\cmd\git.exe", "${env:ProgramFiles(x86)}\Git\cmd\git.exe", "$env:LOCALAPPDATA\Programs\Git\cmd\git.exe")) {
    if (Test-Path -LiteralPath $p) { $git = $p; break }
  }
}
if (-not $git) {
  throw 'Git wurde nicht gefunden. Bitte Git fuer Windows installieren.'
}

& $git add -A
$changes = & $git status --porcelain
if (-not $changes) {
  Write-Host 'Alles ist bereits aktuell - nichts zu veroeffentlichen.'
  exit 0
}

$stamp = Get-Date -Format 'yyyy-MM-dd HH:mm'
& $git commit -m "Update $stamp"
if ($LASTEXITCODE -ne 0) { throw 'git commit fehlgeschlagen.' }

& $git push origin main
if ($LASTEXITCODE -ne 0) {
  throw 'git push fehlgeschlagen. Bitte Internetverbindung und GitHub-Anmeldung pruefen.'
}

Write-Host 'Veroeffentlicht! GitHub Pages aktualisiert sich in etwa einer Minute.'
