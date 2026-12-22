// Narzędzie migracji MongoDB → PostgreSQL (sekcja F raportu).
//
//   Tryb próbny (domyślny – nic nie zostaje w tabelach docelowych, tylko raport):
//     npm run import-mongo -- --from-dir ./export
//     npm run import-mongo -- --mongo-url "$MONGO_READONLY_URL"
//   Załadowanie (pusta baza docelowa, jedna transakcja):
//     ... -- --from-dir ./export --load
//
// Zmienne: TARGET_DATABASE_URL (rola właściciela schematu), MAP_HOSTS (opcjonalnie).
import path from "node:path";
import { DEFAULT_MAP_HOSTS } from "../../shared";
import { extractFromDir, extractFromMongo, load, writeReport } from "./io";
import { summarize, transform } from "./transform";
import { verify } from "./verify";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const flag = (name: string) => process.argv.includes(`--${name}`);

async function main() {
  const target = process.env.TARGET_DATABASE_URL;
  if (!target) throw new Error("Ustaw TARGET_DATABASE_URL (baza PostgreSQL V2, rola właściciela schematu).");
  const fromDir = arg("from-dir");
  const mongoUrl = arg("mongo-url") ?? process.env.MONGO_READONLY_URL;
  if (!fromDir && !mongoUrl) throw new Error("Podaj --from-dir <katalog z eksportem> albo --mongo-url <adres tylko do odczytu>.");
  const dryRun = !flag("load");
  const outDir = path.resolve(arg("out") ?? "migration-output");

  console.log(`Ekstrakcja z ${fromDir ? `katalogu ${fromDir}` : "MongoDB (tylko odczyt)"}…`);
  const data = fromDir ? extractFromDir(fromDir) : await extractFromMongo(mongoUrl!);
  const mapHosts = process.env.MAP_HOSTS ? process.env.MAP_HOSTS.split(",") : [...DEFAULT_MAP_HOSTS];
  const plan = transform(data, { mapHosts });
  const summary = summarize(plan, data);
  writeReport(outDir, summary, plan.issues);
  console.table(summary);
  console.log(`Raport problemów: ${path.join(outDir, "issues.csv")}`);

  const blocking = plan.issues.filter((i) => i.severity === "error").length;
  if (!dryRun && blocking > 0 && !flag("accept-errors")) {
    throw new Error(`${blocking} rekordów z błędami. Popraw dane albo uruchom z --accept-errors po przeglądzie raportu.`);
  }
  const { runId } = await load(target, plan, data, { dryRun, summary });
  console.log(`${dryRun ? "Tryb próbny zakończony (wycofano zmiany)" : "Załadowano dane"}. Run: ${runId}`);
  if (!dryRun) {
    const result = await verify(target, plan, data);
    console.table(result.checks);
    if (!result.ok) {
      process.exitCode = 2;
      console.error("Weryfikacja wykryła rozbieżności – nie przełączaj produkcji (runbook, krok „wracamy”).");
    }
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
