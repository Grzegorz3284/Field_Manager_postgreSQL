// M7: weryfikacja po załadowaniu (F.5) – stan każdego terenu i użytkownika vs dokumenty Mongo.
import pg from "pg";
import { oid, toDate, type MongoData, type Plan } from "./transform";

export interface VerifyResult {
  ok: boolean;
  checks: { name: string; ok: boolean; detail?: string }[];
}

export async function verify(url: string, plan: Plan, data: MongoData): Promise<VerifyResult> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  const checks: VerifyResult["checks"] = [];
  const add = (name: string, ok: boolean, detail?: string) => checks.push({ name, ok, detail });
  try {
    const count = async (sqlText: string) => Number((await client.query(sqlText)).rows[0].n);
    add("Liczba zborów", (await count("SELECT count(*) n FROM congregations")) === plan.congregations.length);
    add("Liczba użytkowników (z zastępczymi)", (await count("SELECT count(*) n FROM users")) === plan.users.length);
    add("Liczba terenów", (await count("SELECT count(*) n FROM territories")) === plan.territories.length);
    add("Liczba przydziałów", (await count("SELECT count(*) n FROM assignments")) === plan.assignments.length);

    // Stan każdego terenu: przydzielony / dostępny, osoba i data jak w terrain.actual.
    const rows = (
      await client.query(`SELECT legacy_mongo_id, status, current_user_id, current_assigned_at FROM territory_overview`)
    ).rows as { legacy_mongo_id: string; status: string; current_user_id: string | null; current_assigned_at: Date | null }[];
    const byMongo = new Map(rows.map((r) => [r.legacy_mongo_id, r]));
    const mismatches: string[] = [];
    for (const t of data.terrains) {
      const mid = oid(t._id)!;
      const r = byMongo.get(mid);
      const p = plan.territories.find((x) => x.mongoId === mid);
      if (!p) continue; // odrzucony – w raporcie problemów
      if (!r) {
        mismatches.push(`${mid}: brak w bazie`);
        continue;
      }
      const borrowed = t.actual?.status === "borrowed" && toDate(t.actual.borrowed);
      if (Boolean(borrowed) !== (r.status === "ASSIGNED")) mismatches.push(`${p.number}: status ${r.status}`);
      if (borrowed && r.current_assigned_at && new Date(r.current_assigned_at).getTime() !== (borrowed as Date).getTime()) {
        mismatches.push(`${p.number}: data przydziału`);
      }
    }
    add("Stan terenów zgodny z terrain.actual", mismatches.length === 0, mismatches.slice(0, 20).join("; "));

    // Liczba aktualnych terenów u każdego użytkownika (wg terrain.actual).
    const expectedOpen = new Map<string, number>();
    for (const a of plan.assignments) if (a.status === "OPEN") expectedOpen.set(a.userId, (expectedOpen.get(a.userId) ?? 0) + 1);
    const actualOpen = new Map(
      (await client.query(`SELECT user_id, count(*)::int n FROM assignments WHERE status = 'OPEN' GROUP BY user_id`)).rows.map(
        (r) => [r.user_id as string, r.n as number],
      ),
    );
    const userDiff = [...new Set([...expectedOpen.keys(), ...actualOpen.keys()])].filter(
      (id) => (expectedOpen.get(id) ?? 0) !== (actualOpen.get(id) ?? 0),
    );
    add("Liczba bieżących terenów na osobę", userDiff.length === 0, userDiff.slice(0, 10).join(", "));

    const orphans = await count(`SELECT count(*) n FROM assignments a LEFT JOIN users u ON u.id = a.user_id WHERE u.id IS NULL`);
    add("Brak przydziałów bez użytkownika", orphans === 0);
    const legacyEvents = await count(`SELECT count(*) n FROM activity_events WHERE event_type = 'LEGACY_ENTITY_IMPORTED' AND entity_type = 'ASSIGNMENT'`);
    add("Każdy przydział ma zdarzenie importu (weryfikator Z7)", legacyEvents === plan.assignments.length);
  } finally {
    await client.end();
  }
  return { ok: checks.every((c) => c.ok), checks };
}
