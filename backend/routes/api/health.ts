// Stan aplikacji: /health (proces żyje), /ready (baza odpowiada).
import type { Router } from "express";
import { sql } from "drizzle-orm";
import type { Db } from "../../config/db";

export function healthRoutes(r: Router, db: Db) {
  r.get("/health", (_req, res) => {
    res.json({ status: "ok" });
  });
  r.get("/ready", async (_req, res) => {
    await db.execute(sql`SELECT 1`);
    res.json({ status: "ready" });
  });
}
