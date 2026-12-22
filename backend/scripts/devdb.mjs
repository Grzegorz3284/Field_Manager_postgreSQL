// Prywatny klaster PostgreSQL do developmentu i testów (zastępuje docker-compose,
// gdy Docker nie jest dostępny). Dane w ./.pgdata, port 5440, tylko localhost.
// Użycie: node backend/scripts/devdb.mjs start|stop|setup|status
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "../..");
const dataDir = path.join(root, ".pgdata");
const port = process.env.DEV_PG_PORT ?? "5440";
const binDir = process.env.PG_BIN ?? "C:/Program Files/PostgreSQL/19/bin";
const bin = (name) => path.join(binDir, process.platform === "win32" ? `${name}.exe` : name);

function run(name, args, opts = {}) {
  return execFileSync(bin(name), args, { stdio: "inherit", ...opts });
}

const cmd = process.argv[2];

if (cmd === "start") {
  if (!existsSync(dataDir)) {
    run("initdb", ["-D", dataDir, "-U", "postgres", "--auth=trust", "--encoding=UTF8", "--locale=C"]);
  }
  run("pg_ctl", ["-D", dataDir, "-l", path.join(dataDir, "server.log"), "-o", `-p ${port} -c listen_addresses=localhost`, "start", "-w"]);
} else if (cmd === "stop") {
  run("pg_ctl", ["-D", dataDir, "stop", "-m", "fast"]);
} else if (cmd === "status") {
  run("pg_ctl", ["-D", dataDir, "status"]);
} else if (cmd === "setup") {
  // Te same role i baza co na RPi (db/create_database.sql). Hasła tylko deweloperskie.
  run("psql", [
    "-h", "localhost", "-p", port, "-U", "postgres", "-d", "postgres",
    "-v", "owner_password=fm_owner_dev", "-v", "app_password=fm_app_dev", "-v", "readonly_password=fm_readonly_dev",
    "-v", "with_test_db=1", "-f", path.join(root, "backend", "db", "create_database.sql"),
  ]);
  console.log("Gotowe: role fm_owner/fm_app/fm_readonly, bazy fieldmanager i fieldmanager_test.");
} else {
  console.log("Użycie: node backend/scripts/devdb.mjs start|stop|status|setup");
  process.exit(1);
}
