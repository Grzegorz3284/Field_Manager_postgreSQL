-- ---------------------------------------------------------------------------
-- Menadżer Terenów - role i baza danych. Uruchamiane RAZ jako superużytkownik
-- PostgreSQL (postgres). Tabele tworzą później migracje (db/migrations).
--
-- Role:
--   fm_owner     właściciel schematu: migracje, create-superadmin
--   fm_app       aplikacja: bez DDL i bez DELETE na dzienniku zdarzeń
--   fm_readonly  odczyt (raporty); hasło tylko z -v readonly_password=...
--
-- Raspberry Pi (robi to deploy/install-rpi.sh):
--   sudo -u postgres psql -v owner_password='HASLO1' -v app_password='HASLO2' \
--     -f db/create_database.sql
-- Komputer deweloperski: npm run db:setup (dodaje bazę testową).
-- ---------------------------------------------------------------------------

\set ON_ERROR_STOP on

SELECT format('CREATE ROLE %I', r) FROM unnest(ARRAY['fm_owner', 'fm_app', 'fm_readonly']) AS r
 WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r)
\gexec

ALTER ROLE fm_owner WITH LOGIN PASSWORD :'owner_password';
ALTER ROLE fm_app WITH LOGIN PASSWORD :'app_password';
\if :{?readonly_password}
ALTER ROLE fm_readonly WITH LOGIN PASSWORD :'readonly_password';
\endif

SELECT 'CREATE DATABASE fieldmanager OWNER fm_owner ENCODING ''UTF8'' TEMPLATE template0'
 WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'fieldmanager')
\gexec
REVOKE ALL ON DATABASE fieldmanager FROM PUBLIC;
GRANT CONNECT ON DATABASE fieldmanager TO fm_app, fm_readonly;

-- Baza dla testów automatycznych, tylko z -v with_test_db=1. Na RPi zbędna.
\if :{?with_test_db}
SELECT 'CREATE DATABASE fieldmanager_test OWNER fm_owner ENCODING ''UTF8'' TEMPLATE template0'
 WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'fieldmanager_test')
\gexec
REVOKE ALL ON DATABASE fieldmanager_test FROM PUBLIC;
GRANT CONNECT ON DATABASE fieldmanager_test TO fm_app, fm_readonly;
\connect fieldmanager_test
CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
\endif

\connect fieldmanager
CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
