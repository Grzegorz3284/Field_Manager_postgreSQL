// B9 / W3: kopia zapasowa i próba odtworzenia.
//   node backend/scripts/backup.mjs backup        → backups/fieldmanager-YYYYMMDD-HHMM.dump (+ usuwa starsze niż RETENTION_DAYS)
//   node backend/scripts/backup.mjs restore-test  → odtwarza najnowszą kopię do bazy *_restore_test i sprawdza liczności
// Zmienne: BACKUP_DATABASE_URL (rola z prawem odczytu wszystkiego, np. fm_owner),
//          RESTORE_ADMIN_URL (superuser do utworzenia bazy testowej), PG_BIN, BACKUP_DIR, RETENTION_DAYS.
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, statSync, unlinkSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "../..");
const binDir = process.env.PG_BIN ?? (process.platform === "win32" ? "C:/Program Files/PostgreSQL/19/bin" : "/usr/bin");
const bin = (n) => path.join(binDir, process.platform === "win32" ? `${n}.exe` : n);
const dir = path.resolve(process.env.BACKUP_DIR ?? path.join(root, "backups"));
const source = process.env.BACKUP_DATABASE_URL ?? "postgres://fm_owner:fm_owner_dev@localhost:5440/fieldmanager";
const admin = process.env.RESTORE_ADMIN_URL ?? "postgres://postgres@localhost:5440/postgres";
const retentionDays = Number(process.env.RETENTION_DAYS ?? 30);

function latest() {
  const files = readdirSync(dir).filter((f) => f.endsWith(".dump")).sort();
  if (!files.length) throw new Error(`Brak kopii w ${dir}`);
  return path.join(dir, files.at(-1));
}

const cmd = process.argv[2];
if (cmd === "backup") {
  mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 12);
  const file = path.join(dir, `fieldmanager-${stamp.slice(0, 8)}-${stamp.slice(8)}.dump`);
  execFileSync(bin("pg_dump"), ["--format=custom", "--no-owner", "--file", file, source], { stdio: "inherit" });
  console.log(`Kopia: ${file} (${Math.round(statSync(file).size / 1024)} kB)`);
  const cutoff = Date.now() - retentionDays * 86_400_000;
  for (const f of readdirSync(dir)) {
    const p = path.join(dir, f);
    if (f.endsWith(".dump") && statSync(p).mtimeMs < cutoff) {
      unlinkSync(p);
      console.log(`Usunięto starą kopię ${f}`);
    }
  }
} else if (cmd === "restore-test") {
  const file = latest();
  const db = "fieldmanager_restore_test";
  const psql = (url, sql) => execFileSync(bin("psql"), [url, "-v", "ON_ERROR_STOP=1", "-tA", "-c", sql]).toString().trim();
  psql(admin, `DROP DATABASE IF EXISTS ${db} WITH (FORCE)`);
  psql(admin, `CREATE DATABASE ${db}`);
  const target = admin.replace(/\/[^/?]+(\?|$)/, `/${db}$1`);
  execFileSync(bin("pg_restore"), ["--no-owner", "--exit-on-error", "-d", target, file], { stdio: "inherit" });
  // Tylko ASCII w argumentach psql (Windows nie przekazuje poprawnie polskich znaków).
  const [c, u, t, a, e] = psql(
    target,
    "SELECT concat_ws(',', (SELECT count(*) FROM congregations), (SELECT count(*) FROM users), " +
      "(SELECT count(*) FROM territories), (SELECT count(*) FROM assignments), (SELECT count(*) FROM activity_events))",
  ).split(",");
  const counts = `${c} zborów, ${u} użytkowników, ${t} terenów, ${a} przydziałów, ${e} zdarzeń`;
  console.log(`Odtworzono ${path.basename(file)} do ${db}: ${counts}`);
  psql(admin, `DROP DATABASE ${db} WITH (FORCE)`);
  console.log("Próba odtworzenia zakończona powodzeniem; baza testowa usunięta.");
} else {
  console.log("Użycie: node backend/scripts/backup.mjs backup | restore-test");
  process.exit(1);
}
