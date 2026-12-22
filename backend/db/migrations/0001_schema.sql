-- Field-Manager V2 – schemat bazowy (sekcja C raportu).
-- Migracje uruchamia rola właściciela (fm_owner). Aplikacja łączy się jako fm_app.

CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE TYPE user_role AS ENUM ('PUBLISHER', 'ASSISTANT', 'CONGREGATION_ADMIN', 'SUPERADMIN');
CREATE TYPE territory_category AS ENUM ('CITY', 'VILLAGE', 'COMMERCIAL');
CREATE TYPE assignment_status AS ENUM ('OPEN', 'RETURNED', 'VOIDED');

-- C.1 -----------------------------------------------------------------------
CREATE TABLE congregations (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name                citext NOT NULL CHECK (char_length(name) BETWEEN 2 AND 120),
  slug                text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]{2,64}$'),
  overdue_after_days  integer NOT NULL CHECK (overdue_after_days > 0),
  max_ready_preview   integer CHECK (max_ready_preview > 0),
  nearby_radius_km    numeric(5,2) NOT NULL DEFAULT 1.20 CHECK (nearby_radius_km > 0),
  version             integer NOT NULL DEFAULT 1,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  archived_at         timestamptz,
  legacy_mongo_id     text UNIQUE
);
CREATE UNIQUE INDEX congregations_name_active_uq ON congregations (name) WHERE archived_at IS NULL;

-- C.3 (przed users, bo users wskazuje na grupy) -----------------------------
CREATE TABLE service_groups (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  congregation_id  uuid NOT NULL REFERENCES congregations(id),
  number           integer NOT NULL CHECK (number > 0),
  name             text CHECK (char_length(name) <= 120),
  version          integer NOT NULL DEFAULT 1,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  archived_at      timestamptz,
  UNIQUE (id, congregation_id)
);
CREATE UNIQUE INDEX service_groups_number_active_uq
  ON service_groups (congregation_id, number) WHERE archived_at IS NULL;

-- C.2 -----------------------------------------------------------------------
CREATE TABLE users (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  congregation_id       uuid REFERENCES congregations(id),
  display_name          text NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 120),
  login                 citext NOT NULL UNIQUE CHECK (char_length(login) BETWEEN 1 AND 64),
  password_hash         text NOT NULL,
  role                  user_role NOT NULL,
  is_active             boolean NOT NULL DEFAULT true,
  phone                 text CHECK (char_length(phone) <= 32),
  group_id              uuid,
  notes                 text CHECK (char_length(notes) <= 500),
  must_change_password  boolean NOT NULL DEFAULT false,
  failed_login_count    integer NOT NULL DEFAULT 0,
  locked_until          timestamptz,
  last_login_at         timestamptz,
  password_changed_at   timestamptz,
  version               integer NOT NULL DEFAULT 1,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  archived_at           timestamptz,
  legacy_mongo_id       text UNIQUE,
  CONSTRAINT users_superadmin_without_congregation
    CHECK ((role = 'SUPERADMIN') = (congregation_id IS NULL)),
  CONSTRAINT users_group_same_congregation
    FOREIGN KEY (group_id, congregation_id) REFERENCES service_groups (id, congregation_id),
  UNIQUE (id, congregation_id)
);
CREATE INDEX users_congregation_name_idx ON users (congregation_id, display_name) WHERE archived_at IS NULL;

-- C.4 -----------------------------------------------------------------------
CREATE TABLE territories (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  congregation_id  uuid NOT NULL REFERENCES congregations(id),
  number           text NOT NULL CHECK (number ~ '^[0-9A-Za-z/-]{1,16}$'),
  number_sort      integer GENERATED ALWAYS AS (NULLIF(substring(number FROM '^[0-9]{1,9}'), '')::integer) STORED,
  category         territory_category NOT NULL,
  localities       text[] NOT NULL CHECK (cardinality(localities) >= 1),
  description      text CHECK (char_length(description) <= 2000),
  todo_note        text CHECK (char_length(todo_note) <= 2000),
  map_url          text CHECK (map_url ~ '^https://'),
  latitude         numeric(8,6) CHECK (latitude BETWEEN -90 AND 90),
  longitude        numeric(9,6) CHECK (longitude BETWEEN -180 AND 180),
  public_token     text UNIQUE CHECK (public_token ~ '^[A-Za-z0-9_-]{16,64}$'),
  version          integer NOT NULL DEFAULT 1,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  archived_at      timestamptz,
  legacy_mongo_id  text UNIQUE,
  CONSTRAINT territories_coords_pair CHECK ((latitude IS NULL) = (longitude IS NULL)),
  UNIQUE (id, congregation_id)
);
CREATE UNIQUE INDEX territories_number_active_uq ON territories (congregation_id, number) WHERE archived_at IS NULL;
CREATE INDEX territories_sort_idx ON territories (congregation_id, number_sort, number);
-- array_to_string nie jest IMMUTABLE, więc indeks używa własnej funkcji (wyszukiwanie używa tej samej).
CREATE FUNCTION fm_localities_text(text[]) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT array_to_string($1, ' ') $$;
CREATE INDEX territories_localities_trgm ON territories USING gin (fm_localities_text(localities) gin_trgm_ops);

-- C.5 -----------------------------------------------------------------------
CREATE TABLE territory_do_not_visit (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  territory_id     uuid NOT NULL,
  congregation_id  uuid NOT NULL,
  address          text NOT NULL CHECK (char_length(address) BETWEEN 1 AND 200),
  note             text CHECK (char_length(note) <= 500),
  position         integer NOT NULL,
  created_by       uuid REFERENCES users(id),
  version          integer NOT NULL DEFAULT 1,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  archived_at      timestamptz,
  FOREIGN KEY (territory_id, congregation_id) REFERENCES territories (id, congregation_id)
);
CREATE INDEX dnv_territory_idx ON territory_do_not_visit (territory_id, position) WHERE archived_at IS NULL;

-- C.6 -----------------------------------------------------------------------
CREATE TABLE assignments (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  congregation_id  uuid NOT NULL,
  territory_id     uuid NOT NULL,
  user_id          uuid NOT NULL,
  status           assignment_status NOT NULL DEFAULT 'OPEN',
  assigned_at      timestamptz NOT NULL,
  returned_at      timestamptz,
  voided_at        timestamptz,
  assigned_by      uuid REFERENCES users(id),
  returned_by      uuid REFERENCES users(id),
  voided_by        uuid REFERENCES users(id),
  source           text NOT NULL DEFAULT 'app' CHECK (source IN ('app', 'legacy')),
  version          integer NOT NULL DEFAULT 1,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  legacy_ref       jsonb,
  FOREIGN KEY (territory_id, congregation_id) REFERENCES territories (id, congregation_id),
  FOREIGN KEY (user_id, congregation_id) REFERENCES users (id, congregation_id),
  CONSTRAINT assignments_status_consistency CHECK (
    (status = 'OPEN' AND returned_at IS NULL AND voided_at IS NULL)
    OR (status = 'RETURNED' AND returned_at IS NOT NULL AND voided_at IS NULL)
    OR (status = 'VOIDED' AND voided_at IS NOT NULL)
  ),
  CONSTRAINT assignments_dates_order CHECK (returned_at IS NULL OR returned_at >= assigned_at)
);
-- Baza sama nie pozwoli przydzielić terenu dwa razy naraz.
CREATE UNIQUE INDEX assignments_one_open_per_territory ON assignments (territory_id) WHERE status = 'OPEN';
CREATE INDEX assignments_open_by_user ON assignments (congregation_id, user_id) WHERE status = 'OPEN';
CREATE INDEX assignments_last_return ON assignments (territory_id, returned_at DESC) WHERE status = 'RETURNED';
CREATE INDEX assignments_user_history ON assignments (user_id, assigned_at DESC);

-- C.7 / D.2 ---------------------------------------------------------------------
CREATE TABLE event_types (
  code         text PRIMARY KEY,
  category     text NOT NULL,
  reversible   boolean NOT NULL,
  security     boolean NOT NULL,
  description  text NOT NULL
);

CREATE TABLE activity_events (
  id                  bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  occurred_at         timestamptz NOT NULL DEFAULT now(),
  congregation_id     uuid REFERENCES congregations(id),
  actor_user_id       uuid REFERENCES users(id),
  actor_display_name  text,
  actor_role          user_role,
  event_type          text NOT NULL REFERENCES event_types(code),
  entity_type         text NOT NULL CHECK (entity_type IN
                        ('CONGREGATION','USER','GROUP','TERRITORY','DNV_ENTRY','ASSIGNMENT','SESSION')),
  entity_id           uuid,
  territory_id        uuid,
  subject_user_id     uuid,
  entity_version      integer,
  before              jsonb,
  after               jsonb,
  metadata            jsonb NOT NULL DEFAULT '{}'::jsonb,
  correlation_id      uuid NOT NULL,
  reverts_event_id    bigint UNIQUE REFERENCES activity_events(id),
  schema_version      smallint NOT NULL DEFAULT 1,
  CONSTRAINT activity_events_revert_points_back CHECK (reverts_event_id IS NULL OR reverts_event_id < id)
);
CREATE INDEX activity_events_congregation_idx ON activity_events (congregation_id, id DESC);
CREATE INDEX activity_events_entity_idx ON activity_events (entity_type, entity_id, id DESC);
CREATE INDEX activity_events_territory_idx ON activity_events (territory_id, id DESC) WHERE territory_id IS NOT NULL;
CREATE INDEX activity_events_subject_idx ON activity_events (subject_user_id, id DESC) WHERE subject_user_id IS NOT NULL;
CREATE INDEX activity_events_actor_idx ON activity_events (actor_user_id, id DESC);
CREATE INDEX activity_events_correlation_idx ON activity_events (correlation_id);
CREATE INDEX activity_events_type_idx ON activity_events (event_type, id DESC);

-- Dziennik tylko do dopisywania: żadnych zmian ani usunięć, niezależnie od roli.
CREATE FUNCTION activity_events_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'activity_events is append-only (% blocked)', TG_OP USING ERRCODE = 'insufficient_privilege';
END $$;
CREATE TRIGGER activity_events_no_update_delete
  BEFORE UPDATE OR DELETE ON activity_events
  FOR EACH ROW EXECUTE FUNCTION activity_events_immutable();
CREATE TRIGGER activity_events_no_truncate
  BEFORE TRUNCATE ON activity_events
  FOR EACH STATEMENT EXECUTE FUNCTION activity_events_immutable();

-- C.8 -----------------------------------------------------------------------
CREATE TABLE sessions (
  id              text PRIMARY KEY,            -- SHA-256 tokenu (hex); sam token tylko w cookie
  user_id         uuid NOT NULL REFERENCES users(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  last_seen_at    timestamptz NOT NULL DEFAULT now(),
  expires_at      timestamptz NOT NULL,
  ip              inet,
  user_agent      text,
  revoked_at      timestamptz,
  revoked_reason  text
);
CREATE INDEX sessions_user_active_idx ON sessions (user_id) WHERE revoked_at IS NULL;
CREATE INDEX sessions_expires_idx ON sessions (expires_at);

CREATE TABLE idempotency_keys (
  user_id          uuid NOT NULL REFERENCES users(id),
  key              text NOT NULL CHECK (char_length(key) BETWEEN 8 AND 128),
  request_hash     text NOT NULL,
  response_status  integer,
  response_body    jsonb,
  created_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, key)
);
CREATE INDEX idempotency_keys_created_idx ON idempotency_keys (created_at);

-- Widok dla list terenów: status wyliczany z otwartego przydziału (C.6).
CREATE VIEW territory_overview AS
SELECT
  t.*,
  CASE
    WHEN t.archived_at IS NOT NULL THEN 'ARCHIVED'
    WHEN cur.id IS NOT NULL THEN 'ASSIGNED'
    ELSE 'AVAILABLE'
  END AS status,
  cur.id           AS current_assignment_id,
  cur.user_id      AS current_user_id,
  cu.display_name  AS current_user_name,
  cur.assigned_at  AS current_assigned_at,
  lr.returned_at   AS last_returned_at,
  lr.user_id       AS last_returned_user_id,
  lu.display_name  AS last_returned_user_name
FROM territories t
LEFT JOIN assignments cur ON cur.territory_id = t.id AND cur.status = 'OPEN'
LEFT JOIN users cu ON cu.id = cur.user_id
LEFT JOIN LATERAL (
  SELECT a.returned_at, a.user_id
  FROM assignments a
  WHERE a.territory_id = t.id AND a.status = 'RETURNED'
  ORDER BY a.returned_at DESC
  LIMIT 1
) lr ON true
LEFT JOIN users lu ON lu.id = lr.user_id;
