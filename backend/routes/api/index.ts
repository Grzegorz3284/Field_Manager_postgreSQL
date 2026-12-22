// Routing /api/v1. Trasy tylko parsują, walidują i sprawdzają uprawnienia –
// logika biznesowa jest w serwisach (B.4).
import { Router } from "express";
import type { Config } from "../../config/env";
import type { Db } from "../../config/db";
import { congregationScope, requireAuth } from "../../middleware/auth";
import type { Services } from "../../services";
import { notFound } from "../../utils/errors";
import { assignmentRoutes } from "./assignment";
import { authRoutes } from "./auth";
import { congregationAdminRoutes, congregationRoutes } from "./congregation";
import { eventRoutes } from "./event";
import { groupRoutes } from "./group";
import { healthRoutes } from "./health";
import { publicRoutes } from "./public";
import { reportRoutes } from "./report";
import { territoryRoutes } from "./territory";
import { userRoutes } from "./user";

export function apiRouter(db: Db, s: Services, config: Config): Router {
  const r = Router();
  healthRoutes(r, db);
  authRoutes(r, s, config);
  publicRoutes(r, s, config);
  congregationAdminRoutes(r, s);

  // Zakres zboru: wszystko pod /congregations/:cid wymaga logowania i dostępu do zboru.
  const c = Router({ mergeParams: true });
  r.use("/congregations/:cid", requireAuth, congregationScope(db), c);
  congregationRoutes(c, s);
  territoryRoutes(c, s);
  assignmentRoutes(c, db, s);
  userRoutes(c, s);
  groupRoutes(c, db, s);
  eventRoutes(c, db, s);
  reportRoutes(c, db, s);

  r.use(() => {
    throw notFound("Endpoint");
  });
  return r;
}
