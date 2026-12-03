<#
.SYNOPSIS
  OPCIONAL / LEGADO. El despliegue real es por Git: push a GitHub y "Update from Remote" en cPanel >
  Git Version Control (ver tools/SEGURIDAD-LINKS.md). Este script solo sirve si algun dia se sube el sitio
  a mano por SFTP; no hace falta para el flujo normal.

  Construye una carpeta limpia "dist/" con SOLO los archivos del sitio (para subir manualmente al hosting).

.USAGE
  powershell -ExecutionPolicy Bypass -File tools\build-deploy.ps1            # construye dist\
  powershell -ExecutionPolicy Bypass -File tools\build-deploy.ps1 -WhatIf    # solo lista, no copia
  powershell -ExecutionPolicy Bypass -File tools\build-deploy.ps1 -OutDir C:\ruta\dist

  Excluye: .git, .atl, tools, docs, README.md, *.docx/*.xlsx/*.jpeg/*.zip, demos, License.url.
  Falla (exit 1) si algun patron prohibido termina dentro de dist.

  Antes de construir ejecuta: node tools\update-sri.js y node tools\check-site.js --local (aborta si fallan).
  Despues de construir: compara byte a byte pagos*.js (origen vs dist), recalcula sha384 y lo compara con el
  integrity de dist\servicios.html, y corre check-site.js --local --root dist. Requiere Node.js.
  Sube dist\ por SFTP o FTP en modo BINARIO (el modo ASCII cambia saltos de linea y rompe el SRI).
#>
[CmdletBinding()]
param(
  [string]$OutDir,
  [switch]$WhatIf
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
if (-not $OutDir) { $OutDir = Join-Path $root 'dist' }

$rootFiles = @('index.html','servicios.html','nosotros.html','nuestro-trabajo.html','contacto.html',
               'privacidad.html','aviso-legal.html','manifest.json','robots.txt','sitemap.xml','.htaccess')
$rootGlobs = @('google*.html')
# 'forms' NO se incluye: el formulario de contacto envia por WhatsApp y contact-handler.php esta deshabilitado.
# Si algun dia se reactiva el PHP, agregar 'forms' aqui y quitar el bloqueo en .htaccess.
$dirs      = @('assets','.well-known')

# Patrones prohibidos dentro de dist (nombre de archivo o ruta relativa)
$forbiddenName = '\.(docx?|xlsx?|pptx?|zip|rar|7z|tar|gz|bak|old|orig|save|swp|tmp|lock|jpeg|psd|ai|url|ps1|md|log|sql|ini)$|^(Thumbs\.db|\.DS_Store)$|(^|[\\/])(demo|.*_?demo)\.html$'
$forbiddenPath = '(^|[\\/])(\.git|\.atl|tools|docs|dist|node_modules|openspec)([\\/]|$)'

# ── Pre-vuelo de seguridad (aborta si algo falla) ───────────────────────────
# 1) SRI al dia en servicios.html  2) check-site --local contra el repo.
# Nunca se usa Get-Content/Set-Content sobre pagos*.js: los hashes dependen de los bytes exactos.
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Write-Error 'Node.js es necesario (node no esta en el PATH).'; exit 1 }
$sriScript   = Join-Path $root 'tools\update-sri.js'
$checkScript = Join-Path $root 'tools\check-site.js'
if ($WhatIf) {
  # En simulacion no se modifica nada: solo se comprueba.
  & node $sriScript --check
} else {
  & node $sriScript
}
if ($LASTEXITCODE -ne 0) { Write-Error 'update-sri.js fallo o el SRI esta desactualizado. Abortando.'; exit 1 }
& node $checkScript --local
if ($LASTEXITCODE -ne 0) { Write-Error 'check-site.js --local fallo (posible manipulacion o baseline sin actualizar). Abortando.'; exit 1 }

function Get-Sha384B64([string]$p) {
  $alg = [System.Security.Cryptography.SHA384]::Create()
  try { return 'sha384-' + [Convert]::ToBase64String($alg.ComputeHash([System.IO.File]::ReadAllBytes($p))) } finally { $alg.Dispose() }
}

$files = New-Object System.Collections.Generic.List[string]
foreach ($f in $rootFiles) { $p = Join-Path $root $f; if (Test-Path $p -PathType Leaf) { $files.Add($f) } else { Write-Warning "No existe: $f" } }
foreach ($g in $rootGlobs) { Get-ChildItem -Path $root -Filter $g -File | ForEach-Object { $files.Add($_.Name) } }
foreach ($d in $dirs) {
  $base = Join-Path $root $d
  if (-not (Test-Path $base)) { Write-Warning "No existe carpeta: $d"; continue }
  Get-ChildItem -Path $base -Recurse -File -Force | ForEach-Object {
    $rel = $_.FullName.Substring($root.Length + 1)
    if ($rel -match $forbiddenName -and $rel -notmatch 'security\.txt$') { return }
    if ($rel -match '(^|[\\/])[^\\/]*demo[^\\/]*\.html$') { return }
    if ($rel -match '(^|[\\/])LICENSE?\.txt$' -and $rel -notmatch 'fonts') { return }
    if ($rel -match 'assets[\\/]vendor[\\/]VERSIONS\.txt$') { return }   # nota interna de versiones, no se publica
    if ($rel -match $forbiddenPath) { return }
    $files.Add($rel)
  }
}

if ($WhatIf) {
  Write-Host "[WhatIf] Se copiarian $($files.Count) archivos a $OutDir"
  $files | ForEach-Object { Write-Host "  $_" }
  exit 0
}

if (Test-Path $OutDir) { Remove-Item -Recurse -Force $OutDir }
New-Item -ItemType Directory -Path $OutDir | Out-Null
foreach ($rel in $files) {
  $dest = Join-Path $OutDir $rel
  New-Item -ItemType Directory -Path (Split-Path $dest) -Force | Out-Null
  Copy-Item -LiteralPath (Join-Path $root $rel) -Destination $dest
  Write-Host "  + $rel"
}

# Verificacion: nada prohibido en dist
$outFull = (Resolve-Path $OutDir).Path
$bad = Get-ChildItem -Path $outFull -Recurse -File -Force | Where-Object {
  $r = $_.FullName.Substring($outFull.Length + 1)
  ($r -match $forbiddenName -and $r -notmatch 'security\.txt$') -or ($r -match $forbiddenPath)
}
if ($bad) {
  Write-Error ("Archivos prohibidos en dist:`n" + (($bad | ForEach-Object { $_.FullName }) -join "`n"))
  exit 1
}
# Verificacion de integridad en dist: bytes identicos al origen y SRI de servicios.html == sha384 real
$svHtml = [System.IO.File]::ReadAllText((Join-Path $outFull 'servicios.html'), [System.Text.Encoding]::UTF8)
foreach ($pf in @('assets/js/pagos-data.js', 'assets/js/pagos.js')) {
  $src = Join-Path $root $pf
  $dst = Join-Path $outFull $pf
  if (-not (Test-Path -LiteralPath $dst)) { Write-Error "Falta en dist: $pf"; exit 1 }
  $real = Get-Sha384B64 $dst
  if ($real -ne (Get-Sha384B64 $src)) { Write-Error "dist/$pf no es identico al original (bytes distintos)."; exit 1 }
  $name = [regex]::Escape((Split-Path $pf -Leaf))
  $m = [regex]::Match($svHtml, '<script\b[^>]*\bsrc="assets/js/' + $name + '(?:\?[^"]*)?"[^>]*\bintegrity="([^"]+)"')
  if (-not $m.Success) { $m = [regex]::Match($svHtml, '<script\b[^>]*\bintegrity="([^"]+)"[^>]*\bsrc="assets/js/' + $name) }
  if (-not $m.Success -or $m.Groups[1].Value -ne $real) { Write-Error "SRI de $pf en dist/servicios.html no coincide con el archivo ($real)."; exit 1 }
  Write-Host "  SRI OK: $pf ($real)"
}
# Revision completa del contenido de dist (paginas, hashes, hosts) con el mismo verificador
& node $checkScript --local --root $outFull
if ($LASTEXITCODE -ne 0) { Write-Error 'check-site.js --local --root dist fallo. NO subas esta carpeta.'; exit 1 }
foreach ($must in @('.htaccess', '.well-known', 'assets\vendor')) {
  if (-not (Test-Path -LiteralPath (Join-Path $outFull $must))) { Write-Error "Falta en dist: $must"; exit 1 }
}

Write-Host "`nOK: $($files.Count) archivos copiados a $outFull. Sube SOLO el contenido de esa carpeta."
