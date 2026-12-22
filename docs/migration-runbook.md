# Runbook migracji produkcyjnej MongoDB → PostgreSQL (M8)

## Przed oknem serwisowym

1. Próbne przebiegi na kopii danych, aż raport (`migration-output/issues.csv`) nie ma niewyjaśnionych błędów:
   ```powershell
   cd backend
   mongoexport --uri "<adres tylko do odczytu>" --collection congregations --jsonArray --out export/congregations.json
   mongoexport --uri "<...>" --collection users --jsonArray --out export/users.json
   mongoexport --uri "<...>" --collection terrains --jsonArray --out export/terrains.json
   mongoexport --uri "<...>" --collection historychanges --jsonArray --out export/historychanges.json
   $env:TARGET_DATABASE_URL = "postgres://fm_owner:<hasło>@<staging>/fieldmanager"
   npm run import-mongo -- --from-dir export
   ```
2. Przegląd raportu z właścicielem danych: decyzje dla każdego `error` (poprawka w źródle albo świadome pominięcie).
3. Pełna próba z `--load` na stagingu + przejście testów akceptacyjnych (logowanie kilkoma kontami, listy przydziału/zwrotu, statystyki).
4. Komunikat do użytkowników o terminie przerwy.

## Okno serwisowe

| Krok | Działanie | Kryterium „idziemy dalej” |
| --- | --- | --- |
| 1 | Wyłączyć zapisy w starej aplikacji (zatrzymać backend lub zmienić użytkownika Mongo na `read`) | Stara aplikacja nie przyjmuje zmian |
| 2 | `mongodump` całej bazy (archiwum) + świeży `mongoexport` 4 kolekcji | Pliki kompletne |
| 3 | Pusta baza produkcyjna: `node --env-file=.env dist/scripts/cli.js migrate` | Migracje aktualne |
| 4 | `npm run import-mongo -- --from-dir export --load` | Raport bez nowych błędów, weryfikacja F.5 zielona |
| 5 | `node --env-file=.env dist/scripts/cli.js verify` | „Spójność OK” |
| 6 | Testy dymne na produkcji (3 konta różnych ról, przydział i jego cofnięcie na terenie testowym) | Działa |
| 7 | Przełączenie domeny / reverse proxy na V2 | Użytkownicy logują się do V2 |

## Powrót (kryteria „wracamy”)

Jeśli krok 4–6 się nie powiedzie: nie przełączać domeny, włączyć zapisy w starej aplikacji, usunąć bazę V2 (dane są w archiwum), przeanalizować raport. Stara aplikacja i jej baza nie były zmieniane, więc powrót nie traci danych.

## Po migracji

- Hasła: konta działają ze starymi hasłami (hashe bcrypt są przehashowywane na Argon2id przy pierwszym logowaniu). Konta z wpisem `INVALID_PASSWORD_HASH` wymagają resetu hasła przez administratora.
- Loginy z wielkimi literami (`UPPERCASE_LOGIN`) w starej aplikacji nie mogły się logować – w V2 działają.
- Historia osób usuniętych w starej aplikacji jest przypisana do zarchiwizowanego konta „Użytkownik usunięty (migracja)”.
