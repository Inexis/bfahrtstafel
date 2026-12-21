# Kopiert die Dateien der Web-App in den Ordner "docs".
# Dieser Ordner wird veröffentlicht (GitHub Pages: Branch main, Ordner /docs).
# Nach Änderungen an index.html, styles.css, app.js usw. einfach erneut ausführen.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$dest = Join-Path $root 'docs'

if (Test-Path $dest) { Remove-Item -Recurse -Force $dest }
New-Item -ItemType Directory -Path $dest | Out-Null

foreach ($file in @('index.html', 'styles.css', 'app.js', 'manifest.webmanifest', 'sw.js')) {
  Copy-Item -LiteralPath (Join-Path $root $file) -Destination (Join-Path $dest $file)
}
Copy-Item -LiteralPath (Join-Path $root 'icons') -Destination (Join-Path $dest 'icons') -Recurse
Copy-Item -LiteralPath (Join-Path $root 'fonts') -Destination (Join-Path $dest 'fonts') -Recurse
New-Item -ItemType File -Path (Join-Path $dest '.nojekyll') -Force | Out-Null

Write-Host 'docs/ ist aktuell:'
Get-ChildItem -LiteralPath $dest -Recurse -File -Force | ForEach-Object {
  '  {0} ({1} B)' -f $_.FullName.Substring($dest.Length + 1), $_.Length
}
