// Publiczny podgląd terenu, bez logowania (K11).
import type { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import type { Config } from "../../config/env";
import type { Services } from "../../services";
import { validate } from "../../utils/http";
import { limiterHandler } from "./helpers";

export function publicRoutes(r: Router, s: Services, config: Config) {
  // ---------------- Publiczny podgląd (K11) ----------------
  const publicLimiter = rateLimit({
    windowMs: 60_000,
    limit: config.env === "test" ? 10_000 : 60,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: limiterHandler,
  });
  r.get("/public/territories/:token", publicLimiter, async (req, res) => {
    res.json(await s.reports.publicByToken(String(req.params.token)));
  });
  r.get("/public/legacy/:congregationName/:number", publicLimiter, async (req, res) => {
    const name = validate(z.string().min(1).max(120), req.params.congregationName);
    const number = validate(z.string().min(1).max(16), req.params.number);
    res.json(await s.reports.publicLegacy(name, number));
  });
}
