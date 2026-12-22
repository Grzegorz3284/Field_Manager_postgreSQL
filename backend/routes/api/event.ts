// Dziennik zdarzeń i cofanie operacji (Z4, Z6).
import type { Router } from "express";
import { z } from "zod";
import { eventsQuerySchema, revertSchema } from "../../shared";
import type { Db } from "../../config/db";
import { requirePermission as perm } from "../../middleware/auth";
import { idempotent } from "../../middleware/idempotency";
import type { Services } from "../../services";
import { scoped, validate } from "../../utils/http";

export function eventRoutes(c: Router, db: Db, s: Services) {
  const idem = idempotent(db);
  // Dziennik i cofanie (Z4, Z6)
  c.get("/events", perm("events.read"), async (req, res) => {
    const q = validate(eventsQuerySchema, req.query);
    res.json(await s.events.list(scoped(req), { ...q, security: q.security === undefined ? undefined : q.security === "true" }));
  });
  c.post("/events/:eventId/revert", perm("events.revertOwn"), idem, async (req, res) => {
    const eventId = validate(z.coerce.number().int().positive(), req.params.eventId);
    const { reason } = validate(revertSchema, req.body);
    res.json(await s.events.revert(scoped(req), eventId, reason));
  });
}
