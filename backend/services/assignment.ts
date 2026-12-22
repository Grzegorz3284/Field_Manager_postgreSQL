// K8, K9: przydział, zwrot, przekazanie, korekta dat i listy operacyjne.
import { and, eq, sql } from "drizzle-orm";
import {
  daysBetween,
  distanceKm,
  type AvailableTerritory,
  type BorrowedTerritory,
  type OverdueUser,
  type TerritoryCategory,
} from "../shared";
import type { Db, Tx } from "../config/db";
import { assignments, congregations, territories, users } from "../models/schema";
import { runCommand } from "../utils/command";
import type { ScopedContext } from "../utils/context";
import { badRequest, conflict, notFound } from "../utils/errors";
import { queryTerritories } from "./territory";
import { assignmentHistory } from "./assignmentQueries";

/** Kolejność blokad: teren → przydział → użytkownik (D.4), aby uniknąć zakleszczeń. */
async function lockTerritory(tx: Tx, congregationId: string, territoryId: string) {
  const [t] = await tx
    .select()
    .from(territories)
    .where(and(eq(territories.id, territoryId), eq(territories.congregationId, congregationId)))
    .for("update");
  if (!t) throw notFound("Teren");
  return t;
}

async function lockOpenAssignment(tx: Tx, territoryId: string) {
  const [a] = await tx
    .select()
    .from(assignments)
    .where(and(eq(assignments.territoryId, territoryId), eq(assignments.status, "OPEN")))
    .for("update");
  return a ?? null;
}

async function lockAssignee(tx: Tx, congregationId: string, userId: string) {
  const [u] = await tx
    .select()
    .from(users)
    .where(and(eq(users.id, userId), eq(users.congregationId, congregationId)))
    .for("update");
  if (!u || u.archivedAt) throw notFound("Głosiciel");
  if (!u.isActive) throw conflict("USER_INACTIVE", "Konto głosiciela jest nieaktywne");
  return u;
}

export class AssignmentService {
  constructor(private readonly db: Db) {}

  async assign(ctx: ScopedContext, territoryId: string, userId: string) {
    return runCommand(this.db, ctx, async (tx, ev) => {
      const t = await lockTerritory(tx, ctx.congregationId, territoryId);
      if (t.archivedAt) throw conflict("ARCHIVED", "Teren jest zarchiwizowany");
      const open = await lockOpenAssignment(tx, territoryId);
      if (open) {
        const [holder] = await tx.select({ n: users.displayName }).from(users).where(eq(users.id, open.userId));
        throw conflict("TERRITORY_ALREADY_ASSIGNED", `Teren ${t.number} jest już przydzielony: ${holder?.n ?? "?"}`);
      }
      const u = await lockAssignee(tx, ctx.congregationId, userId);
      const now = new Date();
      const [a] = await tx
        .insert(assignments)
        .values({
          congregationId: ctx.congregationId,
          territoryId,
          userId: u.id,
          status: "OPEN",
          assignedAt: now,
          assignedBy: ctx.user.id,
        })
        .returning();
      const eventId = await ev.record({
        type: "TERRITORY_ASSIGNED",
        entityType: "ASSIGNMENT",
        entityId: a!.id,
        territoryId,
        subjectUserId: u.id,
        congregationId: ctx.congregationId,
        entityVersion: a!.version,
        after: { status: "OPEN", userId: u.id, userName: u.displayName, assignedAt: now.toISOString(), territoryNumber: t.number },
      });
      return { assignmentId: a!.id, eventId };
    });
  }

  async returnTerritory(ctx: ScopedContext, territoryId: string) {
    return runCommand(this.db, ctx, async (tx, ev) => {
      const t = await lockTerritory(tx, ctx.congregationId, territoryId);
      const open = await lockOpenAssignment(tx, territoryId);
      if (!open) throw conflict("TERRITORY_NOT_ASSIGNED", `Teren ${t.number} nie jest przydzielony`);
      const now = new Date();
      const [a] = await tx
        .update(assignments)
        .set({
          status: "RETURNED",
          returnedAt: now < open.assignedAt ? open.assignedAt : now,
          returnedBy: ctx.user.id,
          updatedAt: now,
          version: sql`${assignments.version} + 1`,
        })
        .where(eq(assignments.id, open.id))
        .returning();
      const eventId = await ev.record({
        type: "TERRITORY_RETURNED",
        entityType: "ASSIGNMENT",
        entityId: open.id,
        territoryId,
        subjectUserId: open.userId,
        congregationId: ctx.congregationId,
        entityVersion: a!.version,
        before: { status: "OPEN", returnedAt: null },
        after: { status: "RETURNED", returnedAt: a!.returnedAt!.toISOString(), territoryNumber: t.number },
      });
      return { assignmentId: open.id, eventId };
    });
  }

  /** MOVE: zwrot i przydział innej osobie w jednym kroku (decyzja 8). */
  async transfer(ctx: ScopedContext, territoryId: string, toUserId: string) {
    return runCommand(this.db, ctx, async (tx, ev) => {
      const t = await lockTerritory(tx, ctx.congregationId, territoryId);
      const open = await lockOpenAssignment(tx, territoryId);
      if (!open) throw conflict("TERRITORY_NOT_ASSIGNED", `Teren ${t.number} nie jest przydzielony`);
      if (open.userId === toUserId) throw badRequest("SAME_USER", "Teren jest już u tej osoby");
      const u = await lockAssignee(tx, ctx.congregationId, toUserId);
      const now = new Date();
      await tx
        .update(assignments)
        .set({ status: "RETURNED", returnedAt: now, returnedBy: ctx.user.id, updatedAt: now, version: sql`${assignments.version} + 1` })
        .where(eq(assignments.id, open.id));
      const [a] = await tx
        .insert(assignments)
        .values({
          congregationId: ctx.congregationId,
          territoryId,
          userId: u.id,
          status: "OPEN",
          assignedAt: now,
          assignedBy: ctx.user.id,
        })
        .returning();
      const eventId = await ev.record({
        type: "TERRITORY_TRANSFERRED",
        entityType: "ASSIGNMENT",
        entityId: a!.id,
        territoryId,
        subjectUserId: u.id,
        congregationId: ctx.congregationId,
        entityVersion: a!.version,
        before: { assignmentId: open.id, userId: open.userId },
        after: { assignmentId: a!.id, userId: u.id, userName: u.displayName, at: now.toISOString(), territoryNumber: t.number },
        metadata: { fromUserId: open.userId },
      });
      return { assignmentId: a!.id, eventId };
    });
  }

  async correctDates(
    ctx: ScopedContext,
    assignmentId: string,
    input: { assignedAt?: string; returnedAt?: string },
  ) {
    return runCommand(this.db, ctx, async (tx, ev) => {
      const [cur] = await tx
        .select()
        .from(assignments)
        .where(and(eq(assignments.id, assignmentId), eq(assignments.congregationId, ctx.congregationId)))
        .for("update");
      if (!cur || cur.status === "VOIDED") throw notFound("Przydział");
      const assignedAt = input.assignedAt ? new Date(input.assignedAt) : cur.assignedAt;
      const returnedAt = input.returnedAt ? new Date(input.returnedAt) : cur.returnedAt;
      if (input.returnedAt && cur.status !== "RETURNED") {
        throw badRequest("NOT_RETURNED", "Przydział nie został jeszcze zwrócony");
      }
      if (assignedAt > new Date() || (returnedAt && returnedAt > new Date())) {
        throw badRequest("FUTURE_DATE", "Data nie może być z przyszłości");
      }
      if (returnedAt && returnedAt < assignedAt) {
        throw badRequest("DATES_ORDER", "Data zwrotu nie może być wcześniejsza niż przydziału");
      }
      const before = { assignedAt: cur.assignedAt.toISOString(), returnedAt: cur.returnedAt?.toISOString() ?? null };
      const after = { assignedAt: assignedAt.toISOString(), returnedAt: returnedAt?.toISOString() ?? null };
      if (JSON.stringify(before) === JSON.stringify(after)) return;
      const [a] = await tx
        .update(assignments)
        .set({ assignedAt, returnedAt, updatedAt: new Date(), version: sql`${assignments.version} + 1` })
        .where(eq(assignments.id, assignmentId))
        .returning();
      await ev.record({
        type: "ASSIGNMENT_DATES_CORRECTED",
        entityType: "ASSIGNMENT",
        entityId: assignmentId,
        territoryId: cur.territoryId,
        subjectUserId: cur.userId,
        congregationId: ctx.congregationId,
        entityVersion: a!.version,
        before,
        after,
      });
    });
  }

  // ---------------- Listy operacyjne (K9) ----------------

  private async congregation(ctx: ScopedContext) {
    const [c] = await this.db.select().from(congregations).where(eq(congregations.id, ctx.congregationId));
    if (!c) throw notFound("Zbór");
    return c;
  }

  /**
   * Dostępne do przydziału – jak BorrowTerrain.js: od najdawniej zwróconych,
   * filtry kategorii, przy wybranym terenie bazowym promień (wioski bez limitu),
   * „kolejność” liczona wśród terenów bez opisu, opcjonalny limit podglądu.
   */
  async available(
    ctx: ScopedContext,
    f: { q?: string; number?: string; categories?: TerritoryCategory[]; baseTerritoryId?: string },
  ): Promise<AvailableTerritory[]> {
    const c = await this.congregation(ctx);
    let items = await queryTerritories(this.db, ctx.congregationId, {
      status: "AVAILABLE",
      q: f.q,
      number: f.number,
    });
    if (f.categories?.length) items = items.filter((t) => f.categories!.includes(t.category));

    let base: { lat: number; lon: number } | null = null;
    if (f.baseTerritoryId) {
      const [b] = await this.db
        .select({ lat: territories.latitude, lon: territories.longitude })
        .from(territories)
        .where(and(eq(territories.id, f.baseTerritoryId), eq(territories.congregationId, ctx.congregationId)));
      if (b?.lat != null && b.lon != null) base = { lat: b.lat, lon: b.lon };
    }

    const withDistance = items
      .map((t) => ({
        t,
        d:
          base && t.latitude != null && t.longitude != null
            ? distanceKm(base, { lat: t.latitude, lon: t.longitude })
            : null,
      }))
      .filter(({ t, d }) => d === null || t.category === "VILLAGE" || d < c.nearbyRadiusKm);

    withDistance.sort((a, b) => {
      const ra = a.t.lastReturn?.returnedAt ?? "";
      const rb = b.t.lastReturn?.returnedAt ?? "";
      return ra < rb ? -1 : ra > rb ? 1 : 0;
    });

    const limited = c.maxReadyPreview ? withDistance.slice(0, c.maxReadyPreview) : withDistance;
    const orderTotal = limited.filter(({ t }) => !t.description).length;
    let counter = 0;
    return limited.map(({ t, d }) => ({
      ...t,
      distanceKm: d === null ? null : Math.round(d * 100) / 100,
      order: t.description ? null : ++counter,
      orderTotal,
    }));
  }

  /** Wypożyczone do zwrotu – od najdawniej przydzielonych, z oznaczeniem zaległych. */
  async borrowed(ctx: ScopedContext, f: { q?: string; number?: string }): Promise<BorrowedTerritory[]> {
    const c = await this.congregation(ctx);
    const items = await queryTerritories(this.db, ctx.congregationId, { status: "ASSIGNED", q: f.q, number: f.number });
    return items
      .map((t) => {
        const daysOut = Math.floor(daysBetween(t.current!.assignedAt));
        return { ...t, daysOut, overdue: daysOut > c.overdueAfterDays };
      })
      .sort((a, b) => (a.current!.assignedAt < b.current!.assignedAt ? -1 : 1));
  }

  /** Osoby z zaległymi terenami (ReturnUrgentTerrain.js) – telefon po id, nie po nazwie. */
  async overdueUsers(ctx: ScopedContext): Promise<OverdueUser[]> {
    const list = (await this.borrowed(ctx, {})).filter((t) => t.overdue);
    const byUser = new Map<string, OverdueUser>();
    if (!list.length) return [];
    const phones = new Map(
      (
        await this.db
          .select({ id: users.id, phone: users.phone })
          .from(users)
          .where(eq(users.congregationId, ctx.congregationId))
      ).map((u) => [u.id, u.phone]),
    );
    for (const t of list) {
      const uid = t.current!.userId;
      const entry =
        byUser.get(uid) ??
        ({ userId: uid, userName: t.current!.userName, phone: phones.get(uid) ?? null, territories: [] } as OverdueUser);
      entry.territories.push({ territoryId: t.id, number: t.number, assignedAt: t.current!.assignedAt, daysOut: t.daysOut });
      byUser.set(uid, entry);
    }
    return [...byUser.values()].sort((a, b) => a.userName.localeCompare(b.userName, "pl"));
  }

  myTerritories(ctx: ScopedContext) {
    return assignmentHistory(this.db, ctx.congregationId, { userId: ctx.user.id, status: "OPEN" });
  }
}
