// Użytkownicy (K4).
import type { Router } from "express";
import { z } from "zod";
import { userCreateSchema, userUpdateSchema, uuid } from "../../shared";
import { requirePermission as perm } from "../../middleware/auth";
import type { Services } from "../../services";
import { scoped, validate } from "../../utils/http";
import { bool, id } from "./helpers";

export function userRoutes(c: Router, s: Services) {
  // Użytkownicy (K4)
  c.get("/users", perm("user.list"), async (req, res) => {
    const q = validate(
      z.object({ q: z.string().max(100).optional(), groupId: uuid.optional(), archived: z.string().optional() }),
      req.query,
    );
    res.json(await s.users.list(scoped(req), { q: q.q || undefined, groupId: q.groupId, includeArchived: bool(q.archived) }));
  });
  c.post("/users", perm("user.create"), async (req, res) => {
    res.status(201).json(await s.users.create(scoped(req), validate(userCreateSchema, req.body)));
  });
  c.get("/users/:id", perm("user.read"), async (req, res) => {
    res.json(await s.users.get(scoped(req), id(req)));
  });
  c.patch("/users/:id", perm("user.update"), async (req, res) => {
    res.json(await s.users.update(scoped(req), id(req), validate(userUpdateSchema, req.body)));
  });
  c.post("/users/:id/archive", perm("user.archive"), async (req, res) => {
    await s.users.archive(scoped(req), id(req));
    res.status(204).end();
  });
  c.post("/users/:id/restore", perm("user.archive"), async (req, res) => {
    await s.users.restore(scoped(req), id(req));
    res.status(204).end();
  });
  c.post("/users/:id/reset-password", perm("user.resetPassword"), async (req, res) => {
    res.json(await s.auth.resetPassword(scoped(req), id(req)));
  });
  c.post("/users/:id/unlock", perm("user.update"), async (req, res) => {
    await s.auth.unlockUser(scoped(req), id(req));
    res.status(204).end();
  });
  c.get("/users/:id/sessions", perm("user.manageSessions"), async (req, res) => {
    const ctx = scoped(req);
    const user = await s.users.get(ctx, id(req));
    res.json(await s.auth.listSessions(user.id, null));
  });
  c.post("/users/:id/sessions/revoke", perm("user.manageSessions"), async (req, res) => {
    const ctx = scoped(req);
    const user = await s.users.get(ctx, id(req));
    await s.auth.revokeSessions(ctx, user.id, null, ctx.congregationId);
    res.status(204).end();
  });
}
