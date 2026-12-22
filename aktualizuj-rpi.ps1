<#
  Menadzer Terenow - instalacja i aktualizacja na Raspberry Pi jednym poleceniem.

  Uruchomienie (z folderu projektu):
      .\aktualizuj-rpi.ps1
  albo dwuklik na aktualizuj-rpi.cmd

  Co robi:
    1. sprawdza polaczenie SSH z RPi (klucz, bez hasla),
    2. buduje backend (backend/dist) i frontend (frontend/build),
    3. pakuje projekt (bez node_modules, .env, bazy deweloperskiej i kopii),
    4. wysyla archiwum na RPi (scp),
    5. na RPi: kopia zapasowa bazy, zachowanie poprzedniej wersji
       (~/fieldmanager-src.prev), instalacja (deploy/install-rpi.sh:
       npm ci, migracje bazy, restart uslugi) - sudo zapyta o haslo RAZ,
    6. sprawdza, czy aplikacja i baza odpowiadaja (/api/v1/ready).

  Baza i backend/.env na RPi zostaja bez zmian. Pierwsze uruchomienie
  instaluje tez PostgreSQL i Node.js 22 (patrz deploy/install-rpi.sh).

  Parametry:
    -SkipBuild    nie buduj (uzyj istniejacych backend/dist i frontend/build)
    -NoInstall    test: build, pakowanie i wysylka, bez instalacji na RPi
    -RpiHost      adres RPi            (domyslnie 10.99.77.202)
    -RpiUser      uzytkownik na RPi    (domyslnie gozga)
    -KeyFile      klucz SSH            (domyslnie ~\.ssh\id_ed25519_rpi)
    -AppPort      port aplikacji       (domyslnie 5001; 5000 ma KONSERWACJA SAL)
    -Domain       adres publiczny; dopisywany do Caddy na RPi przy pierwszej
                  instalacji      (domyslnie terrains.ozgsoft.pl; "" = bez domeny, HTTP)
#>
[CmdletBinding()]
param(
    [switch]$SkipBuild,
    [switch]$NoInstall,
    [string]$RpiHost = "10.99.77.202",
    [string]$RpiUser = "gozga",
    [string]$KeyFile = "$env:USERPROFILE\.ssh\id_ed25519_rpi",
    [int]$AppPort = 5001,
    [ValidatePattern('^[a-z0-9.-]*$')]
    [string]$Domain = "terrains.ozgsoft.pl"
)

$ErrorActionPreference = "Stop"
$root     = $PSScriptRoot
$target   = "$RpiUser@$RpiHost"
$archive  = Join-Path $env:TEMP "fieldmanager-update.tgz"
$started  = Get-Date
$sshOpts  = @("-i", $KeyFile, "-o", "ConnectTimeout=10", "-o", "ServerAliveInterval=30")

function Write-Step([string]$text) {
    Write-Host ""
    Write-Host "==> $text" -ForegroundColor Cyan
}

function Stop-Update([string]$text) {
    Write-Host ""
    Write-Host "BLAD: $text" -ForegroundColor Red
    Write-Host "Aktualizacja przerwana. Aplikacja na RPi dziala w poprzedniej wersji," -ForegroundColor Red
    Write-Host "chyba ze blad wystapil w kroku instalacji na RPi (patrz komunikaty wyzej)." -ForegroundColor Red
    exit 1
}

function Assert-Exit([string]$what) {
    if ($LASTEXITCODE -ne 0) { Stop-Update "$what (kod $LASTEXITCODE)" }
}

# --- 0. Wymagania na PC -----------------------------------------------------
foreach ($cmd in @("ssh", "scp", "tar", "npm")) {
    if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) {
        Stop-Update "brak polecenia '$cmd' na tym komputerze"
    }
}
if (-not (Test-Path $KeyFile)) { Stop-Update "brak klucza SSH: $KeyFile" }

# --- 1. Polaczenie -----------------------------------------------------------
Write-Step "Polaczenie z $target"
$enabled = & ssh @sshOpts -o BatchMode=yes $target "systemctl is-enabled fieldmanager 2>/dev/null; true"
Assert-Exit "brak polaczenia SSH z $target"
$state = "$enabled".Trim()
$appDisabled = ($state -eq "disabled")
if ($appDisabled) {
    Write-Host "aplikacja jest WYLACZONA - po aktualizacji pozostanie wylaczona" -ForegroundColor Yellow
} elseif ($state -eq "enabled") {
    Write-Host "aplikacja: wlaczona"
} else {
    Write-Host "aplikacji jeszcze nie ma na RPi - pierwsza instalacja"
}

# --- 2. Budowanie -------------------------------------------------------------
$outputs = @{ "backend" = "dist\index.js"; "frontend" = "build\index.html" }
foreach ($part in @("backend", "frontend")) {
    $dir = Join-Path $root $part
    if ($SkipBuild) {
        Write-Step "${part}: pomijam budowanie (-SkipBuild)"
        if (-not (Test-Path (Join-Path $dir $outputs[$part]))) {
            Stop-Update "brak $part\$($outputs[$part]) - uruchom bez -SkipBuild"
        }
        continue
    }
    Push-Location $dir
    try {
        if (-not (Test-Path "node_modules")) {
            Write-Step "${part}: npm ci (pierwszy raz)"
            & npm ci --no-audit --no-fund
            Assert-Exit "npm ci w $part"
        }
        Write-Step "${part}: npm run build"
        & npm run build
        Assert-Exit "budowanie: $part"
    } finally {
        Pop-Location
    }
}

# --- 3. Archiwum -------------------------------------------------------------
Write-Step "Pakowanie projektu"
if (Test-Path $archive) { Remove-Item $archive -Force }
# tar z Windows (bsdtar); tar z Gita traktuje "D:" jako zdalny host.
$tarExe = Join-Path $env:SystemRoot "System32\tar.exe"
if (-not (Test-Path $tarExe)) { $tarExe = "tar" }
# Tylko potrzebne foldery: baza deweloperska, kopie i eksporty danych zostaja na PC.
& $tarExe -czf $archive `
    --exclude=node_modules --exclude=.env --exclude=.env.* `
    --exclude=migration-output --exclude=export --exclude=test-results `
    -C $root backend frontend deploy docs README.md
Assert-Exit "pakowanie projektu"
$sizeMb = [math]::Round((Get-Item $archive).Length / 1MB, 1)
Write-Host "archiwum: $sizeMb MB"

# --- 4. Wysylka --------------------------------------------------------------
Write-Step "Wysylanie na RPi"
& scp @sshOpts -q $archive "${target}:/tmp/fieldmanager-update.tgz"
Assert-Exit "wysylanie archiwum (scp)"

# --- 5. Instalacja na RPi ----------------------------------------------------
if ($NoInstall) {
    & ssh @sshOpts -o BatchMode=yes $target "rm -f /tmp/fieldmanager-update.tgz"
    Remove-Item $archive -Force -ErrorAction SilentlyContinue
    Write-Host ""
    Write-Host "Test zakonczony (-NoInstall): build, pakowanie i wysylka dzialaja." -ForegroundColor Green
    exit 0
}
Write-Step "Instalacja na RPi (sudo zapyta o haslo uzytkownika $RpiUser)"
# Bez cudzyslowow wewnatrz: PowerShell 5.1 psuje je w argumentach ssh.
# Pakiety apt tylko wtedy, gdy uslugi jeszcze nie ma (pierwsza instalacja).
$remote = 'set -e; ' +
    'if [ -x /usr/local/bin/fieldmanager-backup ]; then sudo /usr/local/bin/fieldmanager-backup; fi; ' +
    'if [ -f /etc/systemd/system/fieldmanager.service ]; then SKIP=1; else SKIP=0; fi; ' +
    'rm -rf ~/fieldmanager-src.prev; ' +
    'if [ -d ~/fieldmanager-src ]; then mv ~/fieldmanager-src ~/fieldmanager-src.prev; fi; ' +
    'mkdir ~/fieldmanager-src; ' +
    'tar -xzf /tmp/fieldmanager-update.tgz -C ~/fieldmanager-src; ' +
    'rm -f /tmp/fieldmanager-update.tgz; ' +
    'cd ~/fieldmanager-src; ' +
    "sudo env SKIP_APT=`$SKIP APP_PORT=$AppPort DOMAIN=$Domain bash deploy/install-rpi.sh"
& ssh @sshOpts -t $target $remote
Assert-Exit "instalacja na RPi"
Remove-Item $archive -Force -ErrorAction SilentlyContinue

# --- 6. Sprawdzenie ----------------------------------------------------------
if ($appDisabled) {
    Write-Host ""
    Write-Host "Aktualizacja zainstalowana. Aplikacja pozostaje WYLACZONA." -ForegroundColor Yellow
    Write-Host "Wlaczenie: ssh -t $target sudo systemctl enable --now fieldmanager"
    exit 0
}
Write-Step "Sprawdzanie aplikacji (port $AppPort)"
$check = 'for i in 1 2 3 4 5 6 7 8 9 10; do ' +
    "curl -fs -m 5 http://127.0.0.1:$AppPort/api/v1/ready && exit 0; sleep 3; done; exit 1"
& ssh @sshOpts -o BatchMode=yes $target $check
if ($LASTEXITCODE -ne 0) {
    Write-Host ""
    Write-Host "Aplikacja nie odpowiada po aktualizacji. Ostatnie logi:" -ForegroundColor Red
    & ssh @sshOpts -t $target "sudo journalctl -u fieldmanager -n 40 --no-pager"
    Write-Host ""
    Write-Host "Powrot do poprzedniej wersji:" -ForegroundColor Yellow
    Write-Host "  ssh -t $target `"cd ~/fieldmanager-src.prev && sudo env SKIP_APT=1 bash deploy/install-rpi.sh`""
    exit 1
}

$elapsed = [math]::Round(((Get-Date) - $started).TotalMinutes, 1)
Write-Host ""
Write-Host ""
$address = if ($Domain) { "https://$Domain" } else { "http://${RpiHost}:$AppPort" }
Write-Host "Gotowe ($elapsed min). $address" -ForegroundColor Green
Write-Host "W przegladarce odswiez strone: Ctrl+F5."
