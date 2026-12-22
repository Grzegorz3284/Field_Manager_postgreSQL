<#
  Menadzer Terenow - uruchomienie na tym komputerze (Windows) jednym poleceniem.

      dwuklik na uruchom-lokalnie.cmd     start
      dwuklik na zatrzymaj-lokalnie.cmd   stop

  Co robi:
    1. instaluje brakujace zaleznosci npm i tworzy backend\.env (gdy go nie ma),
    2. uruchamia lokalna baze PostgreSQL (folder .pgdata, port 5440);
       za pierwszym razem tworzy ja i wypelnia przykladowymi danymi,
    3. wykonuje nowe migracje,
    4. otwiera okna backendu i frontendu oraz strone http://localhost:5173.

  Baza na Raspberry Pi nie jest uzywana ani zmieniana.

  Parametry:
    -Stop         zatrzymaj backend, frontend i baze (dane zostaja)
    -NoBrowser    nie otwieraj przegladarki
#>
[CmdletBinding()]
param(
    [switch]$Stop,
    [switch]$NoBrowser
)

$ErrorActionPreference = "Stop"
$root     = $PSScriptRoot
$backend  = Join-Path $root "backend"
$frontend = Join-Path $root "frontend"
$pgBin    = if ($env:PG_BIN) { $env:PG_BIN } else { "C:\Program Files\PostgreSQL\19\bin" }
$url      = "http://localhost:5173"
$titles   = @{ backend = "Menadzer Terenow - backend"; frontend = "Menadzer Terenow - frontend" }

function Write-Step([string]$text) {
    Write-Host ""
    Write-Host "==> $text" -ForegroundColor Cyan
}

function Stop-Script([string]$text) {
    Write-Host ""
    Write-Host "BLAD: $text" -ForegroundColor Red
    exit 1
}

function Assert-Exit([string]$what) {
    if ($LASTEXITCODE -ne 0) { Stop-Script "$what (kod $LASTEXITCODE)" }
}

# Okna otwarte przez ten skrypt (po tytule w poleceniu cmd).
function Get-AppWindow([string]$part) {
    Get-CimInstance Win32_Process -Filter "Name='cmd.exe'" |
        Where-Object { $_.CommandLine -like "*title $($titles[$part])*" }
}

function Test-Port([int]$port) {
    [bool](Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue)
}

function Test-Url([string]$address) {
    try {
        $null = Invoke-WebRequest $address -UseBasicParsing -TimeoutSec 3
        return $true
    } catch { return $false }
}

function Test-Database {
    & (Join-Path $pgBin "pg_isready.exe") -q -h localhost -p 5440
    return ($LASTEXITCODE -eq 0)
}

function Wait-Until([scriptblock]$check, [int]$seconds) {
    $end = (Get-Date).AddSeconds($seconds)
    while ((Get-Date) -lt $end) {
        if (& $check) { return $true }
        Start-Sleep -Milliseconds 700
    }
    return $false
}

foreach ($cmd in @("node", "npm")) {
    if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) { Stop-Script "brak '$cmd' - zainstaluj Node.js 22" }
}
if (-not (Test-Path (Join-Path $pgBin "pg_ctl.exe"))) {
    Stop-Script "brak PostgreSQL w $pgBin (inny folder: ustaw zmienna PG_BIN)"
}

# --- Zatrzymanie --------------------------------------------------------------
if ($Stop) {
    foreach ($part in @("frontend", "backend")) {
        foreach ($w in @(Get-AppWindow $part)) {
            Write-Step "Zatrzymuje: $part"
            & taskkill.exe /PID $w.ProcessId /T /F | Out-Null
        }
    }
    if (Test-Database) {
        Write-Step "Zatrzymuje baze"
        & node (Join-Path $backend "scripts\devdb.mjs") stop
        Assert-Exit "zatrzymanie bazy"
    }
    Write-Host ""
    Write-Host "Zatrzymane. Dane w bazie zostaly." -ForegroundColor Green
    exit 0
}

# --- 1. Zaleznosci i .env -------------------------------------------------------
foreach ($dir in @($backend, $frontend)) {
    if (-not (Test-Path (Join-Path $dir "node_modules"))) {
        Write-Step "npm ci: $(Split-Path $dir -Leaf) (pierwszy raz)"
        Push-Location $dir
        try { & npm ci --no-audit --no-fund } finally { Pop-Location }
        Assert-Exit "npm ci"
    }
}
$envFile = Join-Path $backend ".env"
if (-not (Test-Path $envFile)) {
    Write-Step "Tworze backend\.env z .env.example"
    Copy-Item (Join-Path $backend ".env.example") $envFile
}

# --- 2. Baza --------------------------------------------------------------------
if (Test-Database) {
    Write-Step "Baza: juz dziala"
} else {
    Write-Step "Baza: uruchamiam (za pierwszym razem moze potrwac minute)"
    # Osobne ukryte okno: zamkniecie tego okna albo Ctrl+C nie zatrzyma bazy.
    Start-Process node -ArgumentList "scripts\devdb.mjs", "start" -WorkingDirectory $backend -WindowStyle Hidden
    if (-not (Wait-Until { Test-Database } 90)) {
        Stop-Script "baza nie wystartowala - sprawdz .pgdata\server.log"
    }
}
$exists = & (Join-Path $pgBin "psql.exe") -h localhost -p 5440 -U postgres -tAc "SELECT count(*) FROM pg_database WHERE datname IN ('fieldmanager','fieldmanager_test')"
Assert-Exit "polaczenie z baza"

Push-Location $backend
try {
    if ("$exists".Trim() -ne "2") {
        Write-Step "Baza: tworze role i bazy"
        & npm run --silent db:setup
        Assert-Exit "tworzenie bazy"
    }
    Write-Step "Migracje i dane przykladowe (tylko do pustej bazy)"
    & npm run --silent migrate
    Assert-Exit "migracje"
    & npm run --silent seed
    Assert-Exit "dane przykladowe"
} finally { Pop-Location }

# --- 3. Backend i frontend --------------------------------------------------------
$parts = @(
    @{ Name = "backend";  Dir = $backend;  Port = 5000; Url = "http://localhost:5000/api/v1/ready" },
    @{ Name = "frontend"; Dir = $frontend; Port = 5173; Url = $url }
)
foreach ($p in $parts) {
    if (@(Get-AppWindow $p.Name).Count -gt 0) {
        Write-Step "$($p.Name): juz dziala"
    } else {
        if (Test-Port $p.Port) {
            Stop-Script "port $($p.Port) zajmuje inny program (np. KONSERWACJA SAL) - zamknij go i sprobuj ponownie"
        }
        Write-Step "$($p.Name): uruchamiam w osobnym oknie"
        Start-Process cmd.exe -ArgumentList "/k title $($titles[$p.Name]) & npm run dev" -WorkingDirectory $p.Dir -WindowStyle Minimized
    }
    $address = $p.Url
    if (-not (Wait-Until { Test-Url $address } 60)) {
        Stop-Script "$($p.Name) nie odpowiada - zobacz komunikaty w oknie '$($titles[$p.Name])'"
    }
}

if (-not $NoBrowser) { Start-Process $url }

Write-Host ""
Write-Host "Gotowe: $url" -ForegroundColor Green
Write-Host "Login: root (albo admin, pomocnik, jan); haslo: SEED_PASSWORD z backend\.env"
Write-Host "Zatrzymanie: zatrzymaj-lokalnie.cmd"
