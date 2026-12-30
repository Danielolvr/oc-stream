# Instala o OC Stream como o usuário faria, abre com imagem e som de teste e confere.
$ErrorActionPreference = 'Stop'
$raiz = Split-Path $PSScriptRoot; $res = "$raiz\resultado"
New-Item $res -ItemType Directory -Force | Out-Null
$inst = Get-ChildItem "$raiz\saida\OC-Stream-Instalador-*.exe" | Select-Object -First 1
Start-Process $inst.FullName -ArgumentList '/S' -Wait
$exe = Get-ChildItem "$env:LOCALAPPDATA\Programs" -Recurse -Filter 'OC Stream.exe' | Select-Object -First 1
if (-not $exe) { throw 'Nao instalou.' }
$env:OC_TESTE = $res
$p = Start-Process $exe.FullName -PassThru -RedirectStandardError "$res\erros.txt" -RedirectStandardOutput "$res\saida.txt"
if (-not $p.WaitForExit(120000)) { $p.Kill(); Copy-Item "$res\dados\motor.log" $res -ErrorAction SilentlyContinue; throw 'O programa nao terminou o teste.' }
Copy-Item "$res\dados\motor.log" $res -ErrorAction SilentlyContinue
Start-Sleep 2
$sobrou = @(Get-Process motor -ErrorAction SilentlyContinue).Count
$r = Get-Content "$res\resultado.json" -Raw | ConvertFrom-Json
Get-Content "$res\resultado.json"
if ($sobrou) { throw 'O motor ficou aberto depois de fechar.' }
if ($r.erros.Count) { throw "Erros: $($r.erros -join '; ')" }
if ($r.motor.ev -ne 'pronto' -or $r.estado.camL -ne 1920) { throw 'O motor nao recebeu a imagem.' }
if ($r.previaFps[0] -lt 5 -or $r.previaFps[1] -lt 5) { throw 'A previa nao andou.' }
if (($r.niveis | Measure-Object -Maximum).Maximum -lt -50) { throw 'O som nao chegou.' }
