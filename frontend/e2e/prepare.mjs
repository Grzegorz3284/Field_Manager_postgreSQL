// Przygotowanie bazy E2E: świeża baza *_test, migracje i seed (te same co w dev).
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";

const backendDir = path.resolve(import.meta.dirname, "../../backend");
const pg = createRequire(path.join(backendDir, "package.json"))("pg");

const host = process.env.TEST_PG ?? "localhost:5440";
const admin = process.env.TEST_PG_ADMIN_URL ?? `postgres://postgres@${host}/postgres`;
const db = "fieldmanager_e2e_test";

const c = new pg.Client({ connectionString: admin });
await c.connect();
await c.query(`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`);
await c.query(`CREATE DATABASE ${db} OWNER fm_owner`);
await c.end();

const env = {
  ...process.env,
  DATABASE_URL: `postgres://fm_app:fm_app_dev@${host}/${db}`,
  MIGRATION_DATABASE_URL: `postgres://fm_owner:fm_owner_dev@${host}/${db}`,
  SEED_PASSWORD: "dev-haslo-12345",
};
const tsx = path.join(backendDir, "node_modules/tsx/dist/cli.mjs");
for (const cmd of ["migrate", "seed"]) {
  execFileSync(process.execPath, [tsx, "scripts/cli.ts", cmd], { cwd: backendDir, env, stdio: "inherit" });
}
