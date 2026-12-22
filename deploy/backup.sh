#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# Menadżer Terenów - codzienna kopia bazy (pg_dump). Dziennik zdarzeń jest
# częścią bazy, a aplikacja nie ma plików poza bazą.
# Najlepszy cel: dysk USB albo zasób sieciowy, nie sama karta SD.
#
# install-rpi.sh kopiuje ten plik do /usr/local/bin/fieldmanager-backup.
#   sudo crontab -e   ->   45 2 * * * /usr/local/bin/fieldmanager-backup
#
# Odtworzenie:
#   sudo systemctl stop fieldmanager
#   sudo cat /var/backups/fieldmanager/fieldmanager_DATA.dump | \
#     sudo -u postgres pg_restore --clean --if-exists -d fieldmanager
#   sudo systemctl start fieldmanager
# ---------------------------------------------------------------------------

set -euo pipefail
umask 077

BACKUP_DIR="${BACKUP_DIR:-/var/backups/fieldmanager}"
DB_NAME="${DB_NAME:-fieldmanager}"
KEEP_DAYS="${KEEP_DAYS:-14}"
STAMP="$(date +%Y-%m-%d_%H%M)"
TARGET="$BACKUP_DIR/${DB_NAME}_${STAMP}.dump"

mkdir -p "$BACKUP_DIR"
cd /tmp

# Najpierw plik tymczasowy: przerwana kopia nie udaje poprawnej.
trap 'rm -f "$TARGET.part"' EXIT
sudo -u postgres pg_dump -Fc "$DB_NAME" > "$TARGET.part"
mv "$TARGET.part" "$TARGET"

find "$BACKUP_DIR" -maxdepth 1 -type f -name "${DB_NAME}_*.dump" -mtime +"$KEEP_DAYS" -delete

echo "Kopia zapasowa: $TARGET"
