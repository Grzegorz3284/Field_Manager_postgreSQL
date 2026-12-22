// Logowanie, sesje i własne hasło (K1).
import type { Request, Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { changePasswordSchema, loginSchema, type MeResponse } from "../../shared";
import type { Config } from "../../config/env";
import { requireAuth, sessionCookieName } from "../../middleware/auth";
import type { Services } from "../../services";
import { validate } from "../../utils/http";
import { limiterHandler } from "./helpers";

export function authRoutes(r: Router, s: Services, config: Config) {
  const cookieName = sessionCookieName(config.cookieSecure);
  const cookieOpts = {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: "lax" as const,
    path: "/",
  };

  // ---------------- Auth (K1) ----------------
  const loginLimiter = rateLimit({
    windowMs: 15 * 60_000,
    limit: config.env === "test" ? 10_000 : 20,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: limiterHandler,
  });
  r.post("/auth/login", loginLimiter, async (req, res) => {
    const input = validate(loginSchema, req.body);
    const result = await s.auth.login(req.ctx, input.login, input.password);
    res.cookie(cookieName, result.token, { ...cookieOpts, expires: result.expiresAt });
    res.json(await me(s, result.user));
  });
  r.post("/auth/logout", async (req, res) => {
    await s.auth.logout(req.ctx);
    res.clearCookie(cookieName, cookieOpts);
    res.status(204).end();
  });
  r.get("/auth/me", requireAuth, async (req, res) => {
    res.json(await me(s, req.ctx.user!));
  });
  r.post("/auth/password", requireAuth, async (req, res) => {
    await s.auth.changeOwnPassword(req.ctx, validate(changePasswordSchema, req.body));
    res.status(204).end();
  });
  r.get("/auth/sessions", requireAuth, async (req, res) => {
    res.json(await s.auth.listSessions(req.ctx.user!.id, req.ctx.sessionId));
  });
  r.delete("/auth/sessions/:prefix", requireAuth, async (req, res) => {
    const prefix = validate(z.string().regex(/^[0-9a-f]{16}$/), req.params.prefix);
    await s.auth.revokeSessions(req.ctx, req.ctx.user!.id, prefix, req.ctx.user!.congregationId);
    res.status(204).end();
  });
}

async function me(s: Services, user: NonNullable<Request["ctx"]["user"]>): Promise<MeResponse> {
  const congregation = user.congregationId ? await s.congregations.get(user.congregationId) : null;
  return { user, congregation };
}
