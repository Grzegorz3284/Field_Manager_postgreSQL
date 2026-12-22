// T7: testy migracji – syntetyczne dokumenty z problemami z F.4, powtarzalność UUID,
// pełne załadowanie do świeżej bazy *_test i weryfikacja F.5 + weryfikator Z7.
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { extractFromDir, load } from "../scripts/importFromMongo/io";
import { summarize, transform, uuidV5, type Plan } from "../scripts/importFromMongo/transform";
import { verify } from "../scripts/importFromMongo/verify";
import { migrate } from "../config/migrations";
import { createDatabase } from "../config/db";
import { verifyAssignments } from "../services/report";

const data = extractFromDir(path.join(import.meta.dirname, "fixture"));
const NOW = new Date("2026-12-18T12:00:00Z");
let plan: Plan;
beforeAll(() => {
  plan = transform(data, { now: NOW });
});
const codes = (col?: string) => plan.issues.filter((i) => !col || i.collection === col).map((i) => i.code);

describe("transformacja (bez bazy)", () => {
  it("jest powtarzalna – te same dane dają te same identyfikatory", () => {
    const again = transform(data, { now: NOW });
    expect(again.users.map((u) => u.id)).toEqual(plan.users.map((u) => u.id));
    expect(again.assignments.map((a) => a.id)).toEqual(plan.assignments.map((a) => a.id));
    expect(uuidV5("x")).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it("odrzuca duplikaty i sieroty z błędem, zostawiając starszy rekord", () => {
    expect(codes("congregation")).toContain("DUPLICATE_NAME");
    expect(codes("congregation")).toContain("INVALID_OVERDUE");
    expect(codes("user")).toEqual(expect.arrayContaining(["DUPLICATE_LOGIN", "ORPHAN_USER"]));
    expect(codes("terrain")).toEqual(expect.arrayContaining(["DUPLICATE_NUMBER", "INVALID_NUMBER", "ORPHAN_TERRAIN"]));
    expect(plan.congregations.map((c) => c.name)).toEqual(["Zbór Testowy", "Drugi Zbór"]);
    expect(plan.users.filter((u) => u.login === "jan")).toHaveLength(1);
  });

  it("mapuje role i stan konta ze starego permLevel", () => {
    const by = (login: string) => plan.users.find((u) => u.login === login)!;
    expect(by("root")).toMatchObject({ role: "SUPERADMIN", congregationId: null, isActive: true });
    expect(by("stary")).toMatchObject({ role: "PUBLISHER", isActive: false });
    expect(by("dziwny")).toMatchObject({ isActive: false, mustChangePassword: true });
    expect(codes("user")).toEqual(expect.arrayContaining(["INVALID_PERMLEVEL", "INVALID_PASSWORD_HASH", "UPPERCASE_LOGIN", "MISSING_NAME"]));
    expect(by("Anna").displayName).toBe("Anna");
  });

  it("zamienia atrybuty „Grupa: N;” na grupy, resztę zostawia w notatkach", () => {
    const jan = plan.users.find((u) => u.login === "jan")!;
    const stary = plan.users.find((u) => u.login === "stary")!;
    expect(plan.groups.map((g) => g.number).sort()).toEqual([1, 2]);
    expect(jan.groupId).toBe(plan.groups.find((g) => g.number === 1)!.id);
    expect(stary.notes).toBe("lektor");
    expect(plan.users.find((u) => u.login === "Anna")!.notes).toBeNull();
  });

  it("czyści tereny: miejscowości, mapa z iframe, współrzędne, kategorie, „nie zachodzić”", () => {
    const t101 = plan.territories.find((t) => t.number === "101")!;
    expect(t101.localities).toEqual(["Rynek", "Długa"]);
    expect(t101.mapUrl).toBe("https://www.google.com/maps/d/embed?mid=abc&z=14");
    expect([t101.latitude, t101.longitude]).toEqual([50.06, 19.94]);
    expect(plan.dnv.filter((d) => d.territoryId === t101.id).map((d) => d.address)).toEqual(["Długa 5", "Rynek 2"]);
    expect(plan.territories.find((t) => t.number === "301")!.category).toBe("VILLAGE");
    expect(codes("terrain")).toEqual(expect.arrayContaining(["INVALID_MAP_URL", "INVALID_COORDS", "MISSING_NAME", "UNKNOWN_STATUS"]));
  });

  it("scala historię z terrain.history i user.history bez duplikatów, z kontem zastępczym", () => {
    const t102 = plan.territories.find((t) => t.number === "102")!;
    const hist = plan.assignments.filter((a) => a.territoryId === t102.id);
    // 2025-03 z obu źródeł (raz), 2023 od usuniętej osoby, 2024 tylko w user.history.
    expect(hist).toHaveLength(3);
    const placeholder = plan.users.find((u) => u.mongoId === null)!;
    expect(placeholder).toMatchObject({ archived: true, isActive: false });
    const fromDeleted = hist.find((a) => a.userId === placeholder.id)!;
    expect(fromDeleted.returnedAt!.getTime()).toBe(fromDeleted.assignedAt.getTime()); // zwrot przed wypożyczeniem → wyrównany
    expect(codes()).toEqual(expect.arrayContaining(["UNKNOWN_USER", "RETURN_BEFORE_BORROW", "HISTORY_ONLY_IN_USER", "STALE_USER_TERRAIN"]));
    const open = plan.assignments.filter((a) => a.status === "OPEN");
    expect(open).toHaveLength(2); // 101 (Jan) i 301 (usunięty użytkownik → zastępczy)
  });

  it("wiąże historię zmian z terenem tylko gdy numer jest jednoznaczny", () => {
    expect(plan.history).toHaveLength(2);
    expect(plan.history[1]!.territoryId).toBe(plan.territories.find((t) => t.number === "101")!.id);
    expect(plan.history[0]!.territoryId).toBeNull();
  });

  it("podsumowanie zgadza się z liczbami", () => {
    const s = summarize(plan, data);
    expect(s.congregations).toEqual({ source: 3, imported: 2, rejected: 1 });
    expect(s.territories.imported + s.territories.rejected).toBe(7);
  });
});

describe("ładowanie do PostgreSQL i weryfikacja F.5", () => {
  const host = process.env.TEST_PG ?? "localhost:5440";
  const admin = process.env.TEST_PG_ADMIN_URL ?? `postgres://postgres@${host}/postgres`;
  const dbName = "fieldmanager_migration_test";
  const url = `postgres://fm_owner:fm_owner_dev@${host}/${dbName}`;

  beforeAll(async () => {
    const c = new pg.Client({ connectionString: admin });
    await c.connect();
    await c.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await c.query(`CREATE DATABASE ${dbName} OWNER fm_owner`);
    await c.end();
    await migrate(url, () => {});
  }, 120_000);
  afterAll(async () => {
    const c = new pg.Client({ connectionString: admin });
    await c.connect();
    await c.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await c.end();
  });

  it("tryb próbny niczego nie zostawia w tabelach docelowych, ale zapisuje raport", async () => {
    await load(url, plan, data, { dryRun: true, summary: {} });
    const c = new pg.Client({ connectionString: url });
    await c.connect();
    expect((await c.query("SELECT count(*)::int n FROM congregations")).rows[0].n).toBe(0);
    expect((await c.query("SELECT count(*)::int n FROM migration.issues")).rows[0].n).toBe(plan.issues.length);
    await c.end();
  });

  it("ładuje wszystko w jednej transakcji, weryfikacja F.5 i Z7 przechodzą", async () => {
    await load(url, plan, data, { dryRun: false, summary: {} });
    const result = await verify(url, plan, data);
    expect(result.checks.filter((c) => !c.ok)).toEqual([]);
    const db = createDatabase(url, 2);
    expect(await verifyAssignments(db.db)).toEqual([]);
    await db.close();
  });

  it("drugie załadowanie do niepustej bazy jest odrzucane", async () => {
    await expect(load(url, plan, data, { dryRun: false, summary: {} })).rejects.toThrow(/zawiera już dane/);
  });
});
