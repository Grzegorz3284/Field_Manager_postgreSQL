# Wdrożenie Field-Manager V2 (W1–W6)

## Raspberry Pi (wariant podstawowy)

Z komputera, z folderu projektu: `.\aktualizuj-rpi.ps1` (parametry: `-RpiHost`, `-RpiUser`, `-KeyFile`, `-AppPort`, `-SkipBuild`, `-NoInstall`). Adres: https://terrains.ozgsoft.pl (Caddy na RPi → `127.0.0.1:5001`; parametr `-Domain`). Osobna domena dla API nie jest używana: cookie sesji wymaga jednej domeny. Aplikacja działa obok KONSERWACJA SAL: osobny port (5001), użytkownik, baza i usługa `fieldmanager`.

| Co | Gdzie |
| --- | --- |
| Aplikacja i `backend/.env` | `/opt/fieldmanager` |
| Node.js 22 (osobny, gdy systemowy jest starszy) | `/opt/fieldmanager-node` |
| Logi | `journalctl -u fieldmanager -f` |
| Kopie bazy | `/var/backups/fieldmanager` (`sudo fieldmanager-backup`, codziennie po dodaniu do crona – patrz `deploy/backup.sh`) |
| Poprzednia wersja źródeł | `~/fieldmanager-src.prev` |

Pierwszy superadministrator (hasło tymczasowe pokaże się raz):

```bash
cd /opt/fieldmanager/backend && sudo -u fieldmanager /opt/fieldmanager-node/bin/node --env-file=.env dist/scripts/cli.js create-superadmin <login> "<Imię Nazwisko>"
```

**HTTP czy HTTPS.** Z domeną aplikacja działa po HTTPS i backend słucha tylko na `127.0.0.1`. Instalacja z `-Domain ""` działa po `http://` w sieci lokalnej (`COOKIE_SECURE=false`). Późniejsze przejście na HTTPS: dodaj proxy na tym Pi i ustaw w `backend/.env`: `COOKIE_SECURE=true`, `TRUST_PROXY=1`, `HOST=127.0.0.1`, po czym `sudo systemctl restart fieldmanager`. Przy pierwszej instalacji to samo robi `HTTPS=1`.

---

Dalsze punkty dotyczą wariantów w chmurze / na VPS oraz zasad wspólnych.

## W1. Wybór hostingu

Rekomendacja: **zarządzany PostgreSQL + jeden kontener aplikacji** (wariant A). Dla bardzo małego budżetu – VPS z Docker Compose (wariant B). Obecny Vercel (serverless) nie jest zalecany: krótko żyjące funkcje źle współpracują z pulą połączeń PostgreSQL, a API i frontend muszą być pod jedną domeną dla cookie sesji i CSP.

| Kryterium | A. Zarządzany PostgreSQL + kontener (np. Fly.io/Render/Railway + Neon/Supabase/RDS) | B. VPS + Docker Compose (`deploy/docker/`) |
| --- | --- | --- |
| Kopie i PITR | Dostawca (zwykle codziennie + PITR) | Własne: `backend/scripts/backup.mjs` + kopia poza serwerem |
| Aktualizacje bezpieczeństwa bazy | Dostawca | Samodzielnie |
| TLS | Dostawca | Caddy (automatyczny Let's Encrypt) |
| Koszt | Wyższy | Niższy |
| Wymagana wiedza admin. | Mała | Średnia |

Decyzję o konkretnym dostawcy trzeba podjąć z właścicielem budżetu – kod nie zależy od wyboru.

## W2. Środowiska

- **staging** i **produkcja** – osobne bazy i sekrety; staging ma nazwę hosta z „staging”.
- Zmienne środowiska (`backend/.env.example`): `DATABASE_URL` (rola `fm_app`), `MIGRATION_DATABASE_URL` (rola `fm_owner`), `NODE_ENV=production`, `COOKIE_SECURE=true`, `TRUST_PROXY=1` za reverse proxy, `FRONTEND_DIR` (domyślnie `../frontend/build`).
- Role bazy: utworzyć `fm_owner`, `fm_app`, `fm_readonly` z silnymi hasłami (`backend/db/create_database.sql`); połączenia z `sslmode=require`.
- Kolejność przy każdym wydaniu: `node dist/scripts/cli.js migrate` (jako `fm_owner`) → start aplikacji (jako `fm_app`).
- Pierwsze uruchomienie: `node dist/scripts/cli.js create-superadmin <login> "<Imię Nazwisko>"`.
- Obraz: `docker build -f deploy/docker/Dockerfile -t field-manager .` (z katalogu głównego). Obraz nie był budowany na tej maszynie (brak Dockera) – zweryfikować w CI lub na serwerze.

## W3. Kopie zapasowe

- Codziennie `node backend/scripts/backup.mjs backup` (lub snapshot dostawcy), retencja 30 dni, kopia poza serwerem.
- **Raz na kwartał** `node backend/scripts/backup.mjs restore-test` na stagingu – odtwarza najnowszą kopię i sprawdza liczności.
- Dziennik zdarzeń jest częścią bazy – kopia bazy = kopia historii.

## W4. Monitoring

- `/api/v1/health` (proces żyje) i `/api/v1/ready` (baza odpowiada) dla load balancera i monitoringu dostępności.
- `/api/v1/metrics` – histogram czasów i liczby żądań (format Prometheus), dostępny tylko z nagłówkiem `Authorization: Bearer <METRICS_TOKEN>`; bez ustawionego tokenu endpoint nie istnieje.
- Logi JSON (pino) z `requestId`; alerty na: błędy 5xx, serie `AUTH_LOGIN_FAILED`, `AUTH_ACCOUNT_LOCKED`, `USER_ROLE_CHANGED` na administratora.
- Okresowo `node dist/scripts/cli.js verify` – rozbieżność dziennika i tabel = alarm.
- `node dist/scripts/cli.js cleanup` uruchamia się też automatycznie co godzinę w procesie API.

## W5. Przełączenie

Według `docs/migration-runbook.md`. Po przełączeniu: zmienić hasło do MongoDB i `JWT_SECRET` starej aplikacji, poinformować użytkowników o nowym adresie i o tym, że logują się tym samym loginem i hasłem.

## W6. Wygaszenie starej aplikacji

- Przez 2–4 tygodnie stara aplikacja w trybie tylko do odczytu (wyłączone zapisy po stronie bazy: użytkownik MongoDB z rolą `read`).
- Archiwum: `mongodump` zaszyfrowany i przechowywany zgodnie z polityką danych osobowych; termin usunięcia do decyzji właściciela danych.
