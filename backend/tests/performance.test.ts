// T8 (część wydajnościowa): listy przy 1000 terenach i 500 użytkownikach mieszczą się w budżecie czasu.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { makeCongregation, setupTestApp, type Fixture, type TestApp } from "./helpers";

let t: TestApp;
let f: Fixture;
beforeAll(async () => {
  t = setupTestApp();
  f = await makeCongregation(t);
  await t.ownerDb.execute(sql`
    INSERT INTO users (congregation_id, display_name, login, password_hash, role)
    SELECT ${f.cid}, 'Głosiciel ' || g, 'perf-' || ${f.cid}::text || '-' || g, 'x', 'PUBLISHER'
    FROM generate_series(1, 500) g`);
  await t.ownerDb.execute(sql`
    INSERT INTO territories (congregation_id, number, category, localities, latitude, longitude)
    SELECT ${f.cid}, g::text, (CASE WHEN g < 300 THEN 'CITY' WHEN g < 500 THEN 'VILLAGE' ELSE 'COMMERCIAL' END)::territory_category,
           ARRAY['Ulica ' || g], 50 + (g % 40) * 0.001, 19 + (g / 40) * 0.001
    FROM generate_series(1, 1000) g`);
  // Historia: 5 zwrotów na teren, 300 otwartych przydziałów.
  await t.ownerDb.execute(sql`
    INSERT INTO assignments (congregation_id, territory_id, user_id, status, assigned_at, returned_at, source)
    SELECT ${f.cid}, tr.id, u.id, 'RETURNED', now() - (k * 100 + 60) * interval '1 day', now() - k * 100 * interval '1 day', 'legacy'
    FROM (SELECT id, row_number() OVER () rn FROM territories WHERE congregation_id = ${f.cid}) tr
    CROSS JOIN generate_series(1, 5) k
    JOIN LATERAL (SELECT id FROM users WHERE congregation_id = ${f.cid} AND login LIKE 'perf-%'
                  ORDER BY id OFFSET ((tr.rn * 7 + k) % 500) LIMIT 1) u ON true`);
  await t.ownerDb.execute(sql`
    INSERT INTO assignments (congregation_id, territory_id, user_id, status, assigned_at, source)
    SELECT ${f.cid}, tr.id, u.id, 'OPEN', now() - (tr.rn % 200) * interval '1 day', 'legacy'
    FROM (SELECT id, row_number() OVER () rn FROM territories WHERE congregation_id = ${f.cid} LIMIT 300) tr
    JOIN LATERAL (SELECT id FROM users WHERE congregation_id = ${f.cid} AND login LIKE 'perf-%'
                  ORDER BY id OFFSET (tr.rn % 500) LIMIT 1) u ON true`);
  await t.ownerDb.execute(sql`ANALYZE`);
}, 120_000);
afterAll(() => t.close());

async function timed(url: string) {
  const c = await f.as("admin");
  await c.get(url); // rozgrzewka
  const start = performance.now();
  const res = await c.get(url);
  return { ms: performance.now() - start, res };
}

describe("wydajność list (1000 terenów, 500 osób, ~5300 przydziałów)", () => {
  it.each([
    ["lista terenów", "/territories"],
    ["dostępne do przydziału", "/lists/available"],
    ["dostępne z terenem bazowym", "/lists/available?base=__BASE__"],
    ["do zwrotu", "/lists/borrowed"],
    ["zaległe", "/lists/overdue"],
    ["głosiciele", "/users"],
    ["statystyki", "/statistics"],
    ["dziennik", "/events"],
  ])("%s < 1500 ms", async (_name, path) => {
    let url = `${f.base}${path}`;
    if (url.includes("__BASE__")) {
      const r = await t.db.execute(sql`SELECT id FROM territories WHERE congregation_id = ${f.cid} AND number = '1'`);
      url = url.replace("__BASE__", (r.rows[0] as { id: string }).id);
    }
    const { ms, res } = await timed(url);
    expect(res.status).toBe(200);
    expect(ms).toBeLessThan(1500);
  });
});
