// Zbory: zarządzanie przez superadmina (K2) i ustawienia własnego zboru.
import type { Router } from "express";
import { can, congregationCreateSchema, congregationUpdateSchema } from "../../shared";
import { requireAuth, requirePermission as perm } from "../../middleware/auth";
import type { Services } from "../../services";
import { forbidden } from "../../utils/errors";
import { scoped, validate } from "../../utils/http";
import { bool, id } from "./helpers";

export function congregationAdminRoutes(r: Router, s: Services) {
  // ---------------- Zbory – superadmin (K2) ----------------
  r.get("/congregations", requireAuth, perm("congregation.manage"), async (req, res) => {
    res.json(await s.congregations.list(bool(req.query.archived)));
  });
  r.post("/congregations", requireAuth, perm("congregation.manage"), async (req, res) => {
    res.status(201).json(await s.congregations.create(req.ctx, validate(congregationCreateSchema, req.body)));
  });
  r.post("/congregations/:id/restore", requireAuth, perm("congregation.manage"), async (req, res) => {
    await s.congregations.restore(req.ctx, id(req));
    res.status(204).end();
  });
}

/** Trasy w zakresie jednego zboru: /congregations/:cid */
export function congregationRoutes(c: Router, s: Services) {
  c.get("/", perm("congregation.read"), async (req, res) => {
    res.json(await s.congregations.get(scoped(req).congregationId));
  });
  c.patch("/", perm("congregation.settings"), async (req, res) => {
    const ctx = scoped(req);
    const input = validate(congregationUpdateSchema, req.body);
    if (input.name !== undefined && !can(ctx.user.role, "congregation.manage")) {
      throw forbidden("Nazwę zboru zmienia superadministrator");
    }
    res.json(await s.congregations.update(ctx, ctx.congregationId, input));
  });
  c.post("/archive", perm("congregation.manage"), async (req, res) => {
    await s.congregations.archive(req.ctx, scoped(req).congregationId);
    res.status(204).end();
  });
}
