// Czysta baza testowa na każdy przebieg: schemat odtwarzany z tych samych migracji co produkcja.
import pg from "pg";
import { migrate } from "../config/migrations";
import { TEST_ENV } from "./env";

export default async function setup() {
  const url = TEST_ENV.MIGRATION_DATABASE_URL;
  // Bezpiecznik: setup kasuje schemat, więc działa wyłącznie na bazie *_test.
  if (!/\/[A-Za-z0-9_]+_test(\?|$)/.test(url)) {
    throw new Error(`Odmowa: baza testowa musi mieć nazwę *_test (${url.replace(/:[^:@/]+@/, ":***@")})`);
  }
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  await client.query("DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;");
  await client.end();
  await migrate(url, () => {});
}
