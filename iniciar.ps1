﻿# FileCity — instala o que falta, compila a interface e abre a janela.
#
# Roda de novo sem medo: cada passo checa antes de fazer. Se tudo já estiver no lugar, ele
# só abre o app.
#
#   powershell -ExecutionPolicy Bypass -File iniciar.ps1
#
# `-Rebuild` força recompilar a interface mesmo que `dist/` já exista.

param([switch]$Rebuild)

$ErrorActionPreference = 'Stop'
$raiz = Split-Path -Parent $MyInvocation.MyCommand.Path
$app  = Join-Path $raiz 'apps\desktop'
$host_ = Join-Path $app 'host'

function Passo($texto) { Write-Host "`n[ $texto ]" -ForegroundColor Cyan }
function Erro($texto)  { Write-Host "`n$texto" -ForegroundColor Red; exit 1 }

<#
Roda um executável e devolve só o código de saída.

Existe por causa de uma armadilha do PowerShell 5.1: redirecionar a saída de erro de um
programa nativo (`2>$null`) faz cada linha virar um ErrorRecord, e com
`$ErrorActionPreference = 'Stop'` isso ABORTA o script — mesmo quando o programa terminou
normalmente. A primeira versão deste arquivo morria exatamente aí, ao checar se o `flask`
estava instalado.
#>
function Rodar($exe, $argumentos) {
    $anterior = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        & $exe @argumentos 2>&1 | Out-Null
        return $LASTEXITCODE
    } finally { $ErrorActionPreference = $anterior }
}

# ── 1. Python ────────────────────────────────────────────────────────────────
Passo 'Procurando o Python'

$candidatos = @()
foreach ($nome in @('python', 'python3')) {
    $candidatos += (Get-Command $nome -All -ErrorAction SilentlyContinue | ForEach-Object { $_.Source })
}
# O lançador `py` conhece todas as instalações, inclusive as que não estão no PATH.
if (Get-Command py -ErrorAction SilentlyContinue) {
    $candidatos += (& py -0p 2>&1 | ForEach-Object {
        if ($_ -match '([A-Za-z]:\\[^\s].*python\.exe)') { $Matches[1] }
    })
}

$py = $null; $versao = $null; $melhor = -1
foreach ($caminho in ($candidatos | Where-Object { $_ } | Select-Object -Unique)) {
    if (-not (Test-Path $caminho)) { continue }
    # O alias da Microsoft Store existe, tem 0 byte e só abre a loja. Parece Python e não é.
    if ($caminho -like '*WindowsApps*' -and (Get-Item $caminho).Length -eq 0) { continue }

    $v = $null
    $anterior = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
    try { $v = & $caminho -c "import sys; print(f'{sys.version_info.major}.{sys.version_info.minor}')" 2>&1 }
    finally { $ErrorActionPreference = $anterior }
    if ($v -isnot [string] -or $v -notmatch '^\d+\.\d+$') { continue }

    # Prefere quem JÁ tem as dependências: numa máquina com dois Pythons instalados, escolher
    # o primeiro do PATH significava reinstalar tudo no que não é usado — foi o que aconteceu
    # aqui, com o 3.10 na frente e o 3.12 sendo o que já tinha o flask.
    $pronto = (Rodar $caminho @('-c', 'import flask, webview')) -eq 0
    $nota = [double]$v + $(if ($pronto) { 1000 } else { 0 })
    if ($nota -gt $melhor) { $melhor = $nota; $py = $caminho; $versao = $v }
}

if (-not $py) {
    Erro @'
Python nao encontrado.

Instale em https://python.org/downloads (3.10 ou mais novo) e marque
"Add python.exe to PATH" na primeira tela do instalador.
'@
}
Write-Host "  $py ($versao)"

# ── 2. Dependências do host ──────────────────────────────────────────────────
Passo 'Conferindo flask e pywebview'
if ((Rodar $py @('-c', 'import flask, webview')) -ne 0) {
    Write-Host '  faltando - instalando'
    & $py -m pip install --disable-pip-version-check -q -r (Join-Path $host_ 'requirements.txt')
    if ((Rodar $py @('-c', 'import flask, webview')) -ne 0) {
        Erro 'A instalacao falhou. Rode `pip install flask pywebview` e veja o erro.'
    }
}
Write-Host '  ok'

# ── 3. Interface ─────────────────────────────────────────────────────────────
$dist = Join-Path $app 'dist\index.html'
if ($Rebuild -or -not (Test-Path $dist)) {
    Passo 'Compilando a interface'
    if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
        Erro 'Node.js não encontrado. Instale em https://nodejs.org (versão 20 ou mais nova).'
    }
    Push-Location $app
    try {
        if (-not (Test-Path (Join-Path $app 'node_modules'))) {
            Write-Host '  baixando dependências (demora na primeira vez)'
            npm install
            if ($LASTEXITCODE -ne 0) { Erro '`npm install` falhou.' }
        }
        npm run build
        if ($LASTEXITCODE -ne 0) { Erro '`npm run build` falhou.' }
    } finally { Pop-Location }
} else {
    Write-Host "`n[ Interface já compilada — use -Rebuild para refazer ]"
}

# ── 4. Abrir ─────────────────────────────────────────────────────────────────
Passo 'Abrindo o FileCity'
# `pythonw` quando existir: abre a janela sem um console preto atrás dela.
$pyw = Join-Path (Split-Path $py) 'pythonw.exe'
$exe = if (Test-Path $pyw) { $pyw } else { $py }
Start-Process -FilePath $exe -ArgumentList 'desktop.py' -WorkingDirectory $host_
Write-Host '  a janela abre em alguns segundos'
