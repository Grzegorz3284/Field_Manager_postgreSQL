# Field-Manager V2 – Menadżer Terenów

Aplikacja do prowadzenia kart terenów zboru: React + Node.js/Express + PostgreSQL.
Każda zmiana danych zapisuje w tej samej transakcji wpis w centralnym dzienniku `activity_events`,
a cofnięcie operacji to nowe zdarzenie kompensujące (historia nigdy nie znika).

## Struktura

Układ jak w KONSERWACJA SAL: dwa niezależne projekty npm (`backend`, `frontend`) i `deploy`.

```
aktualizuj-rpi.cmd / .ps1   instalacja i aktualizacja na Raspberry Pi jednym poleceniem
uruchom-lokalnie.cmd / .ps1 start na PC; zatrzymaj-lokalnie.cmd – stop
backend/
  index.ts                  start (baza, serwer, zamykanie)
  server.ts                 aplikacja Express (zabezpieczenia, API, frontend)
  config/                   env.ts (.env), db.ts (połączenie), migrations.ts
  db/                       create_database.sql (role i baza), migrations/*.sql
  middleware/               sesja, uprawnienia, zakres zboru, idempotencja
  models/schema.ts          tabele (Drizzle)
  routes/api/               trasy /api/v1, jeden plik na zasób
  services/                 logika biznesowa
  shared/                   role, zdarzenia, schematy Zod i typy – używa ich także frontend
  scripts/                  cli.ts, seed.ts, devdb.mjs, backup.mjs, importFromMongo/
  tests/
  utils/
frontend/
  src/                      App.tsx, components/<zasób>, hooks, utils, img
  e2e/                      testy Playwright
deploy/                     install-rpi.sh, fieldmanager.service, nginx, postgresql, backup.sh
deploy/docker/              wariant VPS (Dockerfile, compose, Caddy)
docs/                       wdrożenie, migracja z MongoDB, OpenAPI
```

Frontend importuje kod wspólny jako `@fm/shared` (alias do `backend/shared`), bez dowiązań w
`node_modules` – projekt można bezpiecznie kopiować między folderami.

## Start lokalny

Najprościej: dwuklik na `uruchom-lokalnie.cmd` (baza, migracje, dane przykładowe, backend, frontend,
przeglądarka), a na koniec `zatrzymaj-lokalnie.cmd`. Ręcznie, krok po kroku:

Wymagania: Node.js 22.12+, PostgreSQL 16+ (lokalnie prywatny klaster w `./.pgdata`, port 5440).

```powershell
cd backend
npm install
npm run db:start          # prywatny klaster, tylko localhost
npm run db:setup          # role fm_owner/fm_app/fm_readonly, bazy fieldmanager i fieldmanager_test
copy .env.example .env
npm run migrate
npm run seed              # dane deweloperskie, hasło kont: SEED_PASSWORD z .env
npm run dev               # http://localhost:5000
```

W drugim oknie:

```powershell
cd frontend
npm install
npm start                 # http://localhost:5173 (proxy /api → 5000)
```

Konta z seeda: `root` (superadmin), `admin`, `pomocnik`, `jan`, `anna`… (drugi zbór: prefiks `p.`).

## Raspberry Pi

```powershell
.\aktualizuj-rpi.ps1
```

Pierwsze uruchomienie instaluje aplikację, kolejne ją aktualizują (z kopią bazy). Szczegóły:
[docs/deployment.md](docs/deployment.md).

## Komendy

| Folder | Komenda | Co robi |
| --- | --- | --- |
| backend | `npm test` | Testy na bazach `*_test` (klaster musi działać) |
| backend | `npm run build` | Bundle do `backend/dist` |
| backend | `npm run create-superadmin -- <login> "<Imię Nazwisko>"` | Pierwszy superadmin (hasło tymczasowe) |
| backend | `npm run cli -- verify` | Weryfikator spójności: przydziały odtworzone z dziennika = tabela |
| backend | `npm run cli -- openapi` | Generuje `docs/openapi.json` |
| backend | `npm run backup` | Kopia bazy deweloperskiej do `backups/` |
| backend | `npm run import-mongo -- --from-dir <eksport>` | Próbna migracja z MongoDB (raport w `migration-output/`) |
| frontend | `npm test` / `npm run build` | Testy komponentów / build do `frontend/build` |
| frontend | `npm run e2e` | Testy Playwright na Edge (`PW_CHANNEL=chrome` dla Chrome) |
| oba | `npm run lint` / `npm run typecheck` | ESLint / TypeScript |

## Najważniejsze zasady w kodzie

- Zapis zmian tylko przez `runCommand` (transakcja) + `recordEvent` (przyjmuje wyłącznie transakcję).
- Uprawnienia: `backend/shared/roles.ts` – backend egzekwuje, frontend tylko ukrywa przyciski.
- Każde zapytanie w zakresie zboru (`congregationScope`), aktor zawsze z sesji.
- Cofanie: `backend/services/event.ts` – handler dla każdego cofalnego typu (kontrola przy starcie).
- Komendy (przydział, zwrot, przekazanie, cofnięcie, import) wymagają nagłówka `Idempotency-Key`.
- Tablice w zapytaniach `= ANY(...)` przekazujemy przez `sql.param(arr)`.
- Zastosowanych migracji (`backend/db/migrations`) nie zmieniamy – pilnuje tego suma kontrolna.
