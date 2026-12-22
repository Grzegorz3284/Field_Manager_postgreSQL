import type { Config } from "../config/env";
import type { Db } from "../config/db";
import { AuthService } from "./auth";
import { AssignmentService } from "./assignment";
import { CongregationService } from "./congregation";
import { EventService } from "./event";
import { GroupService } from "./group";
import { ReportService } from "./report";
import { TerritoryService } from "./territory";
import { UserService } from "./user";

export function createServices(db: Db, config: Config) {
  return {
    auth: new AuthService(db, config),
    assignments: new AssignmentService(db),
    congregations: new CongregationService(db),
    events: new EventService(db),
    groups: new GroupService(db),
    reports: new ReportService(db, config.statsLongMonths),
    territories: new TerritoryService(db, config.mapHosts),
    users: new UserService(db),
  };
}

export type Services = ReturnType<typeof createServices>;
