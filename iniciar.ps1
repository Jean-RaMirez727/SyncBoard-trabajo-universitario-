# =====================================================================
#  SyncBoard - Verificador de requisitos y lanzador (Windows)
#  Se ejecuta con doble clic en INICIAR.bat
#
#  Pasos:
#    1. Verifica Node.js (>= 20)       -> si falta, lo instala con winget
#    2. Verifica dependencias (npm)    -> si faltan, ejecuta npm install
#    3. Verifica cloudflared (túnel)   -> si falta, lo instala con winget
#    4. Pregunta el modo (internet / Wi-Fi / solo esta PC)
#    5. Inicia el servidor y abre el navegador
#  Compatible con Windows PowerShell 5.1 (el que trae Windows 10/11).
# =====================================================================

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8   # para que se vean bien las tildes
Set-Location -Path $PSScriptRoot                           # trabajar siempre en la carpeta del proyecto

$NODE_MIN = 20

function Ok($msg)    { Write-Host "  [OK]    $msg" -ForegroundColor Green }
function Falta($msg) { Write-Host "  [FALTA] $msg" -ForegroundColor Yellow }
function Error2($msg){ Write-Host "  [ERROR] $msg" -ForegroundColor Red }
function Info($msg)  { Write-Host "          $msg" -ForegroundColor Gray }
function Titulo($msg){ Write-Host ""; Write-Host "== $msg ==" -ForegroundColor Cyan }

# Tras instalar un programa, esta ventana no "ve" el nuevo PATH: se recarga desde el registro de Windows.
# (PATH = lista de carpetas donde Windows busca los programas cuando escribes su nombre)
function Recargar-Path {
    $maquina = [Environment]::GetEnvironmentVariable('Path', 'Machine')
    $usuario = [Environment]::GetEnvironmentVariable('Path', 'User')
    $extra = @("$env:ProgramFiles\nodejs", "${env:ProgramFiles(x86)}\cloudflared", "$env:ProgramFiles\cloudflared",
               "$env:LOCALAPPDATA\Microsoft\WinGet\Links")
    $env:Path = (@($maquina, $usuario) + $extra) -join ';'
}

function Existe($comando) { return [bool](Get-Command $comando -ErrorAction SilentlyContinue) }

function Instalar-Con-Winget($id, $nombre) {
    if (-not (Existe 'winget')) {
        Error2 "No se encontró 'winget' (instalador de Windows) para instalar $nombre automáticamente."
        return $false
    }
    Info "Instalando $nombre con winget... (puede tardar unos minutos y pedir permiso de administrador)"
    winget install --id $id -e --silent --accept-source-agreements --accept-package-agreements | Out-Host
    Recargar-Path
    return $true
}

function Salir($codigo) {
    Write-Host ""
    exit $codigo
}

Write-Host ""
Write-Host "  === SyncBoard - lanzador ===" -ForegroundColor Cyan
Write-Host "  Carpeta: $PSScriptRoot" -ForegroundColor DarkGray

if (-not (Test-Path 'package.json')) {
    Error2 "No se encontró package.json. Coloca INICIAR.bat e iniciar.ps1 en la carpeta principal del proyecto."
    Salir 1
}

# ---------------------------------------------------------------- 1. Node.js
Titulo "1/3  Node.js (motor que ejecuta el servidor)"
Recargar-Path

function Version-Node {
    if (-not (Existe 'node')) { return 0 }
    $v = (& node -v) -replace '^v', ''          # "v22.11.0" -> "22.11.0"
    return [int]($v.Split('.')[0])
}

$major = Version-Node
if ($major -ge $NODE_MIN) {
    Ok "Node.js $(& node -v) instalado"
} else {
    if ($major -eq 0) { Falta "Node.js no está instalado" } else { Falta "Node.js v$major es muy antiguo (se necesita $NODE_MIN o superior)" }
    if (Instalar-Con-Winget 'OpenJS.NodeJS.LTS' 'Node.js LTS') { $major = Version-Node }
    if ($major -ge $NODE_MIN) {
        Ok "Node.js $(& node -v) instalado correctamente"
    } else {
        Error2 "No se pudo instalar Node.js automáticamente."
        Info  "Descárgalo manualmente (versión LTS), instálalo y vuelve a abrir INICIAR.bat."
        Start-Process 'https://nodejs.org/es/download'
        Salir 1
    }
}

# ---------------------------------------------------------------- 2. Dependencias del proyecto
Titulo "2/3  Dependencias del proyecto (ws, rxjs)"
$faltanDeps = -not ((Test-Path 'node_modules\ws') -and (Test-Path 'node_modules\rxjs'))
if ($faltanDeps) {
    Falta "Dependencias no instaladas"
    Info  "Ejecutando npm install..."
    & npm.cmd install --no-audit --no-fund | Out-Host
    if ($LASTEXITCODE -ne 0) {
        Error2 "npm install falló. Revisa tu conexión a internet y vuelve a intentarlo."
        Salir 1
    }
    Ok "Dependencias instaladas"
} else {
    Ok "Dependencias ya instaladas"
}

# ---------------------------------------------------------------- 3. cloudflared
Titulo "3/3  cloudflared (crea el enlace público para compartir)"
$hayTunel = Existe 'cloudflared'
if ($hayTunel) {
    Ok "cloudflared instalado"
} else {
    Falta "cloudflared no está instalado"
    if (Instalar-Con-Winget 'Cloudflare.cloudflared' 'cloudflared') { $hayTunel = Existe 'cloudflared' }
    if ($hayTunel) {
        Ok "cloudflared instalado correctamente"
    } else {
        Error2 "No se pudo instalar cloudflared. El modo 'Internet' no estará disponible."
        Info  "Puedes usar el modo 'Red Wi-Fi' o instalarlo luego con: winget install --id Cloudflare.cloudflared"
    }
}

# ---------------------------------------------------------------- 4. Modo de uso
Titulo "¿Cómo quieres compartir SyncBoard?"
Write-Host "  [1] Internet  - cualquier persona, desde cualquier red (recomendado)"
Write-Host "  [2] Red Wi-Fi - solo quienes estén conectados a tu misma red"
Write-Host "  [3] Solo esta PC - para probar tú solo"
Write-Host "  (En cualquier modo puedes activar el enlace público después con el botón «Permitir compartir» de la página.)" -ForegroundColor DarkGray
$opcion = Read-Host "  Elige 1, 2 o 3 (Enter = 1)"
if ([string]::IsNullOrWhiteSpace($opcion)) { $opcion = '1' }
if ($opcion -eq '1' -and -not $hayTunel) {
    Falta "cloudflared no está disponible: se usará el modo Red Wi-Fi."
    $opcion = '2'
}

# Puerto libre: si el 3000 está ocupado (por ejemplo, otra copia abierta), se prueba el siguiente.
$puerto = 3000
while (Get-NetTCPConnection -LocalPort $puerto -State Listen -ErrorAction SilentlyContinue) {
    Info "El puerto $puerto está ocupado; probando el $($puerto + 1)..."
    $puerto++
}
$env:PORT = "$puerto"

$argumentos = @('server/index.js')
switch ($opcion) {
    '1' { $env:HOST = '127.0.0.1'; $argumentos += '--tunnel' }
    '2' {
        $env:HOST = '0.0.0.0'
        Info "Si Windows pregunta por el Firewall, marca 'Redes privadas' y pulsa 'Permitir acceso'."
    }
    default { $env:HOST = '127.0.0.1' }
}

# ---------------------------------------------------------------- 5. Iniciar
$url = "http://localhost:$puerto"
Titulo "Iniciando SyncBoard en $url"
Info "El navegador se abrirá solo. El enlace para invitar aparece en la barra 'Invita a otros a esta sala'."
if ($opcion -eq '1') { Info "El enlace público tarda unos segundos en aparecer; espera a ver 'ENLACE PÚBLICO' aquí abajo." }
Info "Para DETENER el servidor: cierra esta ventana o pulsa Ctrl + C."
Write-Host ""

# Tarea en segundo plano: espera a que el servidor responda y entonces abre el navegador.
$null = Start-Job -ArgumentList $url -ScriptBlock {
    param($u)
    for ($i = 0; $i -lt 60; $i++) {
        try {
            $null = Invoke-WebRequest -Uri ($u.Replace("localhost", "127.0.0.1") + "/healthz") -UseBasicParsing -TimeoutSec 1
            Start-Process $u
            return
        } catch { Start-Sleep -Milliseconds 500 }
    }
}

# El servidor se ejecuta en esta misma ventana para que veas sus mensajes (incluido el enlace público).
& node @argumentos
