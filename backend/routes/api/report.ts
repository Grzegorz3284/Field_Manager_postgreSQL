// Statystyki (K10) i weryfikacja spójności (Z7).
import type { Router } from "express";
import type { Db } from "../../config/db";
import { requirePermission as perm } from "../../middleware/auth";
import type { Services } from "../../services";
import { verifyAssignments } from "../../services/report";
import { scoped } from "../../utils/http";

export function reportRoutes(c: Router, db: Db, s: Services) {
  // Statystyki (K10) i weryfikacja spójności (Z7)
  c.get("/statistics", perm("statistics.read"), async (req, res) => {
    res.json(await s.reports.statistics(scoped(req)));
  });
  c.get("/verify", perm("events.revertAny"), async (req, res) => {
    const issues = await verifyAssignments(db, scoped(req).congregationId);
    res.json({ ok: issues.length === 0, issues: issues.slice(0, 200) });
  });
}
