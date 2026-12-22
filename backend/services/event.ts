// Z4, Z5, Z6: odczyt dziennika i cofanie zdarzeń zdarzeniami kompensującymi (D.6).
import type { MapImageStore } from "./mapImages";
import { and, desc, eq, gt, ne, sql } from "drizzle-orm";
import {
  can,
  canGrantRole,
  canManageUserWithRole,
  eventLabel,
  EVENT_TYPE_MAP,
  REVERT_WINDOW_HOURS,
  type EventDto,
  type EventType,
  type Role,
} from "../shared";
import type { Db, Tx } from "../config/db";
import { activityEvents, assignments, territories } from "../models/schema";
import { runCommand, type EventRecorder, jsonEqual } from "../utils/command";
import type { ScopedContext } from "../utils/context";
import { AppError, conflict, forbidden, notFound, unprocessable } from "../utils/errors";
import { ADAPTERS, type Snapshot } from "./eventAdapters";
import { assertNoOpenAssignment } from "./territory";
import { assertNoOpenAssignmentsForUser } from "./user";
import { assertCongregationEmpty } from "./congregation";

type EventRow = typeof activityEvents.$inferSelect;

export interface EventsFilter {
  type?: string;
  entityType?: string;
  entityId?: string;
  territoryId?: string;
  userId?: string;
  actorId?: string;
  from?: string;
  to?: string;
  security?: boolean;
  beforeId?: number;
  limit: number;
}

export class EventService {
  constructor(
    private readonly db: Db,
    private readonly mapImages: MapImageStore,
  ) {}

  async list(ctx: ScopedContext, f: EventsFilter): Promise<EventDto[]> {
    const conds = [sql`e.congregation_id = ${ctx.congregationId}`];
    if (f.type) conds.push(sql`e.event_type = ${f.type}`);
    if (f.entityType) conds.push(sql`e.entity_type = ${f.entityType}`);
    if (f.entityId) conds.push(sql`e.entity_id = ${f.entityId}`);
    if (f.territoryId) conds.push(sql`e.territory_id = ${f.territoryId}`);
    if (f.userId) conds.push(sql`e.subject_user_id = ${f.userId}`);
    if (f.actorId) conds.push(sql`e.actor_user_id = ${f.actorId}`);
    if (f.from) conds.push(sql`e.occurred_at >= ${f.from}`);
    if (f.to) conds.push(sql`e.occurred_at < ${f.to}`);
    if (f.beforeId) conds.push(sql`e.id < ${f.beforeId}`);
    // Zdarzenia bezpieczeństwa tylko dla administratora (events.readSecurity).
    const showSecurity = can(ctx.user.role, "events.readSecurity");
    if (!showSecurity || f.security === false) conds.push(sql`NOT t.security`);
    if (f.security === true) conds.push(sql`t.security`);
    const res = await this.db.execute(sql`
      SELECT e.*, t.reversible, t.security, r.id AS reverted_by_event_id
      FROM activity_events e
      JOIN event_types t ON t.code = e.event_type
      LEFT JOIN activity_events r ON r.reverts_event_id = e.id
      WHERE ${sql.join(conds, sql` AND `)}
      ORDER BY e.id DESC
      LIMIT ${f.limit}`);
    return res.rows.map(mapEventRow);
  }

  /** Cofa zdarzenie. Warunki wspólne (D.6 kroki 1–4) + warunek spójności dla typu. */
  async revert(ctx: ScopedContext, eventId: number, reason: string) {
    let renamed: { from: string; to: string } | undefined;
    const result = await runCommand(this.db, ctx, async (tx, ev) => {
      const [event] = await tx
        .select()
        .from(activityEvents)
        .where(and(eq(activityEvents.id, eventId), eq(activityEvents.congregationId, ctx.congregationId)));
      if (!event) throw notFound("Zdarzenie");
      const def = EVENT_TYPE_MAP.get(event.eventType);
      if (!def?.reversible) throw unprocessable("NOT_REVERSIBLE", `Zdarzenia „${eventLabel(event.eventType)}” nie można cofnąć`);
      if (event.revertsEventId) throw unprocessable("IS_REVERT", "Cofnięcia nie można cofnąć – wykonaj operację ponownie");
      this.assertRevertAllowed(ctx, event);
      const already = await tx
        .select({ id: activityEvents.id })
        .from(activityEvents)
        .where(eq(activityEvents.revertsEventId, eventId));
      if (already.length) throw conflict("ALREADY_REVERTED", "To zdarzenie zostało już cofnięte");

      const handler = HANDLERS[event.eventType as EventType];
      if (!handler) throw unprocessable("NOT_REVERSIBLE", "Brak obsługi cofania dla tego typu");
      const revertEventId = await handler({ tx, ev, ctx, event, reason });
      if (event.eventType === "CONGREGATION_UPDATED") {
        const from = (event.after as Record<string, unknown> | null)?.name;
        const to = (event.before as Record<string, unknown> | null)?.name;
        if (typeof from === "string" && typeof to === "string" && from !== to) renamed = { from, to };
      }
      return { revertEventId };
    });
    if (renamed) await this.mapImages.renameFolder(renamed.from, renamed.to);
    return result;
  }

  private assertRevertAllowed(ctx: ScopedContext, event: EventRow) {
    const ageHours = (Date.now() - event.occurredAt.getTime()) / 3_600_000;
    if (can(ctx.user.role, "events.revertAny")) {
      if (ageHours > REVERT_WINDOW_HOURS.any) {
        throw forbidden(`Zdarzenia starsze niż ${REVERT_WINDOW_HOURS.any / 24} dni nie mogą być cofnięte`);
      }
      return;
    }
    if (can(ctx.user.role, "events.revertOwn") && event.actorUserId === ctx.user.id) {
      if (ageHours > REVERT_WINDOW_HOURS.own) {
        throw forbidden(`Własne operacje możesz cofnąć do ${REVERT_WINDOW_HOURS.own} h – poproś administratora`);
      }
      return;
    }
    throw forbidden("Możesz cofać tylko własne operacje");
  }
}

export function mapEventRow(r: Record<string, unknown>): EventDto {
  const md = (r.metadata as Record<string, unknown>) ?? {};
  return {
    id: Number(r.id),
    occurredAt: new Date(r.occurred_at as string).toISOString(),
    type: r.event_type as string,
    label: eventLabel(r.event_type as string),
    entityType: r.entity_type as string,
    entityId: (r.entity_id as string) ?? null,
    territoryId: (r.territory_id as string) ?? null,
    subjectUserId: (r.subject_user_id as string) ?? null,
    actor: r.actor_user_id || r.actor_display_name
      ? { id: (r.actor_user_id as string) ?? null, name: (r.actor_display_name as string) ?? null, role: (r.actor_role as Role) ?? null }
      : null,
    before: (r.before as Record<string, unknown>) ?? null,
    after: (r.after as Record<string, unknown>) ?? null,
    reason: (md.reason as string) ?? null,
    source: (md.source as string) ?? null,
    correlationId: r.correlation_id as string,
    revertsEventId: r.reverts_event_id ? Number(r.reverts_event_id) : null,
    revertedByEventId: r.reverted_by_event_id ? Number(r.reverted_by_event_id) : null,
    reversible: Boolean(r.reversible) && !r.reverts_event_id,
    security: Boolean(r.security),
  };
}

// ---------------------------------------------------------------------------
// Handlery cofania (Z5)
// ---------------------------------------------------------------------------

interface RevertArgs {
  tx: Tx;
  ev: EventRecorder;
  ctx: ScopedContext;
  event: EventRow;
  reason: string;
}
type Handler = (a: RevertArgs) => Promise<number>;

/** Późniejsze zdarzenia na tej samej encji blokują cofnięcie (LIFO). */
async function laterEvents(tx: Tx, event: EventRow) {
  if (!event.entityId) return [];
  return tx
    .select({ id: activityEvents.id, type: activityEvents.eventType, occurredAt: activityEvents.occurredAt })
    .from(activityEvents)
    .where(
      and(
        eq(activityEvents.entityType, event.entityType),
        eq(activityEvents.entityId, event.entityId),
        gt(activityEvents.id, event.id),
      ),
    )
    .orderBy(desc(activityEvents.id));
}

function blocked(msg: string, events: { id: number; type: string; occurredAt: Date }[]): AppError {
  return conflict("REVERT_BLOCKED", msg, {
    blockingEvents: events.map((e) => ({ id: e.id, type: e.type, occurredAt: e.occurredAt.toISOString() })),
  });
}

async function lockTerritoryRow(tx: Tx, congregationId: string, id: string | null) {
  if (!id) return;
  await tx
    .select({ id: territories.id })
    .from(territories)
    .where(and(eq(territories.id, id), eq(territories.congregationId, congregationId)))
    .for("update");
}

async function lockAssignment(tx: Tx, congregationId: string, id: string) {
  const [a] = await tx
    .select()
    .from(assignments)
    .where(and(eq(assignments.id, id), eq(assignments.congregationId, congregationId)))
    .for("update");
  if (!a) throw notFound("Przydział");
  return a;
}

const base = (a: RevertArgs) => ({
  entityType: a.event.entityType as never,
  entityId: a.event.entityId,
  territoryId: a.event.territoryId,
  subjectUserId: a.event.subjectUserId,
  congregationId: a.ctx.congregationId,
  revertsEventId: a.event.id,
  reason: a.reason,
});

const revertAssigned: Handler = async (a) => {
  await lockTerritoryRow(a.tx, a.ctx.congregationId, a.event.territoryId);
  const asg = await lockAssignment(a.tx, a.ctx.congregationId, a.event.entityId!);
  const later = await laterEvents(a.tx, a.event);
  if (asg.status !== "OPEN" || later.length) {
    throw blocked("Nie można cofnąć przydziału: teren został już zwrócony lub zmieniony. Najpierw cofnij późniejsze operacje.", later);
  }
  const now = new Date();
  const [u] = await a.tx
    .update(assignments)
    .set({ status: "VOIDED", voidedAt: now, voidedBy: a.ctx.user.id, updatedAt: now, version: sql`${assignments.version} + 1` })
    .where(eq(assignments.id, asg.id))
    .returning();
  return a.ev.record({
    ...base(a),
    type: "ASSIGNMENT_VOIDED",
    entityVersion: u!.version,
    before: { status: "OPEN" },
    after: { status: "VOIDED", voidedAt: now.toISOString() },
  });
};

/** Teren nie może mieć żadnego przydziału nowszego niż cofany zwrot. */
async function newerAssignmentsOnTerritory(tx: Tx, territoryId: string, exceptId: string, since: Date) {
  return tx
    .select({ id: assignments.id })
    .from(assignments)
    .where(
      and(
        eq(assignments.territoryId, territoryId),
        ne(assignments.id, exceptId),
        ne(assignments.status, "VOIDED"),
        sql`(${assignments.status} = 'OPEN' OR ${assignments.assignedAt} >= ${since})`,
      ),
    );
}

const revertReturned: Handler = async (a) => {
  await lockTerritoryRow(a.tx, a.ctx.congregationId, a.event.territoryId);
  const asg = await lockAssignment(a.tx, a.ctx.congregationId, a.event.entityId!);
  const later = await laterEvents(a.tx, a.event);
  const newer = await newerAssignmentsOnTerritory(a.tx, asg.territoryId, asg.id, asg.returnedAt ?? a.event.occurredAt);
  if (asg.status !== "RETURNED" || later.length || newer.length) {
    const territoryLater = await a.tx
      .select({ id: activityEvents.id, type: activityEvents.eventType, occurredAt: activityEvents.occurredAt })
      .from(activityEvents)
      .where(
        and(
          eq(activityEvents.territoryId, asg.territoryId),
          gt(activityEvents.id, a.event.id),
          sql`${activityEvents.eventType} IN ('TERRITORY_ASSIGNED','TERRITORY_TRANSFERRED','ASSIGNMENT_DATES_CORRECTED')`,
        ),
      );
    throw blocked("Nie można cofnąć zwrotu: teren został już ponownie przydzielony lub zmieniony.", [...later, ...territoryLater]);
  }
  const now = new Date();
  const [u] = await a.tx
    .update(assignments)
    .set({ status: "OPEN", returnedAt: null, returnedBy: null, updatedAt: now, version: sql`${assignments.version} + 1` })
    .where(eq(assignments.id, asg.id))
    .returning();
  return a.ev.record({
    ...base(a),
    type: "ASSIGNMENT_REOPENED",
    entityVersion: u!.version,
    before: { status: "RETURNED", returnedAt: asg.returnedAt?.toISOString() ?? null },
    after: { status: "OPEN", returnedAt: null },
  });
};

const revertTransferred: Handler = async (a) => {
  await lockTerritoryRow(a.tx, a.ctx.congregationId, a.event.territoryId);
  const newAsg = await lockAssignment(a.tx, a.ctx.congregationId, a.event.entityId!);
  const prevId = (a.event.before as Snapshot | null)?.assignmentId as string;
  const prev = await lockAssignment(a.tx, a.ctx.congregationId, prevId);
  const later = [...(await laterEvents(a.tx, a.event))];
  if (newAsg.status !== "OPEN" || prev.status !== "RETURNED" || later.length) {
    throw blocked("Nie można cofnąć przekazania: po nim wykonano kolejne operacje.", later);
  }
  const now = new Date();
  await a.tx
    .update(assignments)
    .set({ status: "VOIDED", voidedAt: now, voidedBy: a.ctx.user.id, updatedAt: now, version: sql`${assignments.version} + 1` })
    .where(eq(assignments.id, newAsg.id));
  const [p] = await a.tx
    .update(assignments)
    .set({ status: "OPEN", returnedAt: null, returnedBy: null, updatedAt: now, version: sql`${assignments.version} + 1` })
    .where(eq(assignments.id, prev.id))
    .returning();
  return a.ev.record({
    ...base(a),
    type: "TERRITORY_TRANSFERRED",
    subjectUserId: prev.userId,
    entityVersion: p!.version,
    before: a.event.after,
    after: a.event.before,
    metadata: { voidedAssignmentId: newAsg.id, reopenedAssignmentId: prev.id },
  });
};

const revertDatesCorrected: Handler = async (a) => {
  const asg = await lockAssignment(a.tx, a.ctx.congregationId, a.event.entityId!);
  const after = a.event.after as Snapshot;
  const current = { assignedAt: asg.assignedAt.toISOString(), returnedAt: asg.returnedAt?.toISOString() ?? null };
  if (asg.status === "VOIDED" || !jsonEqual(current.assignedAt, after.assignedAt) || !jsonEqual(current.returnedAt, after.returnedAt)) {
    throw blocked("Daty zostały od tego czasu ponownie zmienione.", await laterEvents(a.tx, a.event));
  }
  const before = a.event.before as Snapshot;
  const [u] = await a.tx
    .update(assignments)
    .set({
      assignedAt: new Date(String(before.assignedAt)),
      returnedAt: before.returnedAt ? new Date(String(before.returnedAt)) : null,
      updatedAt: new Date(),
      version: sql`${assignments.version} + 1`,
    })
    .where(eq(assignments.id, asg.id))
    .returning();
  return a.ev.record({ ...base(a), type: "ASSIGNMENT_DATES_CORRECTED", entityVersion: u!.version, before: after, after: before });
};

/**
 * Cofnięcie edycji z porównaniem trzystronnym: dla każdego pola zmienionego przez
 * zdarzenie bieżąca wartość musi równać się „after” tego zdarzenia.
 */
function revertFieldChange(compensatingType?: (ev: EventRow) => EventType): Handler {
  return async (a) => {
    const adapter = ADAPTERS[a.event.entityType];
    if (!adapter) throw unprocessable("NOT_REVERSIBLE", "Nieobsługiwany typ encji");
    const cid = a.event.entityType === "CONGREGATION" ? null : a.ctx.congregationId;
    const cur = await adapter.lock(a.tx, a.event.entityId!, cid);
    if (!cur) throw notFound("Encja");
    const after = (a.event.after ?? {}) as Snapshot;
    const before = (a.event.before ?? {}) as Snapshot;
    const conflicting = Object.keys(after).filter((k) => !jsonEqual(cur[k] ?? null, after[k] ?? null));
    if (conflicting.length) {
      throw blocked(
        `Nie można cofnąć: pola ${conflicting.join(", ")} zostały później zmienione.`,
        await laterEvents(a.tx, a.event),
      );
    }
    if (a.event.entityType === "USER") {
      await assertUserRevertAllowed(a, cur, before);
    }
    const v = await adapter.apply(a.tx, a.event.entityId!, before);
    const type = compensatingType ? compensatingType(a.event) : (a.event.eventType as EventType);
    return a.ev.record({ ...base(a), type, entityVersion: v, before: after, after: before });
  };
}

async function assertUserRevertAllowed(a: RevertArgs, cur: Snapshot, restore: Snapshot) {
  if (a.event.entityId === a.ctx.user.id && ("role" in restore || "isActive" in restore)) {
    throw forbidden("Nie możesz cofać zmian własnej roli ani aktywności");
  }
  if (!canManageUserWithRole(a.ctx.user.role, cur.role as Role)) throw forbidden();
  if (typeof restore.role === "string" && !canGrantRole(a.ctx.user.role, restore.role as Role)) {
    throw forbidden("Nie możesz przywrócić roli wyższej niż własna");
  }
}

/**
 * *_CREATED → archiwizacja, gdy encja nie ma żadnych zależnych rekordów ("strict").
 * *_RESTORED → ponowna archiwizacja na zwykłych warunkach archiwizacji ("archive").
 */
function revertCreated(archivedType: EventType, mode: "strict" | "archive" = "strict"): Handler {
  return async (a) => {
    const adapter = ADAPTERS[a.event.entityType]!;
    const cid = a.event.entityType === "CONGREGATION" ? null : a.ctx.congregationId;
    const cur = await adapter.lock(a.tx, a.event.entityId!, cid);
    if (!cur) throw notFound("Encja");
    if (cur.archivedAt) throw conflict("ALREADY_ARCHIVED", "Encja jest już zarchiwizowana");
    await assertNoDependents(a.tx, a.event.entityType, a.event.entityId!, mode);
    if (a.event.entityType === "USER") await assertUserRevertAllowed(a, cur, {});
    const archivedAt = new Date().toISOString();
    const v = await adapter.apply(a.tx, a.event.entityId!, { archivedAt });
    if (a.event.entityType === "USER") {
      await a.tx.execute(sql`UPDATE sessions SET revoked_at = now(), revoked_reason = 'user_archived'
        WHERE user_id = ${a.event.entityId} AND revoked_at IS NULL`);
    }
    return a.ev.record({ ...base(a), type: archivedType, entityVersion: v, before: { archivedAt: null }, after: { archivedAt } });
  };
}

/** *_ARCHIVED → przywrócenie (unikalny klucz musi być wolny – pilnuje indeks częściowy). */
function revertArchived(restoredType: EventType): Handler {
  return async (a) => {
    const adapter = ADAPTERS[a.event.entityType]!;
    const cid = a.event.entityType === "CONGREGATION" ? null : a.ctx.congregationId;
    const cur = await adapter.lock(a.tx, a.event.entityId!, cid);
    if (!cur) throw notFound("Encja");
    if (!cur.archivedAt) throw blocked("Encja została już przywrócona.", await laterEvents(a.tx, a.event));
    if (a.event.entityType === "USER") await assertUserRevertAllowed(a, cur, {});
    const v = await adapter.apply(a.tx, a.event.entityId!, { archivedAt: null });
    return a.ev.record({ ...base(a), type: restoredType, entityVersion: v, before: { archivedAt: cur.archivedAt }, after: { archivedAt: null } });
  };
}

async function assertNoDependents(tx: Tx, entityType: string, id: string, mode: "strict" | "archive") {
  switch (entityType) {
    case "TERRITORY": {
      if (mode === "strict") {
        const r = await tx.execute(sql`SELECT 1 FROM assignments WHERE territory_id = ${id} AND status <> 'VOIDED' LIMIT 1`);
        if (r.rows.length) throw conflict("HAS_DEPENDENTS", "Teren ma już historię przydziałów – zarchiwizuj go zamiast cofać utworzenie");
      }
      await assertNoOpenAssignment(tx, id);
      return;
    }
    case "USER": {
      if (mode === "strict") {
        const r = await tx.execute(sql`SELECT 1 FROM assignments WHERE user_id = ${id} AND status <> 'VOIDED' LIMIT 1`);
        if (r.rows.length) throw conflict("HAS_DEPENDENTS", "Użytkownik ma już historię przydziałów");
      }
      await assertNoOpenAssignmentsForUser(tx, id);
      return;
    }
    case "GROUP": {
      const r = await tx.execute(sql`SELECT 1 FROM users WHERE group_id = ${id} AND archived_at IS NULL LIMIT 1`);
      if (r.rows.length) throw conflict("HAS_DEPENDENTS", "Grupa ma członków");
      return;
    }
    case "CONGREGATION":
      await assertCongregationEmpty(tx, id);
      return;
    default:
      return;
  }
}

/** Import grup cofany jako całość: wszystkie zmiany grup z tego samego correlation_id. */
const revertGroupsImported: Handler = async (a) => {
  const children = await a.tx
    .select()
    .from(activityEvents)
    .where(
      and(
        eq(activityEvents.correlationId, a.event.correlationId),
        eq(activityEvents.eventType, "USER_GROUP_CHANGED"),
      ),
    )
    .orderBy(activityEvents.id);
  const childReverted = await a.tx.execute(sql`
    SELECT 1 FROM activity_events WHERE reverts_event_id = ANY(${sql.param(children.map((c) => c.id))}::bigint[]) LIMIT 1`);
  if (childReverted.rows.length) {
    throw conflict("REVERT_BLOCKED", "Część zmian z tego importu cofnięto już osobno");
  }
  const adapter = ADAPTERS.USER!;
  const conflicts: string[] = [];
  const locked: { child: EventRow }[] = [];
  for (const child of children) {
    const cur = await adapter.lock(a.tx, child.entityId!, a.ctx.congregationId);
    const after = (child.after ?? {}) as Snapshot;
    if (!cur || !jsonEqual(cur.groupId ?? null, after.groupId ?? null)) {
      conflicts.push(String(cur?.displayName ?? child.entityId));
      continue;
    }
    locked.push({ child });
  }
  if (conflicts.length) {
    throw conflict("REVERT_BLOCKED", `Grupy tych osób zmieniono po imporcie: ${conflicts.slice(0, 10).join(", ")}`);
  }
  for (const { child } of locked) {
    const before = (child.before ?? {}) as Snapshot;
    const v = await adapter.apply(a.tx, child.entityId!, { groupId: before.groupId ?? null });
    await a.ev.record({
      type: "USER_GROUP_CHANGED",
      entityType: "USER",
      entityId: child.entityId,
      subjectUserId: child.entityId,
      congregationId: a.ctx.congregationId,
      entityVersion: v,
      revertsEventId: child.id,
      reason: a.reason,
      before: child.after,
      after: child.before,
    });
  }
  return a.ev.record({
    ...base(a),
    type: "GROUPS_IMPORTED",
    before: a.event.after,
    after: { reverted: locked.length },
  });
};

/** USER_ROLE_CHANGED / USER_GROUP_CHANGED / USER_(DE)ACTIVATED – przez wspólną ścieżkę pól. */
const revertUserFlag: Handler = async (a) => {
  const handler = revertFieldChange((e) =>
    e.eventType === "USER_ACTIVATED"
      ? "USER_DEACTIVATED"
      : e.eventType === "USER_DEACTIVATED"
        ? "USER_ACTIVATED"
        : (e.eventType as EventType),
  );
  const id = await handler(a);
  if (a.event.eventType === "USER_ACTIVATED") {
    await a.tx.execute(sql`UPDATE sessions SET revoked_at = now(), revoked_reason = 'user_deactivated'
      WHERE user_id = ${a.event.entityId} AND revoked_at IS NULL`);
  }
  return id;
};

const HANDLERS: Partial<Record<EventType, Handler>> = {
  TERRITORY_ASSIGNED: revertAssigned,
  TERRITORY_RETURNED: revertReturned,
  TERRITORY_TRANSFERRED: revertTransferred,
  ASSIGNMENT_DATES_CORRECTED: revertDatesCorrected,

  TERRITORY_CREATED: revertCreated("TERRITORY_ARCHIVED"),
  TERRITORY_UPDATED: revertFieldChange(),
  TERRITORY_ARCHIVED: revertArchived("TERRITORY_RESTORED"),
  TERRITORY_RESTORED: revertCreated("TERRITORY_ARCHIVED", "archive"),
  DNV_ENTRY_ADDED: revertCreated("DNV_ENTRY_REMOVED"),
  DNV_ENTRY_UPDATED: revertFieldChange(),
  DNV_ENTRY_REMOVED: revertArchived("DNV_ENTRY_ADDED"),

  CONGREGATION_CREATED: revertCreated("CONGREGATION_ARCHIVED"),
  CONGREGATION_UPDATED: revertFieldChange(),
  CONGREGATION_ARCHIVED: revertArchived("CONGREGATION_RESTORED"),
  CONGREGATION_RESTORED: revertCreated("CONGREGATION_ARCHIVED", "archive"),

  USER_CREATED: revertCreated("USER_ARCHIVED"),
  USER_UPDATED: revertFieldChange(),
  USER_ROLE_CHANGED: revertUserFlag,
  USER_GROUP_CHANGED: revertUserFlag,
  USER_ACTIVATED: revertUserFlag,
  USER_DEACTIVATED: revertUserFlag,
  USER_ARCHIVED: revertArchived("USER_RESTORED"),
  USER_RESTORED: revertCreated("USER_ARCHIVED", "archive"),

  GROUP_CREATED: revertCreated("GROUP_ARCHIVED"),
  GROUP_UPDATED: revertFieldChange(),
  GROUP_ARCHIVED: revertArchived("GROUP_RESTORED"),
  GROUP_RESTORED: revertCreated("GROUP_ARCHIVED", "archive"),
  GROUPS_IMPORTED: revertGroupsImported,
};

// Kontrola kompletności: każdy cofalny typ z katalogu ma handler.
for (const [code, def] of EVENT_TYPE_MAP) {
  if (def.reversible && !HANDLERS[code as EventType]) {
    throw new Error(`Brak handlera cofania dla ${code}`);
  }
}

