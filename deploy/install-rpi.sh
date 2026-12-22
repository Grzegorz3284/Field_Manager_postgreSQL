#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# Menadżer Terenów - instalacja na Raspberry Pi
# (Raspberry Pi OS Bookworm / Debian 12 lub nowszy, zalecany 64-bit).
#
# Uruchom z folderu projektu skopiowanego na Pi:
#   sudo bash deploy/install-rpi.sh                    (backend na porcie 5001)
#   sudo env WITH_NGINX=1 SERVER_NAME=tereny.local bash deploy/install-rpi.sh
#   sudo env SKIP_APT=1 bash deploy/install-rpi.sh     (aktualizacja bez apt)
#
# Zmienne (działają przy PIERWSZEJ instalacji, potem decyduje backend/.env):
#   APP_PORT=5001   port backendu (5000 zajmuje KONSERWACJA SAL)
#   DOMAIN=nazwa    adres publiczny obsługiwany przez Caddy na tym Pi: dopisuje
#                   go do /etc/caddy/Caddyfile (jeżeli go tam nie ma), HTTPS=1
#   HTTPS=1         użytkownicy wchodzą po https:// przez proxy na tym Pi
#                   (nginx z certyfikatem, tunel); backend słucha wtedy
#                   tylko na 127.0.0.1, a cookie sesji jest "Secure"
#
# Co robi (można uruchamiać ponownie - aktualizacja zachowuje .env i dane):
#   1. instaluje PostgreSQL; Node.js 22 do /opt/fieldmanager-node, jeżeli
#      systemowy jest starszy (systemowego nie zmienia - mogą go używać
#      inne aplikacje),
#   2. tworzy użytkownika "fieldmanager" i /opt/fieldmanager,
#   3. tworzy role i bazę (losowe hasła) oraz backend/.env,
#   4. instaluje backend i frontend (używa backend/dist i frontend/build
#      zbudowanych na PC; gdy ich brak - buduje na Pi),
#   5. wykonuje migracje i uruchamia usługę systemd "fieldmanager".
# ---------------------------------------------------------------------------

set -euo pipefail

if [ "$(id -u)" -ne 0 ]; then
  echo "Uruchom jako root: sudo bash deploy/install-rpi.sh" >&2
  exit 1
fi

SRC_DIR="$(cd "$(dirname "$0")/.." && pwd)"
APP_DIR=/opt/fieldmanager
NODE_DIR=/opt/fieldmanager-node
APP_USER=fieldmanager
APP_PORT="${APP_PORT:-5001}"
WITH_NGINX="${WITH_NGINX:-0}"
SERVER_NAME="${SERVER_NAME:-}"
DOMAIN="${DOMAIN:-}"
HTTPS="${HTTPS:-0}"
if [ -n "$DOMAIN" ]; then HTTPS=1; fi
CADDYFILE=/etc/caddy/Caddyfile
ENV_FILE="$APP_DIR/backend/.env"

if [ "$WITH_NGINX" = "1" ] && [ -z "$SERVER_NAME" ]; then
  echo "WITH_NGINX=1 wymaga SERVER_NAME, np. SERVER_NAME=tereny.local" >&2
  exit 1
fi

if [ -n "$DOMAIN" ]; then
  if ! [[ "$DOMAIN" =~ ^[a-z0-9.-]+$ ]]; then echo "Nieprawidłowa nazwa DOMAIN: $DOMAIN" >&2; exit 1; fi
  if [ ! -f "$CADDYFILE" ]; then echo "DOMAIN wymaga działającego Caddy ($CADDYFILE)" >&2; exit 1; fi
fi

if [ "${SKIP_APT:-0}" = "1" ]; then
  echo "==> Pakiety systemowe: pominięte (SKIP_APT=1)"
else
  # Tylko brakujące: zainstalowanych nie aktualizujemy (używają ich inne aplikacje).
  MISSING=()
  PACKAGES=(postgresql rsync curl xz-utils ca-certificates)
  if [ "$WITH_NGINX" = "1" ]; then PACKAGES+=(nginx); fi
  for p in "${PACKAGES[@]}"; do
    dpkg-query -W -f='${Status}' "$p" 2>/dev/null | grep -q "ok installed" || MISSING+=("$p")
  done
  if [ "${#MISSING[@]}" -gt 0 ]; then
    echo "==> Pakiety systemowe: ${MISSING[*]}"
    apt-get update
    apt-get install -y "${MISSING[@]}"
  else
    echo "==> Pakiety systemowe: wszystkie są"
  fi
fi

# --- Node.js >= 22.12 -------------------------------------------------------
node_ok() {
  "$1" -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=12)?0:1)' 2>/dev/null
}

if [ -x "$NODE_DIR/bin/node" ] && node_ok "$NODE_DIR/bin/node"; then
  echo "==> Node.js: $("$NODE_DIR/bin/node" -v)"
elif command -v node >/dev/null && command -v npm >/dev/null && node_ok "$(command -v node)"; then
  echo "==> Node.js: systemowy $(node -v)"
  mkdir -p "$NODE_DIR/bin"
  ln -sf "$(command -v node)" "$NODE_DIR/bin/node"
else
  case "$(dpkg --print-architecture)" in
    arm64) NODE_ARCH=arm64 ;;
    armhf) NODE_ARCH=armv7l ;;
    amd64) NODE_ARCH=x64 ;;
    *) echo "Nieobsługiwana architektura: $(dpkg --print-architecture)" >&2; exit 1 ;;
  esac
  echo "==> Node.js 22 ($NODE_ARCH) z nodejs.org do $NODE_DIR"
  NODE_URL=https://nodejs.org/dist/latest-v22.x
  NODE_TMP="$(mktemp -d)"
  curl -fsSL "$NODE_URL/SHASUMS256.txt" -o "$NODE_TMP/SHASUMS256.txt"
  NODE_FILE="$(awk '{print $2}' "$NODE_TMP/SHASUMS256.txt" | grep -E "^node-v22[0-9.]*-linux-$NODE_ARCH\.tar\.xz$")"
  curl -fL --progress-bar "$NODE_URL/$NODE_FILE" -o "$NODE_TMP/$NODE_FILE"
  (cd "$NODE_TMP" && grep " $NODE_FILE\$" SHASUMS256.txt | sha256sum -c -)
  rm -rf "$NODE_DIR"
  mkdir -p "$NODE_DIR"
  tar -xJf "$NODE_TMP/$NODE_FILE" -C "$NODE_DIR" --strip-components=1 --no-same-owner
  rm -rf "$NODE_TMP"
fi
export PATH="$NODE_DIR/bin:$PATH"

echo "==> Użytkownik i katalogi"
id "$APP_USER" >/dev/null 2>&1 || useradd --system --home "$APP_DIR" --shell /usr/sbin/nologin "$APP_USER"
mkdir -p "$APP_DIR"

echo "==> Kopiowanie aplikacji do $APP_DIR"
rsync -a --delete \
  --exclude node_modules --exclude '.env' --exclude '.git' \
  --exclude '/.pgdata' --exclude '/backups' --exclude '/mapy' \
  "$SRC_DIR/" "$APP_DIR/"
# Mapy tylko dodajemy; nowszych (wgranych przez stronę na Pi) nie nadpisujemy.
mkdir -p "$APP_DIR/mapy"
if [ -d "$SRC_DIR/mapy" ]; then rsync -a --update "$SRC_DIR/mapy/" "$APP_DIR/mapy/"; fi

# --- Baza i .env ------------------------------------------------------------
if [ ! -f "$ENV_FILE" ]; then
  echo "==> Baza danych i plik .env (pierwsza instalacja)"
  random_password() { node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"; }
  OWNER_PASSWORD="$(random_password)"
  APP_PASSWORD="$(random_password)"

  (cd /tmp && sudo -u postgres psql -v owner_password="$OWNER_PASSWORD" -v app_password="$APP_PASSWORD" \
    -f - < "$APP_DIR/backend/db/create_database.sql")
  DB_PORT="$(cd /tmp && sudo -u postgres psql -tAc 'SHOW port')"

  HOST_VALUE=0.0.0.0
  PROXY_VALUE=
  COOKIE_VALUE=false
  if [ "$WITH_NGINX" = "1" ] || [ "$HTTPS" = "1" ]; then
    HOST_VALUE=127.0.0.1
    PROXY_VALUE=1
  fi
  if [ "$HTTPS" = "1" ]; then COOKIE_VALUE=true; fi

  (umask 077; cat > "$ENV_FILE.new" <<ENV
# Utworzone przez deploy/install-rpi.sh, $(date +%Y-%m-%d). Opis: .env.example
NODE_ENV=production
DATABASE_URL=postgres://fm_app:$APP_PASSWORD@localhost:$DB_PORT/fieldmanager
MIGRATION_DATABASE_URL=postgres://fm_owner:$OWNER_PASSWORD@localhost:$DB_PORT/fieldmanager
DB_POOL_MAX=5
PORT=$APP_PORT
HOST=$HOST_VALUE
TRUST_PROXY=$PROXY_VALUE
COOKIE_SECURE=$COOKIE_VALUE
LOG_LEVEL=info
ENV
  )
  mv "$ENV_FILE.new" "$ENV_FILE"
else
  echo "==> backend/.env istnieje - bez zmian"
  APP_PORT="$(sed -n 's/^PORT=\([0-9]*\).*/\1/p' "$ENV_FILE")"
  APP_PORT="${APP_PORT:-5000}"
fi

# --- Backend i frontend -----------------------------------------------------
if [ -f "$APP_DIR/backend/dist/index.js" ]; then
  echo "==> Backend: npm ci (używam gotowego backend/dist)"
  (cd "$APP_DIR/backend" && npm ci --omit=dev --no-audit --no-fund)
else
  echo "==> Backend: npm ci i budowanie"
  (cd "$APP_DIR/backend" && npm ci --no-audit --no-fund && npm run build && npm prune --omit=dev --no-audit --no-fund)
fi

if [ -f "$APP_DIR/frontend/build/index.html" ]; then
  echo "==> Frontend: używam gotowego frontend/build"
else
  echo "==> Frontend: budowanie (na Pi może potrwać kilka minut)"
  # Kod wspólny (backend/shared) używa zod z frontend/node_modules.
  (cd "$APP_DIR/frontend" && npm ci --no-audit --no-fund && \
    NODE_OPTIONS=--max-old-space-size=1536 npm run build)
  rm -rf "$APP_DIR/frontend/node_modules"
fi

chown -R "$APP_USER:$APP_USER" "$APP_DIR"
chmod 600 "$ENV_FILE"

echo "==> Migracje bazy danych"
(cd "$APP_DIR/backend" && sudo -u "$APP_USER" "$NODE_DIR/bin/node" --env-file=.env dist/scripts/cli.js migrate)

echo "==> Kopia zapasowa: /usr/local/bin/fieldmanager-backup"
install -m 755 "$APP_DIR/deploy/backup.sh" /usr/local/bin/fieldmanager-backup

echo "==> Usługa systemd"
install -m 644 "$APP_DIR/deploy/fieldmanager.service" /etc/systemd/system/fieldmanager.service.new
FIRST_INSTALL=1
[ -f /etc/systemd/system/fieldmanager.service ] && FIRST_INSTALL=0
mv /etc/systemd/system/fieldmanager.service.new /etc/systemd/system/fieldmanager.service
systemctl daemon-reload
# Usługa wyłączona celowo (systemctl disable) po aktualizacji pozostaje wyłączona.
if [ "$FIRST_INSTALL" = "0" ] && [ "$(systemctl is-enabled fieldmanager 2>/dev/null || true)" = "disabled" ]; then
  echo "==> Usługa jest WYŁĄCZONA - bez zmian (włączenie: sudo systemctl enable --now fieldmanager)"
else
  systemctl enable fieldmanager
  systemctl restart fieldmanager
fi

if [ "$WITH_NGINX" = "1" ]; then
  echo "==> nginx ($SERVER_NAME)"
  sed -e "s/__SERVER_NAME__/$SERVER_NAME/" -e "s/__APP_PORT__/$APP_PORT/" \
    "$APP_DIR/deploy/nginx-fieldmanager.conf" > /etc/nginx/sites-available/fieldmanager
  ln -sf /etc/nginx/sites-available/fieldmanager /etc/nginx/sites-enabled/fieldmanager
  nginx -t
  systemctl reload nginx
fi

if [ -n "$DOMAIN" ]; then
  if grep -qF "$DOMAIN" "$CADDYFILE"; then
    echo "==> Caddy: $DOMAIN już jest w $CADDYFILE - bez zmian"
  else
    echo "==> Caddy: dodaję $DOMAIN"
    CADDY_BACKUP="$CADDYFILE.bak-$(date +%Y-%m-%d_%H%M%S)"
    cp -p "$CADDYFILE" "$CADDY_BACKUP"
    printf '\n%s {\n    reverse_proxy 127.0.0.1:%s\n}\n' "$DOMAIN" "$APP_PORT" >> "$CADDYFILE"
    if ! { caddy validate --config "$CADDYFILE" --adapter caddyfile >/dev/null && systemctl reload caddy; }; then
      cp -p "$CADDY_BACKUP" "$CADDYFILE"
      systemctl reload caddy || true
      echo "Caddy odrzucił konfigurację - przywrócono poprzednią ($CADDY_BACKUP)" >&2
      exit 1
    fi
  fi
fi

ADDRESS="http://$(hostname -I | awk '{print $1}'):$APP_PORT"
if [ "$WITH_NGINX" = "1" ]; then ADDRESS="http://$SERVER_NAME"; fi
if [ -n "$DOMAIN" ]; then ADDRESS="https://$DOMAIN"; fi

cat <<INFO

Gotowe. Aplikacja: $ADDRESS
Logi:             journalctl -u fieldmanager -f
Kopia codzienna:  sudo crontab -e  ->  45 2 * * * /usr/local/bin/fieldmanager-backup

Pierwsza instalacja - utwórz superadministratora (hasło tymczasowe pokaże się raz):
  cd $APP_DIR/backend && sudo -u $APP_USER $NODE_DIR/bin/node --env-file=.env dist/scripts/cli.js create-superadmin <login> "<Imię Nazwisko>"
INFO
