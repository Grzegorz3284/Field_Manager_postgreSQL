// Logowanie, sesje, zmiana i reset hasła (S2, S3, S6).
import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { canManageUserWithRole, type SessionDto, type ChangePasswordInput } from "../shared";
import type { Config } from "../config/env";
import type { Db } from "../config/db";
import { sessions, users } from "../models/schema";
import { runCommand } from "../utils/command";
import type { AuthUser, RequestContext, ScopedContext } from "../utils/context";
import { AppError, badRequest, forbidden, notFound, unauthorized } from "../utils/errors";
import {
  dummyPasswordHash,
  generateTemporaryPassword,
  hashPassword,
  verifyPassword,
} from "../utils/password";

export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export interface LoginResult {
  token: string;
  user: AuthUser;
  expiresAt: Date;
}

const INVALID = () => new AppError(401, "INVALID_CREDENTIALS", "Nieprawidłowy login lub hasło");

export class AuthService {
  constructor(
    private readonly db: Db,
    private readonly config: Config,
  ) {}

  async login(ctx: RequestContext, login: string, password: string): Promise<LoginResult> {
    const [user] = await this.db.select().from(users).where(eq(users.login, login)).limit(1);
    const now = new Date();

    if (!user) {
      await verifyPassword(await dummyPasswordHash(), password); // stały czas
      await runCommand(this.db, ctx, (_tx, ev) =>
        ev.record({
          type: "AUTH_LOGIN_FAILED",
          entityType: "SESSION",
          metadata: { login: login.slice(0, 64), reason: "unknown_login" },
        }),
      );
      throw INVALID();
    }

    const locked = user.lockedUntil && user.lockedUntil > now;
    const { ok, needsRehash } = locked
      ? (await verifyPassword(await dummyPasswordHash(), password), { ok: false, needsRehash: false })
      : await verifyPassword(user.passwordHash, password);
    const usable = user.isActive && !user.archivedAt;

    if (!ok || !usable) {
      await runCommand(this.db, ctx, async (tx, ev) => {
        const reason = locked ? "locked" : !ok ? "bad_password" : "inactive";
        let lockNow = false;
        if (!locked && !ok) {
          const failed = user.failedLoginCount + 1;
          lockNow = failed >= this.config.loginMaxFailed;
          await tx
            .update(users)
            .set({
              failedLoginCount: lockNow ? 0 : failed,
              lockedUntil: lockNow ? new Date(now.getTime() + this.config.loginLockMs) : user.lockedUntil,
            })
            .where(eq(users.id, user.id));
        }
        await ev.record({
          type: "AUTH_LOGIN_FAILED",
          entityType: "USER",
          entityId: user.id,
          subjectUserId: user.id,
          congregationId: user.congregationId,
          metadata: { reason },
        });
        if (lockNow) {
          await ev.record({
            type: "AUTH_ACCOUNT_LOCKED",
            entityType: "USER",
            entityId: user.id,
            subjectUserId: user.id,
            congregationId: user.congregationId,
            metadata: { lockMinutes: this.config.loginLockMs / 60_000 },
          });
        }
      });
      throw INVALID();
    }

    const token = randomBytes(32).toString("base64url");
    const expiresAt = new Date(now.getTime() + this.config.sessionAbsoluteMs);
    const authUser = toAuthUser(user);
    const sessionCtx: RequestContext = { ...ctx, user: authUser };
    await runCommand(this.db, sessionCtx, async (tx, ev) => {
      await tx
        .update(users)
        .set({
          failedLoginCount: 0,
          lockedUntil: null,
          lastLoginAt: now,
          ...(needsRehash ? { passwordHash: await hashPassword(password) } : {}),
        })
        .where(eq(users.id, user.id));
      await tx.insert(sessions).values({
        id: hashToken(token),
        userId: user.id,
        expiresAt,
        ip: ctx.ip,
        userAgent: ctx.userAgent?.slice(0, 300) ?? null,
      });
      await ev.record({
        type: "AUTH_LOGIN_SUCCEEDED",
        entityType: "USER",
        entityId: user.id,
        subjectUserId: user.id,
        congregationId: user.congregationId,
        metadata: needsRehash ? { passwordRehashed: true } : {},
      });
    });
    return { token, user: authUser, expiresAt };
  }

  /** Odczyt sesji z tokenu; uwzględnia wygaśnięcie po bezczynności i blokadę konta. */
  async resolveSession(token: string): Promise<{ sessionId: string; user: AuthUser } | null> {
    const id = hashToken(token);
    const now = new Date();
    const rows = await this.db
      .select({ s: sessions, u: users })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(and(eq(sessions.id, id), isNull(sessions.revokedAt), gt(sessions.expiresAt, now)))
      .limit(1);
    const row = rows[0];
    if (!row) return null;
    if (!row.u.isActive || row.u.archivedAt) {
      await this.revokeSessionRaw(id, "user_inactive");
      return null;
    }
    if (now.getTime() - row.s.lastSeenAt.getTime() > this.config.sessionIdleMs) {
      await this.revokeSessionRaw(id, "idle_timeout");
      return null;
    }
    if (now.getTime() - row.s.lastSeenAt.getTime() > 60_000) {
      await this.db.update(sessions).set({ lastSeenAt: now }).where(eq(sessions.id, id));
    }
    return { sessionId: id, user: toAuthUser(row.u) };
  }

  private async revokeSessionRaw(id: string, reason: string) {
    await this.db
      .update(sessions)
      .set({ revokedAt: new Date(), revokedReason: reason })
      .where(and(eq(sessions.id, id), isNull(sessions.revokedAt)));
  }

  async logout(ctx: RequestContext) {
    if (!ctx.sessionId || !ctx.user) return;
    const user = ctx.user;
    const sessionId = ctx.sessionId;
    await runCommand(this.db, ctx, async (tx, ev) => {
      await tx
        .update(sessions)
        .set({ revokedAt: new Date(), revokedReason: "logout" })
        .where(eq(sessions.id, sessionId));
      await ev.record({
        type: "AUTH_LOGOUT",
        entityType: "USER",
        entityId: user.id,
        subjectUserId: user.id,
        congregationId: user.congregationId,
      });
    });
  }

  async changeOwnPassword(ctx: RequestContext, input: ChangePasswordInput) {
    if (!ctx.user) throw unauthorized();
    const actor = ctx.user;
    const [user] = await this.db.select().from(users).where(eq(users.id, actor.id));
    if (!user) throw unauthorized();
    const { ok } = await verifyPassword(user.passwordHash, input.currentPassword);
    if (!ok) throw badRequest("WRONG_PASSWORD", "Obecne hasło jest nieprawidłowe");
    if (input.currentPassword === input.newPassword) {
      throw badRequest("SAME_PASSWORD", "Nowe hasło musi różnić się od obecnego");
    }
    const newHash = await hashPassword(input.newPassword);
    await runCommand(this.db, ctx, async (tx, ev) => {
      await tx
        .update(users)
        .set({
          passwordHash: newHash,
          mustChangePassword: false,
          passwordChangedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(users.id, actor.id));
      // Wszystkie inne sesje użytkownika zostają unieważnione.
      await tx
        .update(sessions)
        .set({ revokedAt: new Date(), revokedReason: "password_changed" })
        .where(
          and(
            eq(sessions.userId, actor.id),
            isNull(sessions.revokedAt),
            ctx.sessionId ? sql`${sessions.id} <> ${ctx.sessionId}` : sql`true`,
          ),
        );
      await ev.record({
        type: "USER_PASSWORD_CHANGED",
        entityType: "USER",
        entityId: actor.id,
        subjectUserId: actor.id,
        congregationId: actor.congregationId,
      });
    });
  }

  /** Reset przez administratora: hasło tymczasowe + wymuszona zmiana (decyzja 10). */
  async resetPassword(ctx: ScopedContext, userId: string): Promise<{ temporaryPassword: string }> {
    const temporaryPassword = generateTemporaryPassword();
    const newHash = await hashPassword(temporaryPassword);
    await runCommand(this.db, ctx, async (tx, ev) => {
      const [target] = await tx
        .select()
        .from(users)
        .where(and(eq(users.id, userId), eq(users.congregationId, ctx.congregationId)))
        .for("update");
      if (!target || target.archivedAt) throw notFound("Użytkownik");
      if (target.id === ctx.user.id) throw forbidden("Własne hasło zmień w ustawieniach konta");
      if (!canManageUserWithRole(ctx.user.role, target.role)) throw forbidden();
      await tx
        .update(users)
        .set({
          passwordHash: newHash,
          mustChangePassword: true,
          failedLoginCount: 0,
          lockedUntil: null,
          passwordChangedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(users.id, target.id));
      await tx
        .update(sessions)
        .set({ revokedAt: new Date(), revokedReason: "password_reset" })
        .where(and(eq(sessions.userId, target.id), isNull(sessions.revokedAt)));
      await ev.record({
        type: "USER_PASSWORD_RESET",
        entityType: "USER",
        entityId: target.id,
        subjectUserId: target.id,
        congregationId: ctx.congregationId,
      });
    });
    return { temporaryPassword };
  }

  async unlockUser(ctx: ScopedContext, userId: string) {
    await runCommand(this.db, ctx, async (tx, ev) => {
      const [target] = await tx
        .select()
        .from(users)
        .where(and(eq(users.id, userId), eq(users.congregationId, ctx.congregationId)))
        .for("update");
      if (!target) throw notFound("Użytkownik");
      if (!canManageUserWithRole(ctx.user.role, target.role)) throw forbidden();
      await tx.update(users).set({ lockedUntil: null, failedLoginCount: 0 }).where(eq(users.id, userId));
      await ev.record({
        type: "USER_UNLOCKED",
        entityType: "USER",
        entityId: userId,
        subjectUserId: userId,
        congregationId: ctx.congregationId,
      });
    });
  }

  async listSessions(userId: string, currentSessionId: string | null): Promise<SessionDto[]> {
    const rows = await this.db
      .select()
      .from(sessions)
      .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt), gt(sessions.expiresAt, new Date())))
      .orderBy(sql`${sessions.lastSeenAt} DESC`);
    return rows.map((s) => ({
      id: s.id.slice(0, 16),
      createdAt: s.createdAt.toISOString(),
      lastSeenAt: s.lastSeenAt.toISOString(),
      expiresAt: s.expiresAt.toISOString(),
      ip: s.ip,
      userAgent: s.userAgent,
      current: s.id === currentSessionId,
    }));
  }

  /** Zakończenie sesji: własnej (po prefiksie id) albo wszystkich sesji użytkownika (admin). */
  async revokeSessions(ctx: RequestContext, userId: string, idPrefix: string | null, congregationId: string | null) {
    if (!ctx.user) throw unauthorized();
    await runCommand(this.db, ctx, async (tx, ev) => {
      const res = await tx
        .update(sessions)
        .set({ revokedAt: new Date(), revokedReason: idPrefix ? "revoked" : "revoked_all" })
        .where(
          and(
            eq(sessions.userId, userId),
            isNull(sessions.revokedAt),
            idPrefix ? sql`${sessions.id} LIKE ${idPrefix + "%"}` : sql`true`,
          ),
        )
        .returning({ id: sessions.id });
      await ev.record({
        type: "AUTH_SESSION_REVOKED",
        entityType: "USER",
        entityId: userId,
        subjectUserId: userId,
        congregationId,
        metadata: { count: res.length },
      });
    });
  }

  /** Sprzątanie wygasłych sesji i kluczy idempotencji (B6). */
  async cleanup() {
    await this.db.execute(sql`DELETE FROM sessions WHERE expires_at < now() - interval '30 days'`);
    await this.db.execute(sql`DELETE FROM idempotency_keys WHERE created_at < now() - interval '24 hours'`);
  }
}

export function toAuthUser(u: typeof users.$inferSelect): AuthUser {
  return {
    id: u.id,
    displayName: u.displayName,
    login: u.login,
    role: u.role,
    congregationId: u.congregationId,
    mustChangePassword: u.mustChangePassword,
  };
}
