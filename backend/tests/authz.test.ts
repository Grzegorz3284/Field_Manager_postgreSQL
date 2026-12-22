// T3: macierz autoryzacji – rola × endpoint × swój/cudzy zbór; regresje S01–S06, S12, S13.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { PERMISSIONS, ROLE_RANK, type Permission, type Role } from "../shared";
import { makeCongregation, setupTestApp, type Fixture, type TestApp } from "./helpers";

let t: TestApp;
let a: Fixture;
let b: Fixture;
let terrA: string;
beforeAll(async () => {
  t = setupTestApp();
  a = await makeCongregation(t);
  b = await makeCongregation(t);
  terrA = await a.territory("101");
});
afterAll(() => t.close());

const ROLE_OF = { pub1: "PUBLISHER", assistant: "ASSISTANT", admin: "CONGREGATION_ADMIN" } as const;

/** Reprezentatywny endpoint dla każdego uprawnienia (tylko odczyty – bez skutków ubocznych). */
const READ_ENDPOINTS: [Permission, (f: Fixture) => string][] = [
  ["territory.list", (f) => `${f.base}/territories`],
  ["user.list", (f) => `${f.base}/users`],
  ["group.read", (f) => `${f.base}/groups`],
  ["events.read", (f) => `${f.base}/events`],
  ["statistics.read", (f) => `${f.base}/statistics`],
  ["assignment.assign", (f) => `${f.base}/lists/available`],
  ["assignment.return", (f) => `${f.base}/lists/borrowed`],
  ["assignment.overdueList", (f) => `${f.base}/lists/overdue`],
  ["myTerritories.read", (f) => `${f.base}/me/territories`],
  ["congregation.read", (f) => `${f.base}`],
];

describe("macierz uprawnień (generowana z roles.ts)", () => {
  for (const [permission, url] of READ_ENDPOINTS) {
    for (const who of Object.keys(ROLE_OF) as (keyof typeof ROLE_OF)[]) {
      const role: Role = ROLE_OF[who];
      const allowed = ROLE_RANK[role] >= ROLE_RANK[PERMISSIONS[permission]];
      it(`${role} ${allowed ? "ma" : "nie ma"} dostępu: ${permission}`, async () => {
        const c = await a.as(who);
        const res = await c.get(url(a));
        expect(res.status).toBe(allowed ? 200 : 403);
      });
    }
  }

  it("nikt ze zboru A nie widzi danych zboru B (S04)", async () => {
    for (const who of ["pub1", "assistant", "admin"] as const) {
      const c = await a.as(who);
      for (const [, url] of READ_ENDPOINTS) {
        expect((await c.get(url(b))).status).toBe(403);
      }
    }
  });

  it("nie da się odczytać terenu innego zboru przez podmianę id w URL", async () => {
    const c = await b.as("admin");
    expect((await c.get(`${b.base}/territories/${terrA}`)).status).toBe(404);
  });

  it("bez sesji wszystko poza logowaniem i podglądem publicznym zwraca 401", async () => {
    const { Client } = await import("./helpers");
    const anon = new Client(t.app);
    for (const [, url] of READ_ENDPOINTS) expect((await anon.get(url(a))).status).toBe(401);
  });
});

describe("ochrona przed eskalacją (S01–S03, S05)", () => {
  it("głosiciel nie zmieni sobie roli ani danych innych (S02)", async () => {
    const c = await a.as("pub1");
    const res = await c.patch(`${a.base}/users/${a.users.pub1.id}`, { version: 1, role: "CONGREGATION_ADMIN" });
    expect(res.status).toBe(403);
  });

  it("administrator zboru nie zmieni własnej roli i nie nada superadmina", async () => {
    const c = await a.as("admin");
    const self = (await c.get(`${a.base}/users/${a.users.admin.id}`)).body;
    expect((await c.patch(`${a.base}/users/${a.users.admin.id}`, { version: self.version, role: "PUBLISHER" })).status).toBe(403);
    const other = (await c.get(`${a.base}/users/${a.users.pub2.id}`)).body;
    const res = await c.patch(`${a.base}/users/${a.users.pub2.id}`, { version: other.version, role: "SUPERADMIN" });
    expect(res.status).toBe(403);
    const created = await c.post(`${a.base}/users`, { displayName: "X Y", login: `x-${Date.now()}`, role: "SUPERADMIN" });
    expect([400, 403]).toContain(created.status);
  });

  it("pomocnik nie tworzy kont i nie resetuje haseł (S03)", async () => {
    const c = await a.as("assistant");
    expect((await c.post(`${a.base}/users`, { displayName: "X", login: `y-${Date.now()}`, role: "PUBLISHER" })).status).toBe(403);
    expect((await c.post(`${a.base}/users/${a.users.pub1.id}/reset-password`)).status).toBe(403);
  });

  it("admin zboru A nie zresetuje hasła użytkownika zboru B", async () => {
    const c = await a.as("admin");
    expect((await c.post(`${a.base}/users/${b.users.pub1.id}/reset-password`)).status).toBe(404);
    expect((await c.post(`${b.base}/users/${b.users.pub1.id}/reset-password`)).status).toBe(403);
  });

  it("nie przyjmuje obiektów zamiast identyfikatorów (S05 – brak injection)", async () => {
    const c = await a.as("admin");
    const res = await c.get(`${a.base}/users?groupId=${encodeURIComponent('{"$ne":null}')}`);
    expect(res.status).toBe(400);
    const res2 = await c.post(`${a.base}/territories/${terrA}/assign`, { userId: { $ne: null } }, true);
    expect(res2.status).toBe(400);
  });

  it("wyszukiwanie traktuje znaki specjalne dosłownie (S07)", async () => {
    const c = await a.as("admin");
    const res = await c.get(`${a.base}/territories?q=${encodeURIComponent("(a+)+$%_")}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });

  it("dziennik jest nieusuwalny – nie ma endpointu usuwania historii (S06)", async () => {
    const c = await a.as("admin");
    expect((await c.delete(`${a.base}/events`)).status).toBe(404);
    expect((await c.post("/api/v1/terrain/deletechanges")).status).toBe(404);
  });

  it("głosiciel widzi szczegóły tylko swojego terenu, z adresami „nie zachodzić” i bez historii", async () => {
    const t2 = await a.territory("102");
    const admin = await a.as("admin");
    await admin.post(`${a.base}/territories/${t2}/dnv`, { address: "Długa 5" });
    const pub = await a.as("pub2");
    expect((await pub.get(`${a.base}/territories/${t2}`)).status).toBe(403);
    await admin.post(`${a.base}/territories/${t2}/assign`, { userId: a.users.pub2.id }, true);
    const res = await pub.get(`${a.base}/territories/${t2}`);
    expect(res.status).toBe(200);
    expect(res.body.dnv).toHaveLength(1);
    expect(res.body.history).toBeNull();
  });

  it("pomocnik nie widzi zdarzeń bezpieczeństwa, admin tak", async () => {
    const assistant = await a.as("assistant");
    const ev1 = (await assistant.get(`${a.base}/events?limit=200`)).body as { security: boolean }[];
    expect(ev1.some((e) => e.security)).toBe(false);
    const admin = await a.as("admin");
    const ev2 = (await admin.get(`${a.base}/events?limit=200`)).body as { security: boolean }[];
    expect(ev2.some((e) => e.security)).toBe(true);
  });
});

describe("superadministrator", () => {
  it("wchodzi do zboru tylko z wpisem w dzienniku", async () => {
    const { PASSWORD, Client } = await import("./helpers");
    const { hashPassword } = await import("../utils/password");
    const login = `root-${Date.now()}`;
    await t.ownerDb.execute(sql`INSERT INTO users (display_name, login, password_hash, role)
      VALUES ('Root', ${login}, ${await hashPassword(PASSWORD)}, 'SUPERADMIN')`);
    const c = new Client(t.app);
    await c.login(login);
    expect((await c.get(`${a.base}/territories`)).status).toBe(200);
    const ev = await t.db.execute(sql`SELECT count(*)::int AS n FROM activity_events
      WHERE congregation_id = ${a.cid} AND event_type = 'CONGREGATION_ACCESSED'`);
    expect((ev.rows[0] as { n: number }).n).toBeGreaterThanOrEqual(1);
  });
});
