import type { Logger } from "pino";
import type { Config } from "../config/env";
import type { Db } from "../config/db";
import { AuthService } from "./auth";
import { AssignmentService } from "./assignment";
import { CongregationService } from "./congregation";
import { EventService } from "./event";
import { GroupService } from "./group";
import { MapImageStore } from "./mapImages";
import { ReportService } from "./report";
import { TerritoryService } from "./territory";
import { UserService } from "./user";

export function createServices(db: Db, config: Config, logger?: Logger) {
  const mapImages = new MapImageStore(config.mapsDir, logger);
  return {
    auth: new AuthService(db, config),
    assignments: new AssignmentService(db),
    congregations: new CongregationService(db, mapImages),
    events: new EventService(db, mapImages),
    groups: new GroupService(db),
    reports: new ReportService(db, config.statsLongMonths, mapImages),
    territories: new TerritoryService(db, config.mapHosts, mapImages),
    users: new UserService(db),
  };
}

export type Services = ReturnType<typeof createServices>;
