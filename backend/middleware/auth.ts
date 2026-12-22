import type { NextFunction, Request, RequestHandler, Response } from "express";
import { and, eq, isNull } from "drizzle-orm";
import { can, type Permission } from "../shared";
import type { Db } from "../config/db";
import { congregations } from "../models/schema";
import type { AuthService } from "../services/auth";
import type { ScopedContext } from "../utils/context";
import { AppError, forbidden, notFound, unauthorized } from "../utils/errors";
import { recordEvent } from "../utils/command";
import { randomUUID } from "node:crypto";

export const sessionCookieName = (secure: boolean) => (secure ? "__Host-fm_session" : "fm_session");

/** Wczytuje użytkownika z cookie sesji (nie wymaga zalogowania). */
export function sessionMiddleware(auth: AuthService, cookieName: string): RequestHandler {
  return async (req, _res, next) => {
    const token = req.cookies?.[cookieName];
    if (typeof token === "string" && token.length > 20 && token.length < 100) {
      const s = await auth.resolveSession(token);
      if (s) {
        req.ctx.user = s.user;
        req.ctx.sessionId = s.sessionId;
      }
    }
    next();
  };
}

const PASSWORD_GATE_ALLOWED = new Set(["/api/v1/auth/me", "/api/v1/auth/logout", "/api/v1/auth/password"]);

/** Wymaga zalogowania; konto z hasłem tymczasowym może tylko zmienić hasło. */
export const requireAuth: RequestHandler = (req, _res, next) => {
  if (!req.ctx.user) throw unauthorized();
  if (req.ctx.user.mustChangePassword && !PASSWORD_GATE_ALLOWED.has(req.originalUrl.split("?")[0]!)) {
    throw new AppError(403, "PASSWORD_CHANGE_REQUIRED", "Najpierw zmień hasło tymczasowe");
  }
  next();
};

export function requirePermission(permission: Permission): RequestHandler {
  return (req, _res, next) => {
    if (!req.ctx.user) throw unauthorized();
    if (!can(req.ctx.user.role, permission)) throw forbidden();
    next();
  };
}

/**
 * Zakres zboru (S4): użytkownik pracuje tylko w swoim zborze; superadmin w wybranym
 * z URL. Pierwsze wejście superadmina do zboru w danej sesji trafia do dziennika.
 */
export function congregationScope(db: Db): RequestHandler {
  const superadminVisits = new Set<string>();
  return async (req: Request, _res: Response, next: NextFunction) => {
    const user = req.ctx.user;
    if (!user) throw unauthorized();
    const cid = req.params.cid;
    if (typeof cid !== "string" || !/^[0-9a-f-]{36}$/i.test(cid)) throw notFound("Zbór");
    if (user.role === "SUPERADMIN") {
      const [c] = await db
        .select({ id: congregations.id })
        .from(congregations)
        .where(and(eq(congregations.id, cid), isNull(congregations.archivedAt)));
      if (!c) throw notFound("Zbór");
      const key = `${req.ctx.sessionId}:${cid}`;
      if (!superadminVisits.has(key)) {
        if (superadminVisits.size > 10_000) superadminVisits.clear();
        superadminVisits.add(key);
        await db.transaction((tx) =>
          recordEvent(tx, req.ctx, randomUUID(), {
            type: "CONGREGATION_ACCESSED",
            entityType: "CONGREGATION",
            entityId: cid,
            congregationId: cid,
          }),
        );
      }
    } else if (user.congregationId !== cid) {
      throw forbidden("Brak dostępu do tego zboru");
    }
    (req.ctx as ScopedContext).congregationId = cid;
    next();
  };
}

/**
 * CSRF (S7): cookie SameSite=Lax + wymagany nagłówek X-Requested-With na metodach
 * zmieniających stan. Przeglądarka nie wyśle go z obcej strony bez CORS.
 */
export const csrfGuard: RequestHandler = (req, _res, next) => {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  if (req.get("x-requested-with") !== "fetch") {
    throw new AppError(403, "CSRF", "Brak nagłówka X-Requested-With");
  }
  next();
};
