# Monta uma versão 99.0.0 de mentira, serve em 127.0.0.1 e confere se o
# programa instalado troca a si mesmo por ela.
$ErrorActionPreference = 'Stop'
$raiz = Split-Path $PSScriptRoot; $res = "$raiz\resultado\atualizacao"; $feed = "$raiz\motor\tmp-feed"
New-Item $res, $feed -ItemType Directory -Force | Out-Null
npx electron-builder --win nsis --x64 --publish never "-c.extraMetadata.version=99.0.0" "-c.directories.output=$feed" | Out-Null
if ($LASTEXITCODE) { throw 'Nao montou a versao de teste.' }
$srv = Start-Process python -ArgumentList '-m', 'http.server', '8765', '--bind', '127.0.0.1', '-d', "`"$feed`"" -PassThru -WindowStyle Hidden
$ok = $false
for ($i = 0; $i -lt 30 -and -not $ok; $i++) {
  try { $ok = (Invoke-WebRequest 'http://127.0.0.1:8765/latest.yml' -TimeoutSec 2).StatusCode -eq 200 } catch { Start-Sleep 1 }
}
if (-not $ok) { Get-ChildItem $feed | Out-Host; throw 'O servidor de teste nao ligou.' }
$exe = (Get-ChildItem "$env:LOCALAPPDATA\Programs" -Recurse -Filter 'OC Stream.exe' | Select-Object -First 1).FullName
$antes = (Get-Item $exe).VersionInfo.ProductVersion
$env:OC_TESTE = $res; $env:OC_TESTE_FEED = 'http://127.0.0.1:8765/'
Start-Process $exe -RedirectStandardError "$raiz\resultado\atualizacao-erros.txt" -RedirectStandardOutput "$raiz\resultado\atualizacao-saida.txt"
$depois = $antes
for ($i = 0; $i -lt 90 -and $depois -notmatch '^99\.'; $i++) {
  Start-Sleep 2
  if (Test-Path $exe) { $depois = (Get-Item $exe).VersionInfo.ProductVersion }
}
Start-Sleep 12
$vivo = @(Get-Process 'OC Stream' -ErrorAction SilentlyContinue).Count
$motor = @(Get-Process motor -ErrorAction SilentlyContinue).Count
"Antes $antes, depois $depois, programa aberto: $vivo, motor: $motor"
Get-Process 'OC Stream', motor -ErrorAction SilentlyContinue | Stop-Process -Force
Stop-Process $srv.Id -Force
if ($depois -notmatch '^99\.') { Get-Content "$raiz\resultado\atualizacao-erros.txt"; throw 'Nao atualizou.' }
if (-not $vivo -or -not $motor) { throw 'Atualizou, mas nao voltou a abrir.' }
