# Monta o motor: baixa o OBS oficial, compila motor.cpp contra a libobs e
# junta só os arquivos que o OC Stream usa em motor/pronto.
$ErrorActionPreference = 'Stop'
$versao = '33.0.3'
$raiz = Split-Path $PSScriptRoot
$tmp = "$raiz\motor\tmp"; $fora = "$raiz\motor\pronto"
Remove-Item $tmp, $fora -Recurse -Force -ErrorAction SilentlyContinue
New-Item $tmp -ItemType Directory | Out-Null

$rel = gh api "repos/obsproject/obs-studio/releases/tags/$versao" | ConvertFrom-Json
$arq = $rel.assets | Where-Object { $_.name -match 'Windows-x64\.zip$' } | Select-Object -First 1
if (-not $arq) { throw "Nao achei o zip do OBS: $($rel.assets.name -join ', ')" }
gh release download $versao -R obsproject/obs-studio -p $arq.name -D $tmp
$soma = 'sha256:' + (Get-FileHash "$tmp\$($arq.name)" -Algorithm SHA256).Hash.ToLower()
if ($arq.digest -and $arq.digest -ne $soma) { throw 'O zip do OBS veio diferente do original.' }
Expand-Archive "$tmp\$($arq.name)" "$tmp\obs"
git clone -q --depth 1 --branch $versao https://github.com/obsproject/obs-studio.git "$tmp\fonte"

$bin = Get-ChildItem "$tmp\obs" -Recurse -Filter obs.dll | Select-Object -First 1
$obs = $bin.Directory.Parent.Parent.FullName
New-Item "$fora\bin\64bit", "$fora\data", "$fora\core" -ItemType Directory | Out-Null
Get-ChildItem "$obs\bin\64bit\*" -Include *.dll | Where-Object { $_.Name -notmatch '^(Qt|obs-frontend|obs-scripting|lua|python)' } | Copy-Item -Destination "$fora\bin\64bit"
Copy-Item "$obs\data\libobs" "$fora\data" -Recurse
# Desde o OBS 33 cada modulo vem em core\<nome>, com os dados junto.
foreach ($p in 'image-source', 'win-dshow', 'win-wasapi', 'win-capture', 'obs-text', 'obs-transitions') {
  if (-not (Test-Path "$obs\core\$p\$p.dll")) {
    Get-ChildItem $obs -Recurse -Depth 2 | Select-Object -ExpandProperty FullName | Out-Host
    throw "Modulo $p nao encontrado no OBS"
  }
  Copy-Item "$obs\core\$p" "$fora\core" -Recurse
}

# A obs.dll vem sem a biblioteca de ligação: gera uma a partir das funções dela.
$vs = & "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe" -latest -products * -property installationPath
$linhas = @('@echo off', "call `"$vs\VC\Auxiliary\Build\vcvars64.bat`" >nul", "cd /d `"$tmp`"")
$linhas += "dumpbin /nologo /exports `"$($bin.FullName)`" > exports.txt"
$linhas | Set-Content "$tmp\a.cmd" -Encoding ascii
cmd /c "$tmp\a.cmd"; if ($LASTEXITCODE) { throw 'dumpbin falhou' }
$nomes = Get-Content "$tmp\exports.txt" | ForEach-Object { if ($_ -match '^\s+\d+\s+[0-9A-F]+\s+[0-9A-F]{8}\s+(\S+)') { $Matches[1] } }
if ($nomes.Count -lt 500) { throw "Poucas funcoes na obs.dll: $($nomes.Count)" }
@('LIBRARY obs', 'EXPORTS') + $nomes | Set-Content "$tmp\obs.def" -Encoding ascii
$linhas = $linhas[0..2]
$linhas += 'lib /nologo /def:obs.def /machine:x64 /out:obs.lib || exit /b 1'
$linhas += "cl /nologo /std:c++20 /utf-8 /EHsc /O2 /MT /W3 /I`"$raiz\motor`" /I`"$tmp\fonte\libobs`" `"$raiz\motor\motor.cpp`" /Fe`"$fora\bin\64bit\motor.exe`" /link obs.lib ole32.lib user32.lib || exit /b 1"
$linhas | Set-Content "$tmp\b.cmd" -Encoding ascii
cmd /c "$tmp\b.cmd"; if ($LASTEXITCODE) { throw 'A compilacao do motor falhou' }
Copy-Item "$raiz\LICENSE" "$fora\LICENSE-OBS.txt"
'{0:N0} MB' -f ((Get-ChildItem $fora -Recurse | Measure-Object Length -Sum).Sum / 1MB)
