// M1: ekstrakcja (MongoDB tylko do odczytu albo pliki eksportu) i M3/M6: ładowanie do PostgreSQL.
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import pg from "pg";
import { MongoClient } from "mongodb";
import type { Issue, MongoData, Plan } from "./transform";

const COLLECTIONS = {
  congregations: "congregations",
  users: "users",
  terrains: "terrains",
  historyChanges: "historychanges",
} as const;

/** Odczyt wszystkich kolekcji przez połączenie tylko do odczytu (readPreference secondaryPreferred). */
export async function extractFromMongo(url: string): Promise<MongoData> {
  const client = new MongoClient(url, { readPreference: "secondaryPreferred", appName: "fm-v2-migration-readonly" });
  await client.connect();
  try {
    const db = client.db();
    const read = (name: string) => db.collection(name).find({}).toArray() as Promise<never[]>;
    return {
      congregations: await read(COLLECTIONS.congregations),
      users: await read(COLLECTIONS.users),
      terrains: await read(COLLECTIONS.terrains),
      historyChanges: await read(COLLECTIONS.historyChanges),
    };
  } finally {
    await client.close();
  }
}

/** Odczyt z plików `mongoexport --jsonArray` (alternatywa bez połączenia z bazą produkcyjną). */
export function extractFromDir(dir: string): MongoData {
  const load = (name: string) => {
    const file = path.join(dir, `${name}.json`);
    if (!existsSync(file)) throw new Error(`Brak pliku ${file}`);
    const text = readFileSync(file, "utf8").trim();
    return (text.startsWith("[") ? JSON.parse(text) : text.split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l))) as never[];
  };
  return {
    congregations: load(COLLECTIONS.congregations),
    users: load(COLLECTIONS.users),
    terrains: load(COLLECTIONS.terrains),
    historyChanges: load(COLLECTIONS.historyChanges),
  };
}

const SCHEMA_SQL = `
CREATE SCHEMA IF NOT EXISTS migration;
CREATE TABLE IF NOT EXISTS migration.runs (
  id uuid PRIMARY KEY, started_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz,
  mode text NOT NULL, status text NOT NULL, summary jsonb);
CREATE TABLE IF NOT EXISTS migration.id_map (
  collection text NOT NULL, mongo_id text NOT NULL, pg_table text NOT NULL, pg_id uuid NOT NULL,
  PRIMARY KEY (collection, mongo_id));
CREATE TABLE IF NOT EXISTS migration.issues (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, run_id uuid NOT NULL REFERENCES migration.runs(id),
  severity text NOT NULL, collection text NOT NULL, mongo_id text NOT NULL, code text NOT NULL, message text NOT NULL);
CREATE TABLE IF NOT EXISTS migration.staging (
  run_id uuid NOT NULL REFERENCES migration.runs(id), collection text NOT NULL, doc jsonb NOT NULL);
`;

/**
 * Ładuje plan w JEDNEJ transakcji (wszystko albo nic). W trybie dryRun transakcja jest
 * wycofywana – zostaje tylko raport w schemacie migration (osobna transakcja).
 */
export async function load(
  url: string,
  plan: Plan,
  data: MongoData,
  opts: { dryRun: boolean; summary: unknown },
): Promise<{ runId: string }> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  const runId = randomUUID();
  try {
    await client.query(SCHEMA_SQL);
    await client.query("INSERT INTO migration.runs (id, mode, status) VALUES ($1, $2, 'running')", [runId, opts.dryRun ? "dry-run" : "load"]);
    for (const [collection, docs] of Object.entries(data)) {
      for (const doc of docs as unknown[]) {
        await client.query("INSERT INTO migration.staging (run_id, collection, doc) VALUES ($1, $2, $3)", [runId, collection, JSON.stringify(doc)]);
      }
    }
    await insertIssues(client, runId, plan.issues);

    const blocking = plan.issues.filter((i) => i.severity === "error").length;
    let status = opts.dryRun ? "dry-run-ok" : "loaded";
    await client.query("BEGIN");
    try {
      const existing = await client.query("SELECT count(*)::int AS n FROM congregations");
      if (existing.rows[0].n > 0 && !opts.dryRun) {
        throw new Error("Docelowa baza zawiera już dane – migracja produkcyjna wymaga pustej bazy");
      }
      await insertPlan(client, plan);
      await client.query(opts.dryRun ? "ROLLBACK" : "COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      status = `failed: ${(err as Error).message}`;
      throw err;
    } finally {
      await client.query("UPDATE migration.runs SET finished_at = now(), status = $2, summary = $3 WHERE id = $1", [
        runId,
        status,
        JSON.stringify({ ...(opts.summary as object), blockingErrors: blocking }),
      ]);
    }
    return { runId };
  } finally {
    await client.end();
  }
}

async function insertIssues(client: pg.Client, runId: string, issues: Issue[]) {
  for (const i of issues) {
    await client.query(
      "INSERT INTO migration.issues (run_id, severity, collection, mongo_id, code, message) VALUES ($1,$2,$3,$4,$5,$6)",
      [runId, i.severity, i.collection, i.mongoId, i.code, i.message],
    );
  }
}

async function insertPlan(client: pg.Client, plan: Plan) {
  const correlation = randomUUID();
  const legacyEvent = (congregationId: string | null, entityType: string, entityId: string, after: unknown, extra: Record<string, unknown> = {}) =>
    client.query(
      `INSERT INTO activity_events (congregation_id, event_type, entity_type, entity_id, territory_id, subject_user_id, after, metadata, correlation_id)
       VALUES ($1, 'LEGACY_ENTITY_IMPORTED', $2, $3, $4, $5, $6, $7, $8)`,
      [
        congregationId,
        entityType,
        entityId,
        (extra.territoryId as string) ?? null,
        (extra.subjectUserId as string) ?? null,
        JSON.stringify(after),
        JSON.stringify({ source: "migration", legacy: extra.legacy ?? null }),
        correlation,
      ],
    );

  for (const c of plan.congregations) {
    await client.query(
      `INSERT INTO congregations (id, name, slug, overdue_after_days, max_ready_preview, created_at, legacy_mongo_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [c.id, c.name, c.slug, c.overdueAfterDays, c.maxReadyPreview, c.createdAt, c.mongoId],
    );
    await legacyEvent(c.id, "CONGREGATION", c.id, { name: c.name, overdueAfterDays: c.overdueAfterDays }, { legacy: { mongoId: c.mongoId } });
  }
  for (const g of plan.groups) {
    await client.query("INSERT INTO service_groups (id, congregation_id, number) VALUES ($1,$2,$3)", [g.id, g.congregationId, g.number]);
  }
  for (const u of plan.users) {
    await client.query(
      `INSERT INTO users (id, congregation_id, display_name, login, password_hash, must_change_password, role, is_active,
         phone, group_id, notes, archived_at, created_at, legacy_mongo_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
      [u.id, u.congregationId, u.displayName, u.login, u.passwordHash, u.mustChangePassword, u.role, u.isActive,
        u.phone, u.groupId, u.notes, u.archived ? new Date() : null, u.createdAt, u.mongoId],
    );
    await legacyEvent(u.congregationId, "USER", u.id, { displayName: u.displayName, login: u.login, role: u.role, isActive: u.isActive },
      { subjectUserId: u.id, legacy: { mongoId: u.mongoId } });
  }
  for (const t of plan.territories) {
    await client.query(
      `INSERT INTO territories (id, congregation_id, number, category, localities, description, todo_note, map_url,
         latitude, longitude, public_token, created_at, legacy_mongo_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [t.id, t.congregationId, t.number, t.category, t.localities, t.description, t.todoNote, t.mapUrl,
        t.latitude, t.longitude, t.publicToken, t.createdAt, t.mongoId],
    );
    await legacyEvent(t.congregationId, "TERRITORY", t.id, { number: t.number, localities: t.localities }, { territoryId: t.id, legacy: { mongoId: t.mongoId } });
  }
  for (const d of plan.dnv) {
    await client.query(
      "INSERT INTO territory_do_not_visit (id, territory_id, congregation_id, address, position) VALUES ($1,$2,$3,$4,$5)",
      [d.id, d.territoryId, d.congregationId, d.address, d.position],
    );
  }
  for (const a of plan.assignments) {
    await client.query(
      `INSERT INTO assignments (id, congregation_id, territory_id, user_id, status, assigned_at, returned_at, source, legacy_ref)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'legacy',$8)`,
      [a.id, a.congregationId, a.territoryId, a.userId, a.status, a.assignedAt, a.returnedAt, JSON.stringify(a.legacyRef)],
    );
    await legacyEvent(a.congregationId, "ASSIGNMENT", a.id,
      { status: a.status, assignedAt: a.assignedAt.toISOString(), returnedAt: a.returnedAt?.toISOString() ?? null },
      { territoryId: a.territoryId, subjectUserId: a.userId, legacy: a.legacyRef });
  }
  for (const h of plan.history) {
    await client.query(
      `INSERT INTO activity_events (occurred_at, congregation_id, event_type, entity_type, territory_id, metadata, correlation_id)
       VALUES ($1, $2, 'LEGACY_HISTORY_IMPORTED', 'TERRITORY', $3, $4, $5)`,
      [h.occurredAt, h.congregationId, h.territoryId, JSON.stringify({ source: "migration", legacy: h.legacy }), correlation],
    );
  }
  for (const m of plan.idMap) {
    await client.query(
      `INSERT INTO migration.id_map (collection, mongo_id, pg_table, pg_id) VALUES ($1,$2,$3,$4)
       ON CONFLICT (collection, mongo_id) DO UPDATE SET pg_id = EXCLUDED.pg_id`,
      [m.collection, m.mongoId, m.pgTable, m.pgId],
    );
  }
}

/** Raport problemów (CSV + podsumowanie JSON) do katalogu wyjściowego. */
export function writeReport(dir: string, summary: unknown, issues: Issue[]) {
  mkdirSync(dir, { recursive: true });
  const cell = (v: string) => (/[";\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const csv = ["waga;kolekcja;mongo_id;kod;opis", ...issues.map((i) => [i.severity, i.collection, i.mongoId, i.code, i.message].map(cell).join(";"))];
  writeFileSync(path.join(dir, "issues.csv"), "\uFEFF" + csv.join("\r\n"));
  writeFileSync(path.join(dir, "summary.json"), JSON.stringify(summary, null, 2));
}
