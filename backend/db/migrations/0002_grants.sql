-- Role bazy (C.9). fm_app: DML bez DELETE; na dzienniku tylko SELECT i INSERT.
-- Uprawnienia nadawane warunkowo, żeby migracje działały też tam, gdzie ról nie ma
-- (np. baza dostawcy z jedną rolą) – wtedy trzeba je utworzyć osobno.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'fm_app') THEN
    GRANT USAGE ON SCHEMA public TO fm_app;
    GRANT SELECT, INSERT, UPDATE ON
      congregations, service_groups, users, territories, territory_do_not_visit,
      assignments, sessions, idempotency_keys
      TO fm_app;
    -- Klucze idempotencji i wygasłe sesje mogą być sprzątane przez aplikację.
    GRANT DELETE ON idempotency_keys, sessions TO fm_app;
    GRANT SELECT, INSERT ON activity_events TO fm_app;
    GRANT SELECT ON event_types, territory_overview, schema_migrations TO fm_app;
    REVOKE TRUNCATE ON ALL TABLES IN SCHEMA public FROM fm_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'fm_readonly') THEN
    GRANT USAGE ON SCHEMA public TO fm_readonly;
    GRANT SELECT ON ALL TABLES IN SCHEMA public TO fm_readonly;
  END IF;
END $$;
