// Tereny i adresy „nie odwiedzać” (K6, K7).
import express, { type Router } from "express";
import { z } from "zod";
import { MAP_IMAGE_MAX_MB, dnvEntrySchema, territoryCreateSchema, territoryUpdateSchema } from "../../shared";
import { requirePermission as perm } from "../../middleware/auth";
import type { Services } from "../../services";
import { badRequest } from "../../utils/errors";
import { scoped, validate } from "../../utils/http";
import { bool, id, sendMapImage } from "./helpers";

export function territoryRoutes(c: Router, s: Services) {
  // Tereny (K6, K7)
  c.get("/territories", perm("territory.list"), async (req, res) => {
    const q = validate(
      z.object({
        q: z.string().max(100).optional(),
        number: z.string().max(16).optional(),
        status: z.enum(["AVAILABLE", "ASSIGNED", "ARCHIVED", "ACTIVE"]).optional(),
        todo: z.string().optional(),
      }),
      req.query,
    );
    res.json(
      await s.territories.list(scoped(req), {
        q: q.q || undefined,
        number: q.number || undefined,
        status: q.status,
        onlyTodo: bool(q.todo),
      }),
    );
  });
  c.post("/territories", perm("territory.create"), async (req, res) => {
    res.status(201).json(await s.territories.create(scoped(req), validate(territoryCreateSchema, req.body)));
  });
  c.get("/territories/:id", async (req, res) => {
    res.json(await s.territories.get(scoped(req), id(req)));
  });
  c.get("/territories/:id/map", async (req, res) => {
    sendMapImage(res, await s.territories.mapImage(scoped(req), id(req)));
  });
  // Treść żądania = sam plik; uprawnienia sprawdzane przed jego odebraniem.
  c.post(
    "/territories/:id/map",
    perm("territory.update"),
    express.raw({ type: "image/*", limit: `${MAP_IMAGE_MAX_MB}mb` }),
    async (req, res) => {
      if (!Buffer.isBuffer(req.body)) throw badRequest("INVALID_MAP_IMAGE", "To nie jest plik graficzny");
      await s.territories.saveMapImage(scoped(req), id(req), req.body);
      res.status(204).end();
    },
  );
  c.delete("/territories/:id/map", perm("territory.update"), async (req, res) => {
    await s.territories.removeMapImage(scoped(req), id(req));
    res.status(204).end();
  });
  c.patch("/territories/:id", perm("territory.update"), async (req, res) => {
    res.json(await s.territories.update(scoped(req), id(req), validate(territoryUpdateSchema, req.body)));
  });
  c.post("/territories/:id/archive", perm("territory.archive"), async (req, res) => {
    await s.territories.archive(scoped(req), id(req));
    res.status(204).end();
  });
  c.post("/territories/:id/restore", perm("territory.archive"), async (req, res) => {
    await s.territories.restore(scoped(req), id(req));
    res.status(204).end();
  });
  c.post("/territories/:id/public-token", perm("territory.update"), async (req, res) => {
    res.json(await s.territories.rotatePublicToken(scoped(req), id(req)));
  });
  c.post("/territories/:id/dnv", perm("dnv.write"), async (req, res) => {
    res.status(201).json(await s.territories.addDnv(scoped(req), id(req), validate(dnvEntrySchema, req.body)));
  });
  c.patch("/territories/:id/dnv/:dnvId", perm("dnv.write"), async (req, res) => {
    await s.territories.updateDnv(scoped(req), id(req), id(req, "dnvId"), validate(dnvEntrySchema, req.body));
    res.status(204).end();
  });
  c.delete("/territories/:id/dnv/:dnvId", perm("dnv.write"), async (req, res) => {
    await s.territories.removeDnv(scoped(req), id(req), id(req, "dnvId"));
    res.status(204).end();
  });
}
