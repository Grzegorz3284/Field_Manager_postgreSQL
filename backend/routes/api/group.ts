// Grupy służby i ich import (K3, K5).
import type { Router } from "express";
import { groupSchema, groupsImportSchema } from "../../shared";
import type { Db } from "../../config/db";
import { requirePermission as perm } from "../../middleware/auth";
import { idempotent } from "../../middleware/idempotency";
import type { Services } from "../../services";
import { scoped, validate } from "../../utils/http";
import { id } from "./helpers";

export function groupRoutes(c: Router, db: Db, s: Services) {
  const idem = idempotent(db);
  // Grupy (K3, K5)
  c.get("/groups", perm("group.read"), async (req, res) => {
    res.json(await s.groups.list(scoped(req)));
  });
  c.post("/groups", perm("group.manage"), async (req, res) => {
    res.status(201).json(await s.groups.create(scoped(req), validate(groupSchema, req.body)));
  });
  c.patch("/groups/:id", perm("group.manage"), async (req, res) => {
    await s.groups.update(scoped(req), id(req), validate(groupSchema, req.body));
    res.status(204).end();
  });
  c.post("/groups/:id/archive", perm("group.manage"), async (req, res) => {
    await s.groups.archive(scoped(req), id(req));
    res.status(204).end();
  });
  c.post("/groups/import/preview", perm("group.import"), async (req, res) => {
    const input = validate(groupsImportSchema, req.body);
    res.json(await s.groups.import(scoped(req), input.rawText, true));
  });
  c.post("/groups/import", perm("group.import"), idem, async (req, res) => {
    const input = validate(groupsImportSchema, req.body);
    res.json(await s.groups.import(scoped(req), input.rawText, false));
  });
}
