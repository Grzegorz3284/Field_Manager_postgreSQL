// K2: zbory. Archiwizacja tylko pustego zboru (naprawia osieracanie danych z F12).
import { asc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import type { CongregationCreateInput, CongregationDto, CongregationUpdateInput } from "../shared";
import type { Db } from "../config/db";
import { congregations } from "../models/schema";
import { runCommand } from "../utils/command";
import type { RequestContext } from "../utils/context";
import { conflict, notFound } from "../utils/errors";
import type { MapImageStore } from "./mapImages";
import { changedFields, congregationAdapter, congregationSnapshot } from "./eventAdapters";

export function slugify(name: string): string {
  return (
    name
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/ł/g, "l")
      .replace(/Ł/g, "L")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 64) || "zbor"
  ).padEnd(2, "0");
}

export function toCongregationDto(c: typeof congregations.$inferSelect): CongregationDto {
  return {
    id: c.id,
    name: c.name,
    slug: c.slug,
    overdueAfterDays: c.overdueAfterDays,
    maxReadyPreview: c.maxReadyPreview,
    nearbyRadiusKm: c.nearbyRadiusKm,
    version: c.version,
    archivedAt: c.archivedAt?.toISOString() ?? null,
  };
}

export class CongregationService {
  constructor(
    private readonly db: Db,
    private readonly mapImages: MapImageStore,
  ) {}

  /** Przy starcie: każdy aktywny zbór ma swój folder na mapy. */
  async ensureMapFolders() {
    await this.mapImages.ensureFolders((await this.list()).map((c) => c.name));
  }

  async list(archived = false): Promise<CongregationDto[]> {
    const rows = await this.db
      .select()
      .from(congregations)
      .where(archived ? isNotNull(congregations.archivedAt) : isNull(congregations.archivedAt))
      .orderBy(asc(congregations.name));
    return rows.map(toCongregationDto);
  }

  async get(id: string): Promise<CongregationDto> {
    const [c] = await this.db.select().from(congregations).where(eq(congregations.id, id));
    if (!c) throw notFound("Zbór");
    return toCongregationDto(c);
  }

  async create(ctx: RequestContext, input: CongregationCreateInput) {
    const created = await runCommand(this.db, ctx, async (tx, ev) => {
      const [c] = await tx
        .insert(congregations)
        .values({
          name: input.name,
          slug: slugify(input.name),
          overdueAfterDays: input.overdueAfterDays,
          maxReadyPreview: input.maxReadyPreview ?? null,
          nearbyRadiusKm: input.nearbyRadiusKm ?? 1.2,
        })
        .returning();
      await ev.record({
        type: "CONGREGATION_CREATED",
        entityType: "CONGREGATION",
        entityId: c!.id,
        congregationId: c!.id,
        entityVersion: c!.version,
        after: congregationSnapshot(c!),
      });
      return { id: c!.id };
    });
    await this.mapImages.ensureFolders([input.name]);
    return created;
  }

  async update(ctx: RequestContext, id: string, input: CongregationUpdateInput) {
    const { version, ...patch } = input;
    let oldName: string | undefined;
    const updated = await runCommand(this.db, ctx, async (tx, ev) => {
      const cur = await congregationAdapter.lock(tx, id, null);
      if (!cur || cur.archivedAt) throw notFound("Zbór");
      if (cur.version !== version) throw conflict("VERSION_CONFLICT", "Ustawienia zboru zostały zmienione", { current: cur });
      oldName = cur.name as string;
      const change = changedFields(cur, patch);
      if (!change) return { version: cur.version };
      const v = await congregationAdapter.apply(tx, id, change.after);
      await ev.record({
        type: "CONGREGATION_UPDATED",
        entityType: "CONGREGATION",
        entityId: id,
        congregationId: id,
        entityVersion: v,
        ...change,
      });
      return { version: v };
    });
    if (oldName && patch.name && patch.name !== oldName) await this.mapImages.renameFolder(oldName, patch.name);
    return updated;
  }

  async archive(ctx: RequestContext, id: string) {
    return runCommand(this.db, ctx, async (tx, ev) => {
      const cur = await congregationAdapter.lock(tx, id, null);
      if (!cur || cur.archivedAt) throw notFound("Zbór");
      await assertCongregationEmpty(tx, id);
      const archivedAt = new Date().toISOString();
      const v = await congregationAdapter.apply(tx, id, { archivedAt });
      await ev.record({
        type: "CONGREGATION_ARCHIVED",
        entityType: "CONGREGATION",
        entityId: id,
        congregationId: id,
        entityVersion: v,
        before: cur,
        after: { archivedAt },
      });
    });
  }

  async restore(ctx: RequestContext, id: string) {
    await runCommand(this.db, ctx, async (tx, ev) => {
      const cur = await congregationAdapter.lock(tx, id, null);
      if (!cur) throw notFound("Zbór");
      if (!cur.archivedAt) throw conflict("NOT_ARCHIVED", "Zbór nie jest zarchiwizowany");
      const v = await congregationAdapter.apply(tx, id, { archivedAt: null });
      await ev.record({
        type: "CONGREGATION_RESTORED",
        entityType: "CONGREGATION",
        entityId: id,
        congregationId: id,
        entityVersion: v,
        before: { archivedAt: cur.archivedAt },
        after: { archivedAt: null },
      });
    });
    await this.ensureMapFolders();
  }
}

export async function assertCongregationEmpty(tx: Parameters<Parameters<Db["transaction"]>[0]>[0], id: string) {
  const res = await tx.execute(sql`
    SELECT (SELECT count(*) FROM users WHERE congregation_id = ${id} AND archived_at IS NULL)::int AS u,
           (SELECT count(*) FROM territories WHERE congregation_id = ${id} AND archived_at IS NULL)::int AS t`);
  const r = res.rows[0] as { u: number; t: number };
  if (r.u > 0 || r.t > 0) {
    throw conflict("CONGREGATION_NOT_EMPTY", `Zbór ma aktywnych użytkowników (${r.u}) lub tereny (${r.t})`);
  }
}
