// K6, K7: tereny i adresy „nie zachodzić”.
import { randomBytes } from "node:crypto";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import {
  can,
  normalizeMapUrl,
  type DnvEntryDto,
  type DnvEntryInput,
  type TerritoryCreateInput,
  type TerritoryDetail,
  type TerritoryListItem,
  type TerritoryUpdateInput,
} from "../shared";
import type { Db, DbOrTx } from "../config/db";
import { assignments, congregations, territories, territoryDoNotVisit } from "../models/schema";
import { runCommand } from "../utils/command";
import type { ScopedContext } from "../utils/context";
import { badRequest, conflict, forbidden, notFound } from "../utils/errors";
import { changedFields, dnvAdapter, territoryAdapter, territorySnapshot } from "./eventAdapters";
import { assignmentHistory } from "./assignmentQueries";
import type { MapImage, MapImageStore } from "./mapImages";

export interface TerritoryFilter {
  q?: string;
  number?: string;
  status?: "AVAILABLE" | "ASSIGNED" | "ARCHIVED" | "ACTIVE";
  onlyTodo?: boolean;
  ids?: string[];
}

/** Zapytanie na widoku territory_overview – jedno miejsce mapowania wiersza na DTO. */
export async function queryTerritories(
  db: DbOrTx,
  congregationId: string,
  f: TerritoryFilter = {},
): Promise<TerritoryListItem[]> {
  const conds = [sql`congregation_id = ${congregationId}`];
  if (f.status === "ARCHIVED") conds.push(sql`archived_at IS NOT NULL`);
  else {
    conds.push(sql`archived_at IS NULL`);
    if (f.status === "AVAILABLE" || f.status === "ASSIGNED") conds.push(sql`status = ${f.status}`);
  }
  if (f.number) conds.push(sql`number ILIKE ${escapeLike(f.number) + "%"}`);
  if (f.q) {
    conds.push(sql`(fm_localities_text(localities) ILIKE ${"%" + escapeLike(f.q) + "%"}
      OR number ILIKE ${escapeLike(f.q) + "%"})`);
  }
  if (f.onlyTodo) conds.push(sql`coalesce(btrim(todo_note), '') <> ''`);
  if (f.ids) conds.push(sql`id = ANY(${sql.param(f.ids)}::uuid[])`);
  const res = await db.execute(sql`
    SELECT * FROM territory_overview
    WHERE ${sql.join(conds, sql` AND `)}
    ORDER BY number_sort NULLS LAST, number`);
  return res.rows.map(mapOverviewRow);
}

export function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (m) => `\\${m}`);
}

const isoOrNull = (v: unknown) => (v ? new Date(v as string).toISOString() : null);

export function mapOverviewRow(r: Record<string, unknown>): TerritoryListItem {
  return {
    id: r.id as string,
    number: r.number as string,
    category: r.category as TerritoryListItem["category"],
    localities: r.localities as string[],
    description: (r.description as string) ?? null,
    todoNote: (r.todo_note as string) ?? null,
    mapUrl: (r.map_url as string) ?? null,
    latitude: (r.latitude as number) ?? null,
    longitude: (r.longitude as number) ?? null,
    status: r.status as TerritoryListItem["status"],
    version: r.version as number,
    archivedAt: isoOrNull(r.archived_at),
    current: r.current_assignment_id
      ? {
          assignmentId: r.current_assignment_id as string,
          userId: r.current_user_id as string,
          userName: r.current_user_name as string,
          assignedAt: isoOrNull(r.current_assigned_at)!,
        }
      : null,
    lastReturn: r.last_returned_at
      ? {
          returnedAt: isoOrNull(r.last_returned_at)!,
          userId: r.last_returned_user_id as string,
          userName: r.last_returned_user_name as string,
        }
      : null,
  };
}

export class TerritoryService {
  constructor(
    private readonly db: Db,
    private readonly mapHosts: readonly string[],
    private readonly mapImages: MapImageStore,
  ) {}

  list(ctx: ScopedContext, f: TerritoryFilter) {
    return queryTerritories(this.db, ctx.congregationId, f);
  }

  /** Teren, który użytkownik może obejrzeć: z uprawnieniem albo aktualnie mu przydzielony. */
  private async readable(ctx: ScopedContext, id: string) {
    const active = await queryTerritories(this.db, ctx.congregationId, { ids: [id] });
    const [item] = active.length
      ? active
      : await queryTerritories(this.db, ctx.congregationId, { ids: [id], status: "ARCHIVED" });
    if (!item) throw notFound("Teren");
    const role = ctx.user.role;
    const ownCurrent = item.current?.userId === ctx.user.id;
    if (!can(role, "territory.read") && !ownCurrent) throw forbidden();
    const [extra] = await this.db
      .select({ publicToken: territories.publicToken, congregationName: congregations.name })
      .from(territories)
      .innerJoin(congregations, eq(congregations.id, territories.congregationId))
      .where(eq(territories.id, id));
    if (!extra) throw notFound("Teren");
    return { item, extra, ownCurrent };
  }

  /** Plik graficzny mapy – te same uprawnienia co szczegóły terenu. */
  async mapImage(ctx: ScopedContext, id: string): Promise<MapImage> {
    const { item, extra } = await this.readable(ctx, id);
    const image = await this.mapImages.find(extra.congregationName, item.number);
    if (!image) throw notFound("Mapa");
    return image;
  }

  /** Blokada terenu na czas zapisu pliku; błąd zapisu wycofuje też wpis w dzienniku. */
  private async changeMapImage(ctx: ScopedContext, id: string, data: Buffer | null) {
    await runCommand(this.db, ctx, async (tx, ev) => {
      const current = await territoryAdapter.lock(tx, id, ctx.congregationId);
      if (!current) throw notFound("Teren");
      if (current.archivedAt) throw conflict("ARCHIVED", "Teren jest zarchiwizowany");
      const number = current.number as string;
      const [c] = await tx
        .select({ name: congregations.name })
        .from(congregations)
        .where(eq(congregations.id, ctx.congregationId));
      const old = await this.mapImages.find(c!.name, number);
      if (!data && !old) throw notFound("Mapa");
      // Bez entityId: zmiana pliku nie blokuje cofania wcześniejszych zmian danych terenu.
      const record = (file: string | null) =>
        ev.record({
          type: data ? "TERRITORY_MAP_UPLOADED" : "TERRITORY_MAP_REMOVED",
          entityType: "TERRITORY",
          territoryId: id,
          congregationId: ctx.congregationId,
          before: { mapFile: old?.file ?? null },
          after: { mapFile: file },
        });
      if (data) await record((await this.mapImages.save(c!.name, number, data)).file);
      else {
        await record(null);
        await this.mapImages.remove(c!.name, number);
      }
    });
  }

  saveMapImage(ctx: ScopedContext, id: string, data: Buffer) {
    return this.changeMapImage(ctx, id, data);
  }

  removeMapImage(ctx: ScopedContext, id: string) {
    return this.changeMapImage(ctx, id, null);
  }

  async get(ctx: ScopedContext, id: string): Promise<TerritoryDetail> {
    const { item, extra, ownCurrent } = await this.readable(ctx, id);
    const role = ctx.user.role;
    return {
      ...item,
      mapImageUrl: await this.mapImages.url(
        extra.congregationName,
        item.number,
        `/congregations/${ctx.congregationId}/territories/${id}/map`,
      ),
      publicToken: can(role, "territory.read") ? extra.publicToken : null,
      dnv: can(role, "dnv.read") || ownCurrent ? await this.listDnv(ctx.congregationId, id) : null,
      history: can(role, "territory.readHistory")
        ? await assignmentHistory(this.db, ctx.congregationId, { territoryId: id })
        : null,
    };
  }

  private cleanMap(mapUrl: string | null | undefined): string | null | undefined {
    if (mapUrl === undefined || mapUrl === null) return mapUrl;
    const safe = normalizeMapUrl(mapUrl, this.mapHosts);
    if (!safe) {
      throw badRequest("INVALID_MAP_URL", "Link do mapy musi być adresem https z dozwolonego serwisu map", {
        errors: [{ path: "mapUrl", message: `Dozwolone hosty: ${this.mapHosts.join(", ")}` }],
      });
    }
    return safe;
  }

  async create(ctx: ScopedContext, input: TerritoryCreateInput) {
    const mapUrl = this.cleanMap(input.mapUrl) ?? null;
    if ((input.latitude == null) !== (input.longitude == null)) {
      throw badRequest("INVALID_COORDS", "Podaj obie współrzędne albo żadnej");
    }
    return runCommand(this.db, ctx, async (tx, ev) => {
      const [row] = await tx
        .insert(territories)
        .values({
          congregationId: ctx.congregationId,
          number: input.number,
          category: input.category,
          localities: input.localities,
          description: input.description ?? null,
          todoNote: input.todoNote ?? null,
          mapUrl,
          latitude: input.latitude ?? null,
          longitude: input.longitude ?? null,
          publicToken: randomBytes(18).toString("base64url"),
        })
        .returning();
      await ev.record({
        type: "TERRITORY_CREATED",
        entityType: "TERRITORY",
        entityId: row!.id,
        territoryId: row!.id,
        congregationId: ctx.congregationId,
        entityVersion: row!.version,
        after: territorySnapshot(row!),
      });
      return { id: row!.id };
    });
  }

  async update(ctx: ScopedContext, id: string, input: TerritoryUpdateInput) {
    const { version, ...rest } = input;
    const patch: Record<string, unknown> = { ...rest };
    if ("mapUrl" in rest) patch.mapUrl = this.cleanMap(rest.mapUrl) ?? null;
    return runCommand(this.db, ctx, async (tx, ev) => {
      const current = await territoryAdapter.lock(tx, id, ctx.congregationId);
      if (!current) throw notFound("Teren");
      if (current.archivedAt) throw conflict("ARCHIVED", "Teren jest zarchiwizowany");
      if (current.version !== version) {
        throw conflict("VERSION_CONFLICT", "Teren został zmieniony przez kogoś innego", { current });
      }
      const lat = patch.latitude !== undefined ? patch.latitude : current.latitude;
      const lon = patch.longitude !== undefined ? patch.longitude : current.longitude;
      if ((lat == null) !== (lon == null)) throw badRequest("INVALID_COORDS", "Podaj obie współrzędne albo żadnej");
      const change = changedFields(current, patch);
      if (!change) return { id, version: current.version };
      const newVersion = await territoryAdapter.apply(tx, id, change.after);
      await ev.record({
        type: "TERRITORY_UPDATED",
        entityType: "TERRITORY",
        entityId: id,
        territoryId: id,
        congregationId: ctx.congregationId,
        entityVersion: newVersion,
        ...change,
      });
      return { id, version: newVersion };
    });
  }

  async archive(ctx: ScopedContext, id: string) {
    return runCommand(this.db, ctx, async (tx, ev) => {
      const current = await territoryAdapter.lock(tx, id, ctx.congregationId);
      if (!current) throw notFound("Teren");
      if (current.archivedAt) throw conflict("ARCHIVED", "Teren jest już zarchiwizowany");
      await assertNoOpenAssignment(tx, id);
      const archivedAt = new Date().toISOString();
      const v = await territoryAdapter.apply(tx, id, { archivedAt });
      await ev.record({
        type: "TERRITORY_ARCHIVED",
        entityType: "TERRITORY",
        entityId: id,
        territoryId: id,
        congregationId: ctx.congregationId,
        entityVersion: v,
        before: current,
        after: { archivedAt },
      });
    });
  }

  async restore(ctx: ScopedContext, id: string) {
    return runCommand(this.db, ctx, async (tx, ev) => {
      const current = await territoryAdapter.lock(tx, id, ctx.congregationId);
      if (!current) throw notFound("Teren");
      if (!current.archivedAt) throw conflict("NOT_ARCHIVED", "Teren nie jest zarchiwizowany");
      const v = await territoryAdapter.apply(tx, id, { archivedAt: null });
      await ev.record({
        type: "TERRITORY_RESTORED",
        entityType: "TERRITORY",
        entityId: id,
        territoryId: id,
        congregationId: ctx.congregationId,
        entityVersion: v,
        before: { archivedAt: current.archivedAt },
        after: { archivedAt: null },
      });
    });
  }

  async rotatePublicToken(ctx: ScopedContext, id: string) {
    const token = randomBytes(18).toString("base64url");
    const res = await this.db
      .update(territories)
      .set({ publicToken: token })
      .where(and(eq(territories.id, id), eq(territories.congregationId, ctx.congregationId)))
      .returning({ id: territories.id });
    if (!res.length) throw notFound("Teren");
    return { publicToken: token };
  }

  // ---- „Nie zachodzić” ----
  async listDnv(congregationId: string, territoryId: string): Promise<DnvEntryDto[]> {
    const rows = await this.db
      .select()
      .from(territoryDoNotVisit)
      .where(
        and(
          eq(territoryDoNotVisit.territoryId, territoryId),
          eq(territoryDoNotVisit.congregationId, congregationId),
          isNull(territoryDoNotVisit.archivedAt),
        ),
      )
      .orderBy(asc(territoryDoNotVisit.position), asc(territoryDoNotVisit.createdAt));
    return rows.map((r) => ({
      id: r.id,
      address: r.address,
      note: r.note,
      position: r.position,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  async addDnv(ctx: ScopedContext, territoryId: string, input: DnvEntryInput) {
    return runCommand(this.db, ctx, async (tx, ev) => {
      const t = await territoryAdapter.lock(tx, territoryId, ctx.congregationId);
      if (!t || t.archivedAt) throw notFound("Teren");
      const posRes = await tx.execute(
        sql`SELECT coalesce(max(position), 0) + 1 AS next FROM territory_do_not_visit WHERE territory_id = ${territoryId}`,
      );
      const next = Number((posRes.rows[0] as { next: number }).next);
      const [row] = await tx
        .insert(territoryDoNotVisit)
        .values({
          territoryId,
          congregationId: ctx.congregationId,
          address: input.address,
          note: input.note ?? null,
          position: Number(next),
          createdBy: ctx.user.id,
        })
        .returning();
      await ev.record({
        type: "DNV_ENTRY_ADDED",
        entityType: "DNV_ENTRY",
        entityId: row!.id,
        territoryId,
        congregationId: ctx.congregationId,
        entityVersion: row!.version,
        after: { territoryId, address: row!.address, note: row!.note, position: row!.position },
      });
      return { id: row!.id };
    });
  }

  async updateDnv(ctx: ScopedContext, territoryId: string, id: string, input: DnvEntryInput) {
    return runCommand(this.db, ctx, async (tx, ev) => {
      const cur = await dnvAdapter.lock(tx, id, ctx.congregationId);
      if (!cur || cur.archivedAt || cur.territoryId !== territoryId) throw notFound("Adres");
      const change = changedFields(cur, { address: input.address, note: input.note ?? null });
      if (!change) return;
      const v = await dnvAdapter.apply(tx, id, change.after);
      await ev.record({
        type: "DNV_ENTRY_UPDATED",
        entityType: "DNV_ENTRY",
        entityId: id,
        territoryId,
        congregationId: ctx.congregationId,
        entityVersion: v,
        ...change,
      });
    });
  }

  async removeDnv(ctx: ScopedContext, territoryId: string, id: string) {
    return runCommand(this.db, ctx, async (tx, ev) => {
      const cur = await dnvAdapter.lock(tx, id, ctx.congregationId);
      if (!cur || cur.archivedAt || cur.territoryId !== territoryId) throw notFound("Adres");
      const archivedAt = new Date().toISOString();
      const v = await dnvAdapter.apply(tx, id, { archivedAt });
      await ev.record({
        type: "DNV_ENTRY_REMOVED",
        entityType: "DNV_ENTRY",
        entityId: id,
        territoryId,
        congregationId: ctx.congregationId,
        entityVersion: v,
        before: cur,
        after: { archivedAt },
      });
    });
  }
}

export async function assertNoOpenAssignment(tx: DbOrTx, territoryId: string) {
  const open = await tx
    .select({ id: assignments.id })
    .from(assignments)
    .where(and(eq(assignments.territoryId, territoryId), eq(assignments.status, "OPEN")))
    .limit(1);
  if (open.length) throw conflict("TERRITORY_ASSIGNED", "Teren jest przydzielony – najpierw go zwróć");
}
