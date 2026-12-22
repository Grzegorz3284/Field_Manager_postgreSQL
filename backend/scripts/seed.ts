// B8: dane deweloperskie – 2 zbory, wszystkie role, grupy, tereny i historia.
// Wszystkie zapisy przechodzą przez serwisy, więc dziennik zdarzeń jest spójny.
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { categoryFromNumber, type Role } from "../shared";
import type { Db } from "../config/db";
import { assignments, users } from "../models/schema";
import { loadConfig } from "../config/env";
import { createServices } from "../services";
import type { ScopedContext } from "../utils/context";
import { recordEvent } from "../utils/command";
import { hashPassword } from "../utils/password";

const LOCALITIES = [
  "Rynek", "Kościuszki", "Mickiewicza", "Słowackiego", "Ogrodowa", "Polna", "Leśna", "Długa",
  "Krótka", "Szkolna", "Kolejowa", "Sienkiewicza", "Lipowa", "Słoneczna", "Wiejska", "Parkowa",
];
const VILLAGES = ["Zalesie", "Brzozówka", "Dąbrowa", "Wólka", "Kamionka", "Olszyny", "Stara Wieś", "Górki"];

export async function seed(db: Db, password: string) {
  const existing = await db.execute(sql`SELECT count(*)::int AS n FROM congregations`);
  if ((existing.rows[0] as { n: number }).n > 0) {
    console.log("Baza zawiera już dane – seed pominięty.");
    return;
  }
  const config = loadConfig();
  const s = createServices(db, config);
  const hash = await hashPassword(password);

  const superCtx = {
    requestId: "seed",
    ip: null,
    userAgent: null,
    sessionId: null,
    source: "cli" as const,
    user: { id: "", displayName: "seed", login: "seed", role: "SUPERADMIN" as Role, congregationId: null, mustChangePassword: false },
  };
  const [root] = await db
    .insert(users)
    .values({ login: "root", displayName: "Superadministrator", passwordHash: hash, role: "SUPERADMIN" })
    .returning();
  superCtx.user.id = root!.id;

  for (const [ci, name] of ["Zbór Centrum", "Zbór Północ"].entries()) {
    const { id: cid } = await s.congregations.create(superCtx, { name, overdueAfterDays: 120, nearbyRadiusKm: 1.2 });
    const ctx = (u: { id: string; displayName: string; role: Role }): ScopedContext => ({
      ...superCtx,
      user: { ...u, login: "seed", congregationId: cid, mustChangePassword: false },
      congregationId: cid,
    });
    const asRoot = ctx({ id: root!.id, displayName: "Superadministrator", role: "SUPERADMIN" });

    const g1 = await s.groups.create(asRoot, { number: 1, name: "Grupa 1" });
    const g2 = await s.groups.create(asRoot, { number: 2, name: "Grupa 2" });
    const people: { id: string; displayName: string; role: Role }[] = [];
    const prefix = ci === 0 ? "" : "p.";
    const roster: [string, string, Role][] = [
      [`${prefix}admin`, "Adam Administrator", "CONGREGATION_ADMIN"],
      [`${prefix}pomocnik`, "Piotr Pomocnik", "ASSISTANT"],
      [`${prefix}jan`, "Jan Kowalski", "PUBLISHER"],
      [`${prefix}anna`, "Anna Nowak", "PUBLISHER"],
      [`${prefix}maria`, "Maria Wiśniewska", "PUBLISHER"],
      [`${prefix}tomasz`, "Tomasz Wójcik", "PUBLISHER"],
      [`${prefix}ewa`, "Ewa Kamińska", "PUBLISHER"],
      [`${prefix}krzysztof`, "Krzysztof Lewandowski", "PUBLISHER"],
    ];
    for (const [i, [login, displayName, role]] of roster.entries()) {
      const { id } = await s.users.create(asRoot, {
        login,
        displayName,
        role,
        phone: `600 100 ${String(100 + i + ci * 10)}`,
        groupId: i % 2 === 0 ? g1.id : g2.id,
      });
      // Znane hasło deweloperskie i bez wymuszonej zmiany – tylko dla seeda.
      await db.execute(sql`UPDATE users SET password_hash = ${hash}, must_change_password = false WHERE id = ${id}`);
      people.push({ id, displayName, role });
    }
    const admin = ctx(people[0]!);
    const helper = ctx(people[1]!);

    const territoryIds: string[] = [];
    const numbers = [
      ...Array.from({ length: 16 }, (_, i) => String(101 + i)),
      ...Array.from({ length: 8 }, (_, i) => String(301 + i)),
      ...Array.from({ length: 4 }, (_, i) => String(501 + i)),
    ];
    for (const [i, number] of numbers.entries()) {
      const category = categoryFromNumber(number);
      const localities =
        category === "VILLAGE" ? [VILLAGES[i % VILLAGES.length]!] : [`ul. ${LOCALITIES[i % LOCALITIES.length]}`, `ul. ${LOCALITIES[(i + 5) % LOCALITIES.length]}`];
      const { id } = await s.territories.create(helper, {
        number,
        category,
        localities,
        description: i % 7 === 3 ? "Teren z blokami – najlepiej po południu" : null,
        todoNote: i % 9 === 4 ? "Zaktualizować mapę po nowej zabudowie" : null,
        mapUrl: "https://www.openstreetmap.org/export/embed.html?bbox=19.93%2C50.05%2C19.95%2C50.07&layer=mapnik",
        latitude: 50.06 + (i % 6) * 0.004 + ci * 0.1,
        longitude: 19.94 + Math.floor(i / 6) * 0.005,
      });
      territoryIds.push(id);
      if (i % 5 === 0) await s.territories.addDnv(admin, id, { address: `ul. ${LOCALITIES[i % LOCALITIES.length]} ${i + 3}`, note: "Prośba mieszkańca" });
    }

    // Historia sprzed V2 (jak z migracji) + bieżące przydziały przez serwis.
    const publishers = people.slice(2);
    const day = 86_400_000;
    for (const [i, territoryId] of territoryIds.entries()) {
      const p = publishers[i % publishers.length]!;
      const assignedAt = new Date(Date.now() - (400 - i * 7) * day);
      const returnedAt = new Date(assignedAt.getTime() + (60 + (i % 5) * 20) * day);
      const [a] = await db
        .insert(assignments)
        .values({ congregationId: cid, territoryId, userId: p.id, status: "RETURNED", assignedAt, returnedAt, source: "legacy" })
        .returning();
      await db.transaction((tx) =>
        recordEvent(tx, { ...superCtx, user: null, source: "migration" }, randomUUID(), {
          type: "LEGACY_ENTITY_IMPORTED",
          entityType: "ASSIGNMENT",
          entityId: a!.id,
          territoryId,
          subjectUserId: p.id,
          congregationId: cid,
          after: { status: "RETURNED", assignedAt: assignedAt.toISOString(), returnedAt: returnedAt.toISOString() },
        }),
      );
    }
    for (const [i, territoryId] of territoryIds.slice(0, 12).entries()) {
      const p = publishers[(i + 2) % publishers.length]!;
      const { assignmentId } = await s.assignments.assign(helper, territoryId, p.id);
      // Część przydziałów „starych” (korekta dat w dzienniku) – lista zaległych nie jest pusta.
      if (i < 4) {
        await s.assignments.correctDates(admin, assignmentId, {
          assignedAt: new Date(Date.now() - (150 - i) * day).toISOString(),
        });
      }
    }
  }
  console.log(`Seed gotowy. Loginy: root, admin, pomocnik, jan, anna… (drugi zbór z prefiksem „p.”). Hasło: ${password}`);
}
