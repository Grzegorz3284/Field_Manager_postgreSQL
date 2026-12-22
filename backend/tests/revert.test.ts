// T5: cofanie operacji – każdy cofalny typ, konflikty, typy niecofalne, uprawnienia.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { EVENT_TYPES } from "../shared";
import { verifyAssignments } from "../services/report";
import { makeCongregation, setupTestApp, type Client, type Fixture, type TestApp } from "./helpers";

let t: TestApp;
beforeAll(() => {
  t = setupTestApp();
});
afterAll(() => t.close());

async function lastEvent(f: Fixture, type: string) {
  const r = await t.db.execute(sql`SELECT id FROM activity_events WHERE congregation_id = ${f.cid}
    AND event_type = ${type} ORDER BY id DESC LIMIT 1`);
  return Number((r.rows[0] as { id: number }).id);
}
const revert = (c: Client, f: Fixture, id: number, reason = "Pomyłka przy wprowadzaniu") =>
  c.post(`${f.base}/events/${id}/revert`, { reason }, true);

describe("cofanie przydziałów", () => {
  it("cofnięcie przydziału przywraca teren jako dostępny, a historia zostaje", async () => {
    const f = await makeCongregation(t);
    const id = await f.territory("101");
    const c = await f.as("assistant");
    const before = (await c.get(`${f.base}/territories/${id}`)).body;
    await c.post(`${f.base}/territories/${id}/assign`, { userId: f.users.pub1.id }, true);
    const ev = await lastEvent(f, "TERRITORY_ASSIGNED");
    const res = await revert(c, f, ev);
    expect(res.status).toBe(200);
    const after = (await c.get(`${f.base}/territories/${id}`)).body;
    expect(after.status).toBe("AVAILABLE");
    expect(after.lastReturn).toEqual(before.lastReturn);
    const rows = await t.db.execute(sql`SELECT status FROM assignments WHERE territory_id = ${id}`);
    expect(rows.rows).toEqual([{ status: "VOIDED" }]); // wiersz nie znika
    const events = (await c.get(`${f.base}/events?territoryId=${id}`)).body;
    expect(events[0].type).toBe("ASSIGNMENT_VOIDED");
    expect(events[0].revertsEventId).toBe(ev);
    expect(events[0].reason).toBe("Pomyłka przy wprowadzaniu");
    expect(events[1].revertedByEventId).toBe(events[0].id);
  });

  it("drugie cofnięcie tego samego zdarzenia kończy się 409, a cofnięcia nie da się cofnąć", async () => {
    const f = await makeCongregation(t);
    const id = await f.territory("101");
    const c = await f.as("admin");
    await c.post(`${f.base}/territories/${id}/assign`, { userId: f.users.pub1.id }, true);
    const ev = await lastEvent(f, "TERRITORY_ASSIGNED");
    expect((await revert(c, f, ev)).status).toBe(200);
    const again = await revert(c, f, ev);
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("ALREADY_REVERTED");
    const voided = await lastEvent(f, "ASSIGNMENT_VOIDED");
    expect((await revert(c, f, voided)).status).toBe(422);
  });

  it("cofnięcie zwrotu przywraca przydział; po nowym przydziale jest zablokowane z listą przyczyn", async () => {
    const f = await makeCongregation(t);
    const id = await f.territory("101");
    const c = await f.as("admin");
    await c.post(`${f.base}/territories/${id}/assign`, { userId: f.users.pub1.id }, true);
    await c.post(`${f.base}/territories/${id}/return`, {}, true);
    const returned = await lastEvent(f, "TERRITORY_RETURNED");

    await c.post(`${f.base}/territories/${id}/assign`, { userId: f.users.pub2.id }, true);
    const blocked = await revert(c, f, returned);
    expect(blocked.status).toBe(409);
    expect(blocked.body.code).toBe("REVERT_BLOCKED");
    expect(blocked.body.blockingEvents.map((e: { type: string }) => e.type)).toContain("TERRITORY_ASSIGNED");

    // LIFO: cofnięcie nowego przydziału odblokowuje cofnięcie zwrotu.
    expect((await revert(c, f, await lastEvent(f, "TERRITORY_ASSIGNED"))).status).toBe(200);
    expect((await revert(c, f, returned)).status).toBe(200);
    const detail = (await c.get(`${f.base}/territories/${id}`)).body;
    expect(detail.status).toBe("ASSIGNED");
    expect(detail.current.userId).toBe(f.users.pub1.id);
  });

  it("cofnięcie przydziału po zwrocie jest zablokowane", async () => {
    const f = await makeCongregation(t);
    const id = await f.territory("101");
    const c = await f.as("admin");
    await c.post(`${f.base}/territories/${id}/assign`, { userId: f.users.pub1.id }, true);
    const assigned = await lastEvent(f, "TERRITORY_ASSIGNED");
    await c.post(`${f.base}/territories/${id}/return`, {}, true);
    const res = await revert(c, f, assigned);
    expect(res.status).toBe(409);
    expect(res.body.blockingEvents[0].type).toBe("TERRITORY_RETURNED");
  });

  it("cofnięcie przekazania przywraca poprzedniego głosiciela", async () => {
    const f = await makeCongregation(t);
    const id = await f.territory("101");
    const c = await f.as("admin");
    await c.post(`${f.base}/territories/${id}/assign`, { userId: f.users.pub1.id }, true);
    await c.post(`${f.base}/territories/${id}/transfer`, { toUserId: f.users.pub2.id }, true);
    expect((await revert(c, f, await lastEvent(f, "TERRITORY_TRANSFERRED"))).status).toBe(200);
    const detail = (await c.get(`${f.base}/territories/${id}`)).body;
    expect(detail.current.userId).toBe(f.users.pub1.id);
    expect(await verifyAssignments(t.db, f.cid)).toEqual([]);
  });

  it("cofnięcie korekty dat przywraca poprzednie daty", async () => {
    const f = await makeCongregation(t);
    const id = await f.territory("101");
    const c = await f.as("admin");
    const { assignmentId } = (await c.post(`${f.base}/territories/${id}/assign`, { userId: f.users.pub1.id }, true)).body;
    const orig = (await c.get(`${f.base}/territories/${id}`)).body.current.assignedAt;
    await c.patch(`${f.base}/assignments/${assignmentId}/dates`, { assignedAt: "2026-01-10T10:00:00Z" });
    expect((await revert(c, f, await lastEvent(f, "ASSIGNMENT_DATES_CORRECTED"))).status).toBe(200);
    expect((await c.get(`${f.base}/territories/${id}`)).body.current.assignedAt).toBe(orig);
    expect(await verifyAssignments(t.db, f.cid)).toEqual([]);
  });
});

describe("cofanie zmian danych (porównanie trzystronne)", () => {
  it("cofa zmianę opisu, nawet gdy później zmieniono inne pole", async () => {
    const f = await makeCongregation(t);
    const id = await f.territory("101", { description: "stary opis" });
    const c = await f.as("admin");
    let v = (await c.get(`${f.base}/territories/${id}`)).body.version;
    v = (await c.patch(`${f.base}/territories/${id}`, { version: v, description: "nowy opis" })).body.version;
    const descEvent = await lastEvent(f, "TERRITORY_UPDATED");
    await c.patch(`${f.base}/territories/${id}`, { version: v, todoNote: "do zrobienia" });
    expect((await revert(c, f, descEvent)).status).toBe(200);
    const d = (await c.get(`${f.base}/territories/${id}`)).body;
    expect(d.description).toBe("stary opis");
    expect(d.todoNote).toBe("do zrobienia");
  });

  it("blokuje cofnięcie, gdy to samo pole zmieniono później", async () => {
    const f = await makeCongregation(t);
    const id = await f.territory("101", { description: "A" });
    const c = await f.as("admin");
    let v = (await c.get(`${f.base}/territories/${id}`)).body.version;
    v = (await c.patch(`${f.base}/territories/${id}`, { version: v, description: "B" })).body.version;
    const first = await lastEvent(f, "TERRITORY_UPDATED");
    await c.patch(`${f.base}/territories/${id}`, { version: v, description: "C" });
    const res = await revert(c, f, first);
    expect(res.status).toBe(409);
    expect(res.body.title).toMatch(/description/);
  });

  it("odrzuca edycję ze starą wersją (optimistic locking)", async () => {
    const f = await makeCongregation(t);
    const id = await f.territory("101");
    const c = await f.as("admin");
    const v = (await c.get(`${f.base}/territories/${id}`)).body.version;
    await c.patch(`${f.base}/territories/${id}`, { version: v, description: "X" });
    const stale = await c.patch(`${f.base}/territories/${id}`, { version: v, description: "Y" });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe("VERSION_CONFLICT");
  });

  it("cofa zmianę roli, utworzenie użytkownika, archiwizację terenu i adres „nie zachodzić”", async () => {
    const f = await makeCongregation(t);
    const c = await f.as("admin");
    // rola
    const u = (await c.get(`${f.base}/users/${f.users.pub1.id}`)).body;
    await c.patch(`${f.base}/users/${f.users.pub1.id}`, { version: u.version, role: "ASSISTANT" });
    expect((await revert(c, f, await lastEvent(f, "USER_ROLE_CHANGED"))).status).toBe(200);
    expect((await c.get(`${f.base}/users/${f.users.pub1.id}`)).body.role).toBe("PUBLISHER");
    // utworzenie użytkownika → archiwizacja
    const created = await c.post(`${f.base}/users`, { displayName: "Nowy Ktoś", login: `nowy-${Date.now()}`, role: "PUBLISHER" });
    expect((await revert(c, f, await lastEvent(f, "USER_CREATED"))).status).toBe(200);
    expect((await c.get(`${f.base}/users/${created.body.id}`)).body.archivedAt).not.toBeNull();
    // archiwizacja terenu → przywrócenie
    const id = await f.territory("101");
    await c.post(`${f.base}/territories/${id}/archive`);
    expect((await revert(c, f, await lastEvent(f, "TERRITORY_ARCHIVED"))).status).toBe(200);
    expect((await c.get(`${f.base}/territories/${id}`)).body.archivedAt).toBeNull();
    // „nie zachodzić”
    const dnv = (await c.post(`${f.base}/territories/${id}/dnv`, { address: "Długa 1" })).body.id;
    await c.delete(`${f.base}/territories/${id}/dnv/${dnv}`);
    expect((await revert(c, f, await lastEvent(f, "DNV_ENTRY_REMOVED"))).status).toBe(200);
    expect((await c.get(`${f.base}/territories/${id}`)).body.dnv).toHaveLength(1);
  });

  it("nie cofa utworzenia terenu, który ma historię przydziałów", async () => {
    const f = await makeCongregation(t);
    const id = await f.territory("101");
    const c = await f.as("admin");
    const created = await lastEvent(f, "TERRITORY_CREATED");
    await c.post(`${f.base}/territories/${id}/assign`, { userId: f.users.pub1.id }, true);
    await c.post(`${f.base}/territories/${id}/return`, {}, true);
    const res = await revert(c, f, created);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("HAS_DEPENDENTS");
  });
});

describe("zasady cofania", () => {
  it("odrzuca typy niecofalne (logowanie, zmiana hasła)", async () => {
    const f = await makeCongregation(t);
    const c = await f.as("admin");
    const res = await revert(c, f, await lastEvent(f, "AUTH_LOGIN_SUCCEEDED"));
    expect(res.status).toBe(422);
    expect(res.body.code).toBe("NOT_REVERSIBLE");
  });

  it("pomocnik cofa tylko własne operacje; admin wszystkie", async () => {
    const f = await makeCongregation(t);
    const id = await f.territory("101");
    const id2 = await f.territory("102");
    const admin = await f.as("admin");
    const assistant = await f.as("assistant");
    await admin.post(`${f.base}/territories/${id}/assign`, { userId: f.users.pub1.id }, true);
    const byAdmin = await lastEvent(f, "TERRITORY_ASSIGNED");
    expect((await revert(assistant, f, byAdmin)).status).toBe(403);
    await assistant.post(`${f.base}/territories/${id2}/assign`, { userId: f.users.pub1.id }, true);
    expect((await revert(assistant, f, await lastEvent(f, "TERRITORY_ASSIGNED"))).status).toBe(200);
    expect((await revert(admin, f, byAdmin)).status).toBe(200);
    const pub = await f.as("pub1");
    expect((await revert(pub, f, byAdmin)).status).toBe(403);
  });

  it("nie pozwala cofnąć zdarzenia z innego zboru", async () => {
    const a = await makeCongregation(t);
    const b = await makeCongregation(t);
    const id = await a.territory("101");
    await (await a.as("admin")).post(`${a.base}/territories/${id}/assign`, { userId: a.users.pub1.id }, true);
    const ev = await lastEvent(a, "TERRITORY_ASSIGNED");
    expect((await revert(await b.as("admin"), b, ev)).status).toBe(404);
  });

  it("cofa import grup jako całość", async () => {
    const f = await makeCongregation(t);
    const c = await f.as("admin");
    const users = (await c.get(`${f.base}/users`)).body as { id: string; displayName: string }[];
    const nameOf = (id: string) => users.find((u) => u.id === id)!.displayName;
    // Arkusz w formacie „Nazwisko Imię”, kolumna = grupa.
    const swap = (n: string) => n.split(" ").reverse().join(" ");
    const raw = `${swap(nameOf(f.users.pub1.id))}\t${swap(nameOf(f.users.pub2.id))}\nNieznany Ktoś\t`;
    const preview = (await c.post(`${f.base}/groups/import/preview`, { rawText: raw })).body;
    expect(preview.applied).toBe(false);
    expect(preview.changes).toHaveLength(2);
    expect(preview.warnings.join()).toMatch(/Nieznany/);
    const applied = await c.post(`${f.base}/groups/import`, { rawText: raw }, true);
    expect(applied.status).toBe(200);
    expect((await c.get(`${f.base}/users/${f.users.pub2.id}`)).body.groupNumber).toBe(2);
    expect((await revert(c, f, await lastEvent(f, "GROUPS_IMPORTED"))).status).toBe(200);
    expect((await c.get(`${f.base}/users/${f.users.pub1.id}`)).body.groupNumber).toBeNull();
    expect((await c.get(`${f.base}/users/${f.users.pub2.id}`)).body.groupNumber).toBeNull();
  });

  it("każdy cofalny typ z katalogu ma handler (kontrola przy starcie modułu)", async () => {
    const reversible = EVENT_TYPES.filter((e) => e.reversible).map((e) => e.code);
    expect(reversible.length).toBeGreaterThan(20);
    // Import modułu rzuca błąd, jeśli brakuje handlera – sam fakt załadowania jest testem.
    await import("../services/event");
  });
});
