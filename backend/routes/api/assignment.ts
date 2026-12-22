// Przydział, zwrot i przekazanie terenu (K8) oraz listy operacyjne (K9).
import type { Router } from "express";
import { z } from "zod";
import { assignSchema, correctDatesSchema, TERRITORY_CATEGORIES, transferSchema, uuid } from "../../shared";
import type { Db } from "../../config/db";
import { requirePermission as perm } from "../../middleware/auth";
import { idempotent } from "../../middleware/idempotency";
import type { Services } from "../../services";
import { scoped, validate } from "../../utils/http";
import { bool, id } from "./helpers";

export function assignmentRoutes(c: Router, db: Db, s: Services) {
  // Przydziały (K8) – komendy wymagają Idempotency-Key
  const idem = idempotent(db);
  c.post("/territories/:id/assign", perm("assignment.assign"), idem, async (req, res) => {
    const { userId } = validate(assignSchema, req.body);
    res.status(201).json(await s.assignments.assign(scoped(req), id(req), userId));
  });
  c.post("/territories/:id/return", perm("assignment.return"), idem, async (req, res) => {
    res.json(await s.assignments.returnTerritory(scoped(req), id(req)));
  });
  c.post("/territories/:id/transfer", perm("assignment.transfer"), idem, async (req, res) => {
    const { toUserId } = validate(transferSchema, req.body);
    res.status(201).json(await s.assignments.transfer(scoped(req), id(req), toUserId));
  });
  c.patch("/assignments/:id/dates", perm("assignment.correctDates"), async (req, res) => {
    await s.assignments.correctDates(scoped(req), id(req), validate(correctDatesSchema, req.body));
    res.status(204).end();
  });

  // Listy operacyjne (K9)
  c.get("/lists/available", perm("assignment.assign"), async (req, res) => {
    const q = validate(
      z.object({
        q: z.string().max(100).optional(),
        number: z.string().max(16).optional(),
        categories: z.string().max(100).optional(),
        base: uuid.optional(),
      }),
      req.query,
    );
    const categories = q.categories
      ? q.categories.split(",").filter((x): x is (typeof TERRITORY_CATEGORIES)[number] =>
          (TERRITORY_CATEGORIES as readonly string[]).includes(x),
        )
      : undefined;
    res.json(
      await s.assignments.available(scoped(req), {
        q: q.q || undefined,
        number: q.number || undefined,
        categories,
        baseTerritoryId: q.base,
      }),
    );
  });
  c.get("/lists/borrowed", perm("assignment.return"), async (req, res) => {
    const q = validate(z.object({ q: z.string().max(100).optional(), number: z.string().max(16).optional() }), req.query);
    res.json(await s.assignments.borrowed(scoped(req), { q: q.q || undefined, number: q.number || undefined }));
  });
  c.get("/lists/overdue", perm("assignment.overdueList"), async (req, res) => {
    res.json(await s.assignments.overdueUsers(scoped(req)));
  });
  c.get("/lists/overdue.csv", perm("assignment.overdueList"), async (req, res) => {
    const rows = await s.assignments.overdueUsers(scoped(req));
    const lines = ["lp;nazwisko;telefon;tereny"].concat(
      rows.map((u, i) =>
        [String(i + 1), u.userName, u.phone ?? "", u.territories.map((t) => t.number).join(", ")]
          .map(csvCell)
          .join(";"),
      ),
    );
    res.type("text/csv; charset=utf-8").attachment("zalegle-tereny.csv").send("\uFEFF" + lines.join("\r\n"));
  });
  c.get("/lists/todo", perm("territory.list"), async (req, res) => {
    const includeAssigned = bool(req.query.includeAssigned);
    res.json(
      await s.territories.list(scoped(req), { onlyTodo: true, status: includeAssigned ? undefined : "AVAILABLE" }),
    );
  });
  c.get("/me/territories", perm("myTerritories.read"), async (req, res) => {
    res.json(await s.assignments.myTerritories(scoped(req)));
  });
}

/** Komórka CSV odporna na formuły arkusza (CSV injection). */
function csvCell(v: string): string {
  let out = v.replace(/[\r\n]+/g, " ");
  if (/^[=+\-@\t]/.test(out)) out = "'" + out;
  return /[";]/.test(out) ? `"${out.replace(/"/g, '""')}"` : out;
}
