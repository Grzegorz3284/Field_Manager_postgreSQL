// K4: użytkownicy (głosiciele) z ochroną przed eskalacją uprawnień (S5).
import { and, eq, sql } from "drizzle-orm";
import {
  canGrantRole,
  canManageUserWithRole,
  can,
  type UserCreateInput,
  type UserDetail,
  type UserListItem,
  type UserUpdateInput,
} from "../shared";
import type { Db, DbOrTx, Tx } from "../config/db";
import { serviceGroups, users } from "../models/schema";
import { runCommand, type EventRecorder } from "../utils/command";
import type { ScopedContext } from "../utils/context";
import { badRequest, conflict, forbidden, notFound } from "../utils/errors";
import { changedFields, userAdapter, userSnapshot } from "./eventAdapters";
import { generateTemporaryPassword, hashPassword } from "../utils/password";
import { assignmentHistory } from "./assignmentQueries";
import { escapeLike } from "./territory";

export async function queryUsers(
  db: DbOrTx,
  congregationId: string,
  f: { q?: string; groupId?: string; includeArchived?: boolean; ids?: string[] } = {},
): Promise<UserListItem[]> {
  const conds = [sql`u.congregation_id = ${congregationId}`];
  if (!f.includeArchived) conds.push(sql`u.archived_at IS NULL`);
  if (f.q) conds.push(sql`(u.display_name ILIKE ${"%" + escapeLike(f.q) + "%"} OR u.login ILIKE ${"%" + escapeLike(f.q) + "%"})`);
  if (f.groupId) conds.push(sql`u.group_id = ${f.groupId}`);
  if (f.ids) conds.push(sql`u.id = ANY(${sql.param(f.ids)}::uuid[])`);
  const res = await db.execute(sql`
    SELECT u.*, g.number AS group_number,
      (SELECT count(*) FROM assignments a WHERE a.user_id = u.id AND a.status = 'OPEN')::int AS open_count,
      (SELECT count(*) FROM assignments a WHERE a.user_id = u.id AND a.status <> 'VOIDED')::int AS total_count
    FROM users u
    LEFT JOIN service_groups g ON g.id = u.group_id
    WHERE ${sql.join(conds, sql` AND `)}
    ORDER BY open_count DESC, u.display_name`);
  return res.rows.map((r) => ({
    id: r.id as string,
    displayName: r.display_name as string,
    login: r.login as string,
    role: r.role as UserListItem["role"],
    isActive: r.is_active as boolean,
    phone: (r.phone as string) ?? null,
    groupId: (r.group_id as string) ?? null,
    groupNumber: (r.group_number as number) ?? null,
    notes: (r.notes as string) ?? null,
    openAssignments: Number(r.open_count),
    totalAssignments: Number(r.total_count),
    lockedUntil: r.locked_until && new Date(r.locked_until as string) > new Date() ? new Date(r.locked_until as string).toISOString() : null,
    archivedAt: r.archived_at ? new Date(r.archived_at as string).toISOString() : null,
    version: r.version as number,
  }));
}

export class UserService {
  constructor(private readonly db: Db) {}

  async list(ctx: ScopedContext, f: { q?: string; groupId?: string; includeArchived?: boolean }) {
    const items = await queryUsers(this.db, ctx.congregationId, f);
    return can(ctx.user.role, "user.readPhone") ? items : items.map((u) => ({ ...u, phone: null }));
  }

  async get(ctx: ScopedContext, id: string): Promise<UserDetail> {
    const [item] = await queryUsers(this.db, ctx.congregationId, { ids: [id], includeArchived: true });
    if (!item) throw notFound("Użytkownik");
    const [extra] = await this.db
      .select({ lastLoginAt: users.lastLoginAt, mustChangePassword: users.mustChangePassword })
      .from(users)
      .where(eq(users.id, id));
    const all = await assignmentHistory(this.db, ctx.congregationId, { userId: id });
    return {
      ...item,
      phone: can(ctx.user.role, "user.readPhone") ? item.phone : null,
      lastLoginAt: extra?.lastLoginAt?.toISOString() ?? null,
      mustChangePassword: extra?.mustChangePassword ?? false,
      current: all.filter((a) => a.status === "OPEN"),
      history: all.filter((a) => a.status === "RETURNED"),
    };
  }

  private async assertGroup(tx: Tx, congregationId: string, groupId: string | null | undefined) {
    if (!groupId) return;
    const [g] = await tx
      .select({ id: serviceGroups.id, archivedAt: serviceGroups.archivedAt })
      .from(serviceGroups)
      .where(and(eq(serviceGroups.id, groupId), eq(serviceGroups.congregationId, congregationId)));
    if (!g || g.archivedAt) throw badRequest("INVALID_GROUP", "Nieznana grupa");
  }

  /** Tworzy konto z hasłem tymczasowym (wymuszona zmiana przy pierwszym logowaniu). */
  async create(ctx: ScopedContext, input: UserCreateInput) {
    if (input.role === "SUPERADMIN") throw badRequest("INVALID_ROLE", "Superadministratora tworzy się z CLI");
    if (!canGrantRole(ctx.user.role, input.role)) throw forbidden("Nie możesz nadać roli wyższej niż własna");
    const temporaryPassword = generateTemporaryPassword();
    const passwordHash = await hashPassword(temporaryPassword);
    const result = await runCommand(this.db, ctx, async (tx, ev) => {
      await this.assertGroup(tx, ctx.congregationId, input.groupId);
      const [row] = await tx
        .insert(users)
        .values({
          congregationId: ctx.congregationId,
          displayName: input.displayName,
          login: input.login,
          passwordHash,
          role: input.role,
          phone: input.phone ?? null,
          groupId: input.groupId ?? null,
          notes: input.notes ?? null,
          mustChangePassword: true,
        })
        .returning();
      await ev.record({
        type: "USER_CREATED",
        entityType: "USER",
        entityId: row!.id,
        subjectUserId: row!.id,
        congregationId: ctx.congregationId,
        entityVersion: row!.version,
        after: userSnapshot(row!),
      });
      return { id: row!.id };
    });
    return { ...result, temporaryPassword };
  }

  async update(ctx: ScopedContext, id: string, input: UserUpdateInput) {
    const { version, ...patch } = input;
    return runCommand(this.db, ctx, async (tx, ev) => {
      const current = await userAdapter.lock(tx, id, ctx.congregationId);
      if (!current) throw notFound("Użytkownik");
      if (current.archivedAt) throw conflict("ARCHIVED", "Użytkownik jest zarchiwizowany");
      if (current.version !== version) {
        throw conflict("VERSION_CONFLICT", "Dane użytkownika zostały zmienione przez kogoś innego", { current });
      }
      const self = id === ctx.user.id;
      if (!self && !canManageUserWithRole(ctx.user.role, current.role as never)) throw forbidden();
      if (patch.role !== undefined && patch.role !== current.role) {
        if (self) throw forbidden("Nie możesz zmienić własnej roli");
        if (!canGrantRole(ctx.user.role, patch.role)) throw forbidden("Nie możesz nadać roli wyższej niż własna");
        if (patch.role === "SUPERADMIN") throw badRequest("INVALID_ROLE", "Rola niedostępna w zborze");
      }
      if (patch.isActive === false && self) throw forbidden("Nie możesz dezaktywować własnego konta");
      await this.assertGroup(tx, ctx.congregationId, patch.groupId);

      const change = changedFields(current, patch);
      if (!change) return { id, version: current.version };
      const newVersion = await userAdapter.apply(tx, id, change.after);
      await recordUserChanges(ev, ctx.congregationId, id, newVersion, change);
      return { id, version: newVersion };
    });
  }

  async archive(ctx: ScopedContext, id: string) {
    return runCommand(this.db, ctx, async (tx, ev) => {
      const current = await userAdapter.lock(tx, id, ctx.congregationId);
      if (!current) throw notFound("Użytkownik");
      if (current.archivedAt) throw conflict("ARCHIVED", "Użytkownik jest już zarchiwizowany");
      if (id === ctx.user.id) throw forbidden("Nie możesz zarchiwizować własnego konta");
      if (!canManageUserWithRole(ctx.user.role, current.role as never)) throw forbidden();
      await assertNoOpenAssignmentsForUser(tx, id);
      const archivedAt = new Date().toISOString();
      const v = await userAdapter.apply(tx, id, { archivedAt });
      await tx.execute(sql`UPDATE sessions SET revoked_at = now(), revoked_reason = 'user_archived'
        WHERE user_id = ${id} AND revoked_at IS NULL`);
      await ev.record({
        type: "USER_ARCHIVED",
        entityType: "USER",
        entityId: id,
        subjectUserId: id,
        congregationId: ctx.congregationId,
        entityVersion: v,
        before: current,
        after: { archivedAt },
      });
    });
  }

  async restore(ctx: ScopedContext, id: string) {
    return runCommand(this.db, ctx, async (tx, ev) => {
      const current = await userAdapter.lock(tx, id, ctx.congregationId);
      if (!current) throw notFound("Użytkownik");
      if (!current.archivedAt) throw conflict("NOT_ARCHIVED", "Użytkownik nie jest zarchiwizowany");
      if (!canManageUserWithRole(ctx.user.role, current.role as never)) throw forbidden();
      const v = await userAdapter.apply(tx, id, { archivedAt: null });
      await ev.record({
        type: "USER_RESTORED",
        entityType: "USER",
        entityId: id,
        subjectUserId: id,
        congregationId: ctx.congregationId,
        entityVersion: v,
        before: { archivedAt: current.archivedAt },
        after: { archivedAt: null },
      });
    });
  }
}

/** Zmiany roli, aktywności i grupy dostają własne typy zdarzeń (audyt administracyjny). */
export async function recordUserChanges(
  ev: EventRecorder,
  congregationId: string | null,
  userId: string,
  entityVersion: number,
  change: { before: Record<string, unknown>; after: Record<string, unknown> },
) {
  const special: [string, "USER_ROLE_CHANGED" | "USER_GROUP_CHANGED" | null][] = [
    ["role", "USER_ROLE_CHANGED"],
    ["groupId", "USER_GROUP_CHANGED"],
    ["isActive", null],
  ];
  const rest = { before: { ...change.before }, after: { ...change.after } };
  for (const [key, type] of special) {
    if (!(key in change.after)) continue;
    delete rest.before[key];
    delete rest.after[key];
    const eventType =
      type ?? (change.after[key] ? "USER_ACTIVATED" : "USER_DEACTIVATED");
    await ev.record({
      type: eventType,
      entityType: "USER",
      entityId: userId,
      subjectUserId: userId,
      congregationId,
      entityVersion,
      before: { [key]: change.before[key] },
      after: { [key]: change.after[key] },
    });
  }
  if (Object.keys(rest.after).length) {
    await ev.record({
      type: "USER_UPDATED",
      entityType: "USER",
      entityId: userId,
      subjectUserId: userId,
      congregationId,
      entityVersion,
      ...rest,
    });
  }
}

export async function assertNoOpenAssignmentsForUser(tx: DbOrTx, userId: string) {
  const res = await tx.execute(
    sql`SELECT 1 FROM assignments WHERE user_id = ${userId} AND status = 'OPEN' LIMIT 1`,
  );
  if (res.rows.length) throw conflict("USER_HAS_TERRITORIES", "Użytkownik ma przydzielone tereny");
}
