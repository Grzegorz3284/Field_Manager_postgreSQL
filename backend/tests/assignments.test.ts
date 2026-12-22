// T4: przydział, zwrot, listy operacyjne – zachowanie zgodne ze starą aplikacją.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { eventsOf, makeCongregation, setupTestApp, type Fixture, type TestApp } from "./helpers";

let t: TestApp;
beforeAll(() => {
  t = setupTestApp();
});
afterAll(() => t.close());

describe("przydział i zwrot (F30, F31)", () => {
  let f: Fixture;
  let terr: string;
  beforeAll(async () => {
    f = await makeCongregation(t);
    terr = await f.territory("101");
  });

  it("przydziela dostępny teren i zapisuje dokładnie jedno zdarzenie w tej samej transakcji", async () => {
    const c = await f.as("assistant");
    const before = (await eventsOf(t, f.cid)).length;
    const res = await c.post(`${f.base}/territories/${terr}/assign`, { userId: f.users.pub1.id }, true);
    expect(res.status).toBe(201);
    const events = await eventsOf(t, f.cid);
    expect(events.length).toBe(before + 1);
    const ev = events.at(-1)!;
    expect(ev.event_type).toBe("TERRITORY_ASSIGNED");
    expect(ev.actor_user_id).toBe(f.users.assistant.id); // aktor z sesji, nie z body (S08)
    expect(ev.subject_user_id).toBe(f.users.pub1.id);
    expect(ev.territory_id).toBe(terr);
    const detail = await c.get(`${f.base}/territories/${terr}`);
    expect(detail.body.status).toBe("ASSIGNED");
    expect(detail.body.current.userId).toBe(f.users.pub1.id);
  });

  it("odmawia drugiego przydziału tego samego terenu z czytelnym komunikatem", async () => {
    const c = await f.as("assistant");
    const res = await c.post(`${f.base}/territories/${terr}/assign`, { userId: f.users.pub2.id }, true);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("TERRITORY_ALREADY_ASSIGNED");
    expect(res.body.title).toMatch(/101/);
  });

  it("wymaga klucza idempotencji i powtórzone żądanie nie wykonuje operacji drugi raz", async () => {
    const terr2 = await f.territory("102");
    const c = await f.as("assistant");
    const noKey = await c.post(`${f.base}/territories/${terr2}/assign`, { userId: f.users.pub2.id });
    expect(noKey.status).toBe(400);
    const key = `test-${Date.now()}-abc`;
    const first = await c.post(`${f.base}/territories/${terr2}/assign`, { userId: f.users.pub2.id }, key);
    const second = await c.post(`${f.base}/territories/${terr2}/assign`, { userId: f.users.pub2.id }, key);
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(second.headers["idempotent-replayed"]).toBe("true");
    expect(second.body).toEqual(first.body);
    const count = await t.db.execute(sql`SELECT count(*)::int AS n FROM assignments WHERE territory_id = ${terr2}`);
    expect((count.rows[0] as { n: number }).n).toBe(1);
    const reuse = await c.post(`${f.base}/territories/${terr2}/return`, {}, key);
    expect(reuse.status).toBe(422);
  });

  it("zwraca teren, a lista dostępnych zaczyna się od najdawniej zwróconych", async () => {
    const g = await makeCongregation(t);
    const ids = [await g.territory("201"), await g.territory("202"), await g.territory("203")];
    const c = await g.as("assistant");
    // Kolejność zwrotów: 202, 201 (203 nigdy nieprzydzielony → pierwszy na liście, jak returned=0 w starej app).
    for (const id of [ids[1]!, ids[0]!]) {
      await c.post(`${g.base}/territories/${id}/assign`, { userId: g.users.pub1.id }, true);
      const r = await c.post(`${g.base}/territories/${id}/return`, {}, true);
      expect(r.status).toBe(200);
    }
    const list = (await c.get(`${g.base}/lists/available`)).body as { number: string; order: number | null }[];
    expect(list.map((x) => x.number)).toEqual(["203", "202", "201"]);
    expect(list.map((x) => x.order)).toEqual([1, 2, 3]);
    const notAssigned = await c.post(`${g.base}/territories/${ids[2]}/return`, {}, true);
    expect(notAssigned.status).toBe(409);
  });

  it("nie przydziela terenu nieaktywnemu ani obcemu użytkownikowi", async () => {
    const g = await makeCongregation(t);
    const other = await makeCongregation(t);
    const id = await g.territory("301", { category: "VILLAGE" });
    const admin = await g.as("admin");
    const foreign = await admin.post(`${g.base}/territories/${id}/assign`, { userId: other.users.pub1.id }, true);
    expect(foreign.status).toBe(404);
    const u = (await admin.get(`${g.base}/users/${g.users.pub3.id}`)).body;
    await admin.patch(`${g.base}/users/${g.users.pub3.id}`, { version: u.version, isActive: false });
    const inactive = await admin.post(`${g.base}/territories/${id}/assign`, { userId: g.users.pub3.id }, true);
    expect(inactive.status).toBe(409);
  });

  it("filtruje po kategorii i promieniu od terenu bazowego (wioski bez limitu)", async () => {
    const g = await makeCongregation(t);
    const baseT = await g.territory("101", { latitude: 50.0, longitude: 19.0 });
    await g.territory("102", { latitude: 50.005, longitude: 19.0 }); // ~0.56 km
    await g.territory("103", { latitude: 50.05, longitude: 19.0 }); // ~5.6 km – poza promieniem
    await g.territory("301", { category: "VILLAGE", latitude: 50.2, longitude: 19.0 }); // wioska – zawsze
    await g.territory("501", { category: "COMMERCIAL" }); // bez współrzędnych – zawsze
    const c = await g.as("assistant");
    const near = (await c.get(`${g.base}/lists/available?base=${baseT}`)).body as { number: string; distanceKm: number | null }[];
    expect(near.map((x) => x.number).sort()).toEqual(["101", "102", "301", "501"]);
    expect(near.find((x) => x.number === "102")!.distanceKm).toBeCloseTo(0.56, 1);
    const villages = (await c.get(`${g.base}/lists/available?categories=VILLAGE`)).body as { number: string }[];
    expect(villages.map((x) => x.number)).toEqual(["301"]);
  });

  it("oznacza zaległe tereny i buduje listę osób z telefonem oraz CSV", async () => {
    const g = await makeCongregation(t);
    const id = await g.territory("111");
    const assistant = await g.as("assistant");
    const admin = await g.as("admin");
    const { assignmentId } = (await assistant.post(`${g.base}/territories/${id}/assign`, { userId: g.users.pub1.id }, true)).body;
    const old = new Date(Date.now() - 40 * 86_400_000).toISOString(); // próg zboru = 30 dni
    expect((await admin.patch(`${g.base}/assignments/${assignmentId}/dates`, { assignedAt: old })).status).toBe(204);
    const borrowed = (await assistant.get(`${g.base}/lists/borrowed`)).body as { overdue: boolean; daysOut: number }[];
    expect(borrowed[0]!.overdue).toBe(true);
    expect(borrowed[0]!.daysOut).toBeGreaterThanOrEqual(40);
    const overdue = (await assistant.get(`${g.base}/lists/overdue`)).body;
    expect(overdue).toHaveLength(1);
    expect(overdue[0].phone).toBe("600 000 000");
    const csv = await assistant.get(`${g.base}/lists/overdue.csv`);
    expect(csv.headers["content-type"]).toMatch(/text\/csv/);
    expect(csv.text).toMatch(/lp;nazwisko;telefon;tereny/);
    expect(csv.text).toMatch(/111/);
  });

  it("przekazuje teren innej osobie w jednym kroku (MOVE)", async () => {
    const g = await makeCongregation(t);
    const id = await g.territory("121");
    const c = await g.as("assistant");
    await c.post(`${g.base}/territories/${id}/assign`, { userId: g.users.pub1.id }, true);
    const res = await c.post(`${g.base}/territories/${id}/transfer`, { toUserId: g.users.pub2.id }, true);
    expect(res.status).toBe(201);
    const detail = (await c.get(`${g.base}/territories/${id}`)).body;
    expect(detail.current.userId).toBe(g.users.pub2.id);
    expect(detail.history.map((h: { status: string }) => h.status).sort()).toEqual(["OPEN", "RETURNED"]);
  });

  it("głosiciel widzi swoje tereny na liście „Moje tereny”", async () => {
    const g = await makeCongregation(t);
    const id = await g.territory("131");
    await (await g.as("assistant")).post(`${g.base}/territories/${id}/assign`, { userId: g.users.pub2.id }, true);
    const mine = (await (await g.as("pub2")).get(`${g.base}/me/territories`)).body;
    expect(mine.map((x: { territoryNumber: string }) => x.territoryNumber)).toEqual(["131"]);
  });

  it("archiwizacja terenu przydzielonego jest zablokowana; wolny archiwizuje się i można go przywrócić", async () => {
    const g = await makeCongregation(t);
    const id = await g.territory("141");
    const admin = await g.as("admin");
    await admin.post(`${g.base}/territories/${id}/assign`, { userId: g.users.pub1.id }, true);
    expect((await admin.post(`${g.base}/territories/${id}/archive`)).status).toBe(409);
    await admin.post(`${g.base}/territories/${id}/return`, {}, true);
    expect((await admin.post(`${g.base}/territories/${id}/archive`)).status).toBe(204);
    const dup = await admin.post(`${g.base}/territories`, { number: "141", category: "CITY", localities: ["X"] });
    expect(dup.status).toBe(201); // numer zwolniony po archiwizacji
    const restore = await admin.post(`${g.base}/territories/${id}/restore`);
    expect(restore.status).toBe(409);
    expect(restore.body.code).toBe("TERRITORY_NUMBER_TAKEN");
  });

  it("odrzuca niebezpieczny link do mapy, akceptuje wklejony kod iframe z dozwolonego hosta (S11)", async () => {
    const g = await makeCongregation(t);
    const admin = await g.as("admin");
    const bad = await admin.post(`${g.base}/territories`, {
      number: "151",
      category: "CITY",
      localities: ["X"],
      mapUrl: "javascript:alert(1)",
    });
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe("INVALID_MAP_URL");
    const ok = await admin.post(`${g.base}/territories`, {
      number: "152",
      category: "CITY",
      localities: ["X"],
      mapUrl: '<iframe src="https://www.google.com/maps/d/embed?mid=abc&amp;z=14" width="640"></iframe>',
    });
    expect(ok.status).toBe(201);
    const detail = (await admin.get(`${g.base}/territories/${ok.body.id}`)).body;
    expect(detail.mapUrl).toBe("https://www.google.com/maps/d/embed?mid=abc&z=14");
  });

  it("udostępnia publiczny podgląd po tokenie i po starym adresie zbór/numer", async () => {
    const g = await makeCongregation(t, `Publiczny ${Date.now()}`);
    const id = await g.territory("161", { localities: ["Rynek", "Długa"] });
    const admin = await g.as("admin");
    const { publicToken } = (await admin.get(`${g.base}/territories/${id}`)).body;
    const { Client } = await import("./helpers");
    const anon = new Client(t.app);
    const byToken = await anon.get(`/api/v1/public/territories/${publicToken}`);
    expect(byToken.status).toBe(200);
    expect(byToken.body).toEqual({ number: "161", localities: ["Rynek", "Długa"], mapUrl: null });
    const congregationName = (await admin.get(`${g.base}`)).body.name;
    const legacy = await anon.get(`/api/v1/public/legacy/${encodeURIComponent(congregationName)}/161`);
    expect(legacy.status).toBe(200);
    expect(legacy.body.token).toBe(publicToken);
  });
});

describe("statystyki (F37)", () => {
  it("liczy osoby bez terenu teraz i nigdy, w zakresie zboru", async () => {
    const g = await makeCongregation(t);
    const other = await makeCongregation(t);
    const id = await g.territory("101");
    const c = await g.as("assistant");
    await c.post(`${g.base}/territories/${id}/assign`, { userId: g.users.pub1.id }, true);
    await c.post(`${g.base}/territories/${id}/return`, {}, true);
    const stats = (await (await g.as("admin")).get(`${g.base}/statistics`)).body;
    const names = (xs: { userId: string }[]) => xs.map((x) => x.userId).sort();
    expect(names(stats.withoutTerritoryNow)).toEqual([g.users.pub1.id]);
    expect(names(stats.neverHadTerritory)).toEqual(
      [g.users.assistant.id, g.users.pub2.id, g.users.pub3.id].sort(),
    );
    const all = JSON.stringify(stats);
    expect(all).not.toContain(other.users.pub1.id);
  });
});
