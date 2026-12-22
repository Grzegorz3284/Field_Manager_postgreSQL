// K3, K5: grupy służby i import z arkusza z podglądem (naprawia S13 – tylko bieżący zbór).
import { and, eq, isNull, sql } from "drizzle-orm";
import { parseGroupsTsv, type GroupDto, type GroupInput, type GroupsImportResult } from "../shared";
import type { Db, DbOrTx } from "../config/db";
import { serviceGroups, users } from "../models/schema";
import { runCommand } from "../utils/command";
import type { ScopedContext } from "../utils/context";
import { conflict, notFound } from "../utils/errors";
import { changedFields, groupAdapter, userAdapter } from "./eventAdapters";

export class GroupService {
  constructor(private readonly db: Db) {}

  async list(ctx: ScopedContext): Promise<GroupDto[]> {
    const res = await this.db.execute(sql`
      SELECT g.*, (SELECT count(*) FROM users u WHERE u.group_id = g.id AND u.archived_at IS NULL)::int AS member_count
      FROM service_groups g
      WHERE g.congregation_id = ${ctx.congregationId} AND g.archived_at IS NULL
      ORDER BY g.number`);
    return res.rows.map((r) => ({
      id: r.id as string,
      number: r.number as number,
      name: (r.name as string) ?? null,
      memberCount: Number(r.member_count),
      version: r.version as number,
    }));
  }

  async create(ctx: ScopedContext, input: GroupInput) {
    return runCommand(this.db, ctx, async (tx, ev) => {
      const [g] = await tx
        .insert(serviceGroups)
        .values({ congregationId: ctx.congregationId, number: input.number, name: input.name ?? null })
        .returning();
      await ev.record({
        type: "GROUP_CREATED",
        entityType: "GROUP",
        entityId: g!.id,
        congregationId: ctx.congregationId,
        entityVersion: g!.version,
        after: { number: g!.number, name: g!.name },
      });
      return { id: g!.id };
    });
  }

  async update(ctx: ScopedContext, id: string, input: GroupInput) {
    return runCommand(this.db, ctx, async (tx, ev) => {
      const cur = await groupAdapter.lock(tx, id, ctx.congregationId);
      if (!cur || cur.archivedAt) throw notFound("Grupa");
      const change = changedFields(cur, { number: input.number, name: input.name ?? null });
      if (!change) return;
      const v = await groupAdapter.apply(tx, id, change.after);
      await ev.record({
        type: "GROUP_UPDATED",
        entityType: "GROUP",
        entityId: id,
        congregationId: ctx.congregationId,
        entityVersion: v,
        ...change,
      });
    });
  }

  async archive(ctx: ScopedContext, id: string) {
    return runCommand(this.db, ctx, async (tx, ev) => {
      const cur = await groupAdapter.lock(tx, id, ctx.congregationId);
      if (!cur || cur.archivedAt) throw notFound("Grupa");
      const members = await tx
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.groupId, id), isNull(users.archivedAt)))
        .limit(1);
      if (members.length) throw conflict("GROUP_NOT_EMPTY", "Grupa ma członków – najpierw ich przenieś");
      const archivedAt = new Date().toISOString();
      const v = await groupAdapter.apply(tx, id, { archivedAt });
      await ev.record({
        type: "GROUP_ARCHIVED",
        entityType: "GROUP",
        entityId: id,
        congregationId: ctx.congregationId,
        entityVersion: v,
        before: cur,
        after: { archivedAt },
      });
    });
  }

  /**
   * Import grup: kolumna = numer grupy, użytkownicy dopasowani po imieniu i nazwisku
   * w bieżącym zborze. Osoby nieobecne w arkuszu tracą grupę (jak dawniej „-”).
   * dryRun = podgląd zmian bez zapisu. Zapis w jednej transakcji, cofany jako całość.
   */
  async import(ctx: ScopedContext, rawText: string, dryRun: boolean): Promise<GroupsImportResult> {
    const rows = parseGroupsTsv(rawText);
    const compute = async (db: DbOrTx) => {
      const groups = await db
        .select()
        .from(serviceGroups)
        .where(and(eq(serviceGroups.congregationId, ctx.congregationId), isNull(serviceGroups.archivedAt)));
      const members = await db
        .select({ id: users.id, name: users.displayName, groupId: users.groupId })
        .from(users)
        .where(and(eq(users.congregationId, ctx.congregationId), isNull(users.archivedAt)))
        .orderBy(users.createdAt);
      const byName = new Map<string, (typeof members)[number]>();
      for (const m of members) if (!byName.has(m.name)) byName.set(m.name, m);
      const groupNumberById = new Map(groups.map((g) => [g.id, g.number]));
      const desired = new Map<string, number | null>(members.map((m) => [m.id, null]));
      const warnings: string[] = [];
      for (const r of rows) {
        const m = byName.get(r.name);
        if (!m) {
          warnings.push(`Użytkownik „${r.name}” nie istnieje w zborze (grupa ${r.groupNumber}).`);
          continue;
        }
        desired.set(m.id, r.groupNumber);
      }
      const changes = members
        .map((m) => ({
          userId: m.id,
          userName: m.name,
          fromGroup: m.groupId ? (groupNumberById.get(m.groupId) ?? null) : null,
          toGroup: desired.get(m.id) ?? null,
        }))
        .filter((c) => c.fromGroup !== c.toGroup);
      return { changes, warnings, groups };
    };

    if (dryRun || rows.length === 0) {
      const { changes, warnings } = await compute(this.db);
      if (rows.length === 0) warnings.push("Brak danych do importu.");
      return { applied: false, changes: rows.length ? changes : [], warnings, correlationId: null };
    }

    return runCommand(this.db, ctx, async (tx, ev) => {
      // Blokada zboru szereguje równoczesne importy.
      await tx.execute(sql`SELECT id FROM congregations WHERE id = ${ctx.congregationId} FOR UPDATE`);
      const { changes, warnings, groups } = await compute(tx);
      const groupIdByNumber = new Map(groups.map((g) => [g.number, g.id]));
      for (const n of new Set(changes.map((c) => c.toGroup).filter((n): n is number => n !== null))) {
        if (groupIdByNumber.has(n)) continue;
        const [g] = await tx
          .insert(serviceGroups)
          .values({ congregationId: ctx.congregationId, number: n })
          .returning();
        groupIdByNumber.set(n, g!.id);
        await ev.record({
          type: "GROUP_CREATED",
          entityType: "GROUP",
          entityId: g!.id,
          congregationId: ctx.congregationId,
          entityVersion: g!.version,
          after: { number: n, name: null },
        });
      }
      await ev.record({
        type: "GROUPS_IMPORTED",
        entityType: "GROUP",
        congregationId: ctx.congregationId,
        after: { changed: changes.length, rows: rows.length },
        metadata: { warnings: warnings.slice(0, 50) },
      });
      for (const c of changes) {
        const cur = await userAdapter.lock(tx, c.userId, ctx.congregationId);
        if (!cur) continue;
        const groupId = c.toGroup === null ? null : groupIdByNumber.get(c.toGroup)!;
        const change = changedFields(cur, { groupId });
        if (!change) continue;
        const v = await userAdapter.apply(tx, c.userId, change.after);
        await ev.record({
          type: "USER_GROUP_CHANGED",
          entityType: "USER",
          entityId: c.userId,
          subjectUserId: c.userId,
          congregationId: ctx.congregationId,
          entityVersion: v,
          ...change,
          metadata: { fromGroup: c.fromGroup, toGroup: c.toGroup, import: true },
        });
      }
      return { applied: true, changes, warnings, correlationId: ev.correlationId };
    });
  }
}
