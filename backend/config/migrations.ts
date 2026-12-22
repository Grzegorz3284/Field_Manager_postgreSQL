// Prosty, przewidywalny runner migracji SQL: pliki NNNN_*.sql w kolejności,
// każdy w osobnej transakcji, zapisany w schema_migrations z sumą kontrolną.
// Po migracjach synchronizuje katalog typów zdarzeń z pakietu shared.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import pg from "pg";
import { EVENT_TYPES } from "../shared";

// backend/db/migrations: względem config/ (tsx) i dist/ (bundle) albo dist/scripts/.
const MIGRATIONS_DIR =
  process.env.MIGRATIONS_DIR ??
  ["../db/migrations", "../../db/migrations"].map((d) => path.join(import.meta.dirname, d)).find((d) => existsSync(d)) ??
  path.resolve("db/migrations");

export async function migrate(connectionString: string, log: (m: string) => void = console.log) {
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
    const applied = new Map<string, string>(
      (await client.query("SELECT name, checksum FROM schema_migrations")).rows.map((r) => [
        r.name,
        r.checksum,
      ]),
    );
    const files = readdirSync(MIGRATIONS_DIR)
      .filter((f) => /^\d{4}_.+\.sql$/.test(f))
      .sort();
    for (const file of files) {
      const sqlText = readFileSync(path.join(MIGRATIONS_DIR, file), "utf8");
      const checksum = createHash("sha256").update(sqlText).digest("hex");
      const prev = applied.get(file);
      if (prev) {
        if (prev !== checksum) {
          throw new Error(`Migracja ${file} została zmieniona po zastosowaniu (suma kontrolna).`);
        }
        continue;
      }
      log(`→ ${file}`);
      await client.query("BEGIN");
      try {
        await client.query(sqlText);
        await client.query("INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2)", [
          file,
          checksum,
        ]);
        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK");
        throw new Error(`Migracja ${file} nie powiodła się: ${(err as Error).message}`);
      }
    }
    await syncEventTypes(client);
    log("Migracje aktualne.");
  } finally {
    await client.end();
  }
}

async function syncEventTypes(client: pg.Client) {
  for (const e of EVENT_TYPES) {
    await client.query(
      `INSERT INTO event_types (code, category, reversible, security, description)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (code) DO UPDATE SET category = EXCLUDED.category, reversible = EXCLUDED.reversible,
         security = EXCLUDED.security, description = EXCLUDED.description`,
      [e.code, e.category, e.reversible, e.security, e.label],
    );
  }
}
