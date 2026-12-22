// T2, T6 i test właściwości T5: integralność bazy, równoczesność, losowe serie operacji.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { verifyAssignments } from "../services/report";
import { makeCongregation, setupTestApp, type Fixture, type TestApp } from "./helpers";

let t: TestApp;
/** Tekst błędu PostgreSQL (Drizzle opakowuje go w DrizzleQueryError.cause). */
async function pgError(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    const c = (e as { cause?: { message?: string; constraint?: string; code?: string } }).cause;
    return `${(e as Error).message} | ${c?.message} | ${c?.constraint} | ${c?.code}`;
  }
  throw new Error("Oczekiwano błędu bazy");
}
beforeAll(() => {
  t = setupTestApp();
});
afterAll(() => t.close());

describe("integralność bazy (T2)", () => {
  it("dziennik jest tylko do dopisywania – także dla właściciela schematu", async () => {
    const f = await makeCongregation(t);
    await f.territory("101");
    for (const db of [t.db, t.ownerDb]) {
      await expect(db.execute(sql`UPDATE activity_events SET event_type = event_type WHERE congregation_id = ${f.cid}`)).rejects.toThrow();
      await expect(db.execute(sql`DELETE FROM activity_events WHERE congregation_id = ${f.cid}`)).rejects.toThrow();
    }
    await expect(t.ownerDb.execute(sql`TRUNCATE activity_events CASCADE`)).rejects.toThrow();
  });

  it("rola aplikacji nie ma DELETE na danych domenowych ani DDL", async () => {
    expect(await pgError(t.db.execute(sql`DELETE FROM territories WHERE false`))).toMatch(/42501/);
    await expect(t.db.execute(sql`CREATE TABLE hack (id int)`)).rejects.toThrow();
  });

  it("baza blokuje drugi otwarty przydział i przydział między zborami", async () => {
    const a = await makeCongregation(t);
    const b = await makeCongregation(t);
    const id = await a.territory("101");
    const insert = (cid: string, userId: string) =>
      t.ownerDb.execute(sql`INSERT INTO assignments (congregation_id, territory_id, user_id, assigned_at)
        VALUES (${cid}, ${id}, ${userId}, now())`);
    await insert(a.cid, a.users.pub1.id);
    expect(await pgError(insert(a.cid, a.users.pub2.id))).toMatch(/assignments_one_open_per_territory/);
    await expect(insert(b.cid, b.users.pub1.id)).rejects.toThrow(); // teren z innego zboru (FK złożony)
  });

  it("CHECK pilnuje spójności statusu i dat przydziału", async () => {
    const a = await makeCongregation(t);
    const id = await a.territory("101");
    expect(await pgError(
      t.ownerDb.execute(sql`INSERT INTO assignments (congregation_id, territory_id, user_id, status, assigned_at)
        VALUES (${a.cid}, ${id}, ${a.users.pub1.id}, 'RETURNED', now())`),
    )).toMatch(/assignments_status_consistency/);
    expect(await pgError(
      t.ownerDb.execute(sql`INSERT INTO assignments (congregation_id, territory_id, user_id, status, assigned_at, returned_at)
        VALUES (${a.cid}, ${id}, ${a.users.pub1.id}, 'RETURNED', now(), now() - interval '1 day')`),
    )).toMatch(/assignments_dates_order/);
  });

  it("superadmin nie może mieć zboru, a użytkownik zboru musi go mieć", async () => {
    expect(await pgError(
      t.ownerDb.execute(sql`INSERT INTO users (display_name, login, password_hash, role)
        VALUES ('X', ${"x" + Date.now()}, 'h', 'PUBLISHER')`),
    )).toMatch(/users_superadmin_without_congregation/);
  });
});

describe("równoczesność (T6)", () => {
  it("20 równoległych przydziałów tego samego terenu → dokładnie 1 sukces", async () => {
    const f = await makeCongregation(t);
    const id = await f.territory("101");
    const c = await f.as("assistant");
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        c.post(`${f.base}/territories/${id}/assign`, { userId: i % 2 ? f.users.pub1.id : f.users.pub2.id }, true),
      ),
    );
    const statuses = results.map((r) => r.status);
    expect(statuses.filter((s) => s === 201)).toHaveLength(1);
    expect(statuses.filter((s) => s === 409)).toHaveLength(19);
    const n = await t.db.execute(sql`SELECT count(*)::int AS n FROM assignments WHERE territory_id = ${id}`);
    expect((n.rows[0] as { n: number }).n).toBe(1);
  });

  it("równoczesne cofnięcie tego samego zdarzenia → 1 sukces", async () => {
    const f = await makeCongregation(t);
    const id = await f.territory("101");
    const c = await f.as("admin");
    await c.post(`${f.base}/territories/${id}/assign`, { userId: f.users.pub1.id }, true);
    const ev = (
      await t.db.execute(sql`SELECT id FROM activity_events WHERE congregation_id = ${f.cid}
        AND event_type = 'TERRITORY_ASSIGNED'`)
    ).rows[0] as { id: number };
    const results = await Promise.all(
      Array.from({ length: 8 }, () => c.post(`${f.base}/events/${ev.id}/revert`, { reason: "test równoległy" }, true)),
    );
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(7);
  });

  it("zwrot i cofnięcie przydziału naraz zostawiają spójny stan", async () => {
    const f = await makeCongregation(t);
    const c = await f.as("admin");
    for (let round = 0; round < 5; round++) {
      const id = await f.territory(String(200 + round));
      await c.post(`${f.base}/territories/${id}/assign`, { userId: f.users.pub1.id }, true);
      const ev = (
        await t.db.execute(sql`SELECT id FROM activity_events WHERE territory_id = ${id} AND event_type = 'TERRITORY_ASSIGNED'`)
      ).rows[0] as { id: number };
      const [ret, rev] = await Promise.all([
        c.post(`${f.base}/territories/${id}/return`, {}, true),
        c.post(`${f.base}/events/${ev.id}/revert`, { reason: "wyścig" }, true),
      ]);
      expect([ret.status, rev.status].filter((s) => s === 200)).toHaveLength(1);
    }
    expect(await verifyAssignments(t.db, f.cid)).toEqual([]);
  });
});

describe("test właściwości: losowe serie operacji i cofnięć (T5)", () => {
  it("po 150 losowych operacjach stan zgadza się z dziennikiem i inwarianty są spełnione", async () => {
    const f: Fixture = await makeCongregation(t);
    const c = await f.as("admin");
    const territories = [];
    for (let i = 0; i < 6; i++) territories.push(await f.territory(String(300 + i), { category: "VILLAGE" }));
    const people = [f.users.pub1.id, f.users.pub2.id, f.users.pub3.id];
    let seed = 42;
    const rnd = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed % n;
    };
    const outcomes: Record<string, number> = {};
    for (let i = 0; i < 150; i++) {
      const terr = territories[rnd(territories.length)]!;
      const op = rnd(5);
      let res;
      if (op === 0 || op === 1) res = await c.post(`${f.base}/territories/${terr}/assign`, { userId: people[rnd(3)] }, true);
      else if (op === 2) res = await c.post(`${f.base}/territories/${terr}/return`, {}, true);
      else if (op === 3) res = await c.post(`${f.base}/territories/${terr}/transfer`, { toUserId: people[rnd(3)] }, true);
      else {
        const evs = (
          await t.db.execute(sql`SELECT id FROM activity_events WHERE congregation_id = ${f.cid}
            AND entity_type = 'ASSIGNMENT' AND reverts_event_id IS NULL ORDER BY id DESC LIMIT 5`)
        ).rows as { id: number }[];
        const pick = evs[rnd(Math.max(evs.length, 1))];
        if (!pick) continue;
        res = await c.post(`${f.base}/events/${pick.id}/revert`, { reason: "losowo" }, true);
      }
      expect([200, 201, 400, 409, 422]).toContain(res.status);
      outcomes[`${op}:${res.status}`] = (outcomes[`${op}:${res.status}`] ?? 0) + 1;
    }
    // Inwariant 1: odtworzenie ze zdarzeń = tabela.
    expect(await verifyAssignments(t.db, f.cid)).toEqual([]);
    // Inwariant 2: najwyżej jeden otwarty przydział na teren.
    const dup = await t.db.execute(sql`SELECT territory_id FROM assignments WHERE congregation_id = ${f.cid}
      AND status = 'OPEN' GROUP BY territory_id HAVING count(*) > 1`);
    expect(dup.rows).toEqual([]);
    // Inwariant 3: każde zdarzenie cofnięte najwyżej raz (UNIQUE) i cofnięcie wskazuje wcześniejsze zdarzenie.
    const bad = await t.db.execute(sql`SELECT id FROM activity_events WHERE reverts_event_id >= id`);
    expect(bad.rows).toEqual([]);
    // Seria faktycznie ćwiczyła sukcesy i konflikty.
    expect(Object.keys(outcomes).some((k) => k.endsWith(":200") || k.endsWith(":201"))).toBe(true);
    expect(Object.keys(outcomes).some((k) => k.endsWith(":409"))).toBe(true);
  });
});
