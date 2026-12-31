# Instala o OC Stream como o usuário faria, abre com imagem e som de teste e confere.
$ErrorActionPreference = 'Stop'
$raiz = Split-Path $PSScriptRoot; $res = "$raiz\resultado"
New-Item $res -ItemType Directory -Force | Out-Null
$inst = Get-ChildItem "$raiz\saida\OC-Stream-Instalador-*.exe" | Select-Object -First 1
Start-Process $inst.FullName -ArgumentList '/S' -Wait
$exe = Get-ChildItem "$env:LOCALAPPDATA\Programs" -Recurse -Filter 'OC Stream.exe' | Select-Object -First 1
if (-not $exe) { throw 'Nao instalou.' }
$env:OC_TESTE = $res; $env:OC_TESTE_CAMERA = '53381'; $env:OC_TESTE_PAGINA = '53380'
$cam = Start-Process node -ArgumentList "`"$raiz\ferramentas\camera-falsa.js`"", '53381', '53380' -PassThru -WindowStyle Hidden
$p = Start-Process $exe.FullName -PassThru -RedirectStandardError "$res\erros.txt" -RedirectStandardOutput "$res\saida.txt"
if (-not $p.WaitForExit(120000)) { $p.Kill(); Copy-Item "$res\dados\motor.log" $res -ErrorAction SilentlyContinue; throw 'O programa nao terminou o teste.' }
Copy-Item "$res\dados\motor.log" $res -ErrorAction SilentlyContinue
Start-Sleep 2
Stop-Process $cam.Id -Force -ErrorAction SilentlyContinue
$sobrou = @(Get-Process motor -ErrorAction SilentlyContinue).Count
$r = Get-Content "$res\resultado.json" -Raw | ConvertFrom-Json
Get-Content "$res\resultado.json"
if ($sobrou) { throw 'O motor ficou aberto depois de fechar.' }
if ($r.erros.Count) { throw "Erros: $($r.erros -join '; ')" }
if ($r.motor.ev -ne 'pronto' -or $r.estado.camL -ne 1920) { throw 'O motor nao recebeu a imagem.' }
if ($r.camera.fase -ne 'ligada') { throw 'O controle da camera nao conectou.' }
if ($r.pagina.fase -ne 'aberta' -or $r.pagina.area.width -lt 400) { throw 'A pagina da camera nao abriu.' }
$c = Get-Content "$res\comandos-da-camera.txt" -Raw
if ($c -notmatch 'autoframing') { throw 'O gravador nao pegou o comando.' }
if ($c -match 'SEGREDO') { throw 'O gravador deixou passar uma senha.' }
if ($r.ia.modo -ne 'oc' -or $r.ia.rostos -ne 2 -or -not $r.ia.camera.single_person.pan_lock) { throw 'O acompanhamento nao ligou.' }
if ($r.previaFps[0] -lt 5 -or $r.previaFps[1] -lt 5) { throw 'A previa nao andou.' }
if (($r.niveis | Measure-Object -Maximum).Maximum -lt -50) { throw 'O som nao chegou.' }
