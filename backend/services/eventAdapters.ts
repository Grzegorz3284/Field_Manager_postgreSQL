// Jednolity opis encji dla zapisu zdarzeń i cofania: ten sam „snapshot” trafia do
// before/after, a cofnięcie edycji porównuje go z bieżącym stanem (porównanie trzystronne).
import { and, eq, sql, type SQL } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import type { EntityType } from "../shared";
import type { Tx } from "../config/db";
import {
  congregations,
  serviceGroups,
  territories,
  territoryDoNotVisit,
  users,
} from "../models/schema";

export type Snapshot = Record<string, unknown>;

export interface EntityAdapter {
  entityType: EntityType;
  /** Pola edytowalne, które mogą pojawić się w before/after. */
  fields: readonly string[];
  /** Blokuje wiersz (FOR UPDATE) i zwraca snapshot albo null. */
  lock(tx: Tx, id: string, congregationId: string | null): Promise<(Snapshot & { id: string; version: number }) | null>;
  apply(tx: Tx, id: string, patch: Snapshot): Promise<number>;
}

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const toDate = (v: unknown) => (v == null ? null : new Date(String(v)));

function makeAdapter<T extends PgTable>(opts: {
  entityType: EntityType;
  table: T;
  fields: readonly string[];
  scope: (id: string, congregationId: string | null) => SQL;
  snapshot: (row: Record<string, unknown>) => Snapshot;
}): EntityAdapter {
  return {
    entityType: opts.entityType,
    fields: opts.fields,
    async lock(tx, id, congregationId) {
      const rows = (await tx
        .select()
        .from(opts.table as PgTable)
        .where(opts.scope(id, congregationId))
        .for("update")) as Record<string, unknown>[];
      const row = rows[0];
      if (!row) return null;
      return { id: row.id as string, version: row.version as number, ...opts.snapshot(row) };
    },
    async apply(tx, id, patch) {
      const set: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(patch)) {
        if (!opts.fields.includes(k)) continue;
        set[k] = k === "archivedAt" ? toDate(v) : v;
      }
      const table = opts.table as unknown as { id: never; version: never };
      const [res] = (await tx
        .update(opts.table)
        .set({ ...set, updatedAt: new Date(), version: sql`${table.version} + 1` } as never)
        .where(eq(table.id, id as never))
        .returning({ version: table.version })) as { version: number }[];
      return res!.version;
    },
  };
}

export const territoryAdapter = makeAdapter({
  entityType: "TERRITORY",
  table: territories,
  fields: [
    "number",
    "category",
    "localities",
    "description",
    "todoNote",
    "mapUrl",
    "latitude",
    "longitude",
    "archivedAt",
  ],
  scope: (id, cid) => and(eq(territories.id, id), eq(territories.congregationId, cid ?? ""))!,
  snapshot: (r) => territorySnapshot(r as typeof territories.$inferSelect),
});

export function territorySnapshot(r: typeof territories.$inferSelect): Snapshot {
  return {
    number: r.number,
    category: r.category,
    localities: r.localities,
    description: r.description,
    todoNote: r.todoNote,
    mapUrl: r.mapUrl,
    latitude: r.latitude,
    longitude: r.longitude,
    archivedAt: iso(r.archivedAt),
  };
}

export const userAdapter = makeAdapter({
  entityType: "USER",
  table: users,
  fields: ["displayName", "role", "phone", "groupId", "notes", "isActive", "archivedAt"],
  scope: (id, cid) =>
    cid === null ? eq(users.id, id) : and(eq(users.id, id), eq(users.congregationId, cid))!,
  snapshot: (r) => userSnapshot(r as typeof users.$inferSelect),
});

export function userSnapshot(r: typeof users.$inferSelect): Snapshot {
  return {
    displayName: r.displayName,
    login: r.login,
    role: r.role,
    phone: r.phone,
    groupId: r.groupId,
    notes: r.notes,
    isActive: r.isActive,
    archivedAt: iso(r.archivedAt),
  };
}

export const congregationAdapter = makeAdapter({
  entityType: "CONGREGATION",
  table: congregations,
  fields: ["name", "overdueAfterDays", "maxReadyPreview", "nearbyRadiusKm", "archivedAt"],
  scope: (id) => eq(congregations.id, id),
  snapshot: (r) => congregationSnapshot(r as typeof congregations.$inferSelect),
});

export function congregationSnapshot(r: typeof congregations.$inferSelect): Snapshot {
  return {
    name: r.name,
    slug: r.slug,
    overdueAfterDays: r.overdueAfterDays,
    maxReadyPreview: r.maxReadyPreview,
    nearbyRadiusKm: r.nearbyRadiusKm,
    archivedAt: iso(r.archivedAt),
  };
}

export const groupAdapter = makeAdapter({
  entityType: "GROUP",
  table: serviceGroups,
  fields: ["number", "name", "archivedAt"],
  scope: (id, cid) => and(eq(serviceGroups.id, id), eq(serviceGroups.congregationId, cid ?? ""))!,
  snapshot: (r) => {
    const g = r as typeof serviceGroups.$inferSelect;
    return { number: g.number, name: g.name, archivedAt: iso(g.archivedAt) };
  },
});

export const dnvAdapter = makeAdapter({
  entityType: "DNV_ENTRY",
  table: territoryDoNotVisit,
  fields: ["address", "note", "position", "archivedAt"],
  scope: (id, cid) =>
    and(eq(territoryDoNotVisit.id, id), eq(territoryDoNotVisit.congregationId, cid ?? ""))!,
  snapshot: (r) => {
    const d = r as typeof territoryDoNotVisit.$inferSelect;
    return {
      territoryId: d.territoryId,
      address: d.address,
      note: d.note,
      position: d.position,
      archivedAt: iso(d.archivedAt),
    };
  },
});

export const ADAPTERS: Record<string, EntityAdapter> = {
  TERRITORY: territoryAdapter,
  USER: userAdapter,
  CONGREGATION: congregationAdapter,
  GROUP: groupAdapter,
  DNV_ENTRY: dnvAdapter,
};

/** Wybiera z patcha tylko zmienione pola (do zdarzenia *_UPDATED). */
export function changedFields(current: Snapshot, patch: Snapshot): { before: Snapshot; after: Snapshot } | null {
  const before: Snapshot = {};
  const after: Snapshot = {};
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    if (JSON.stringify(current[k] ?? null) !== JSON.stringify(v ?? null)) {
      before[k] = current[k] ?? null;
      after[k] = v ?? null;
    }
  }
  return Object.keys(after).length ? { before, after } : null;
}
