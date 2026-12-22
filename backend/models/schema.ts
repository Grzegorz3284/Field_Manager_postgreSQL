// Typowany opis tabel dla Drizzle. Źródłem prawdy dla DDL są migracje SQL
// w ./migrations (ograniczenia, indeksy częściowe, wyzwalacze, widok).
import {
  bigint,
  boolean,
  customType,
  inet,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  smallint,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

const citext = customType<{ data: string }>({ dataType: () => "citext" });
const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

export const userRole = pgEnum("user_role", [
  "PUBLISHER",
  "ASSISTANT",
  "CONGREGATION_ADMIN",
  "SUPERADMIN",
]);
export const territoryCategory = pgEnum("territory_category", ["CITY", "VILLAGE", "COMMERCIAL"]);
export const assignmentStatus = pgEnum("assignment_status", ["OPEN", "RETURNED", "VOIDED"]);

export const congregations = pgTable("congregations", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: citext("name").notNull(),
  slug: text("slug").notNull(),
  overdueAfterDays: integer("overdue_after_days").notNull(),
  maxReadyPreview: integer("max_ready_preview"),
  nearbyRadiusKm: numeric("nearby_radius_km", { mode: "number" }).notNull(),
  version: integer("version").notNull().default(1),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
  archivedAt: ts("archived_at"),
  legacyMongoId: text("legacy_mongo_id"),
});

export const serviceGroups = pgTable("service_groups", {
  id: uuid("id").primaryKey().defaultRandom(),
  congregationId: uuid("congregation_id").notNull(),
  number: integer("number").notNull(),
  name: text("name"),
  version: integer("version").notNull().default(1),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
  archivedAt: ts("archived_at"),
});

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  congregationId: uuid("congregation_id"),
  displayName: text("display_name").notNull(),
  login: citext("login").notNull(),
  passwordHash: text("password_hash").notNull(),
  role: userRole("role").notNull(),
  isActive: boolean("is_active").notNull().default(true),
  phone: text("phone"),
  groupId: uuid("group_id"),
  notes: text("notes"),
  mustChangePassword: boolean("must_change_password").notNull().default(false),
  failedLoginCount: integer("failed_login_count").notNull().default(0),
  lockedUntil: ts("locked_until"),
  lastLoginAt: ts("last_login_at"),
  passwordChangedAt: ts("password_changed_at"),
  version: integer("version").notNull().default(1),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
  archivedAt: ts("archived_at"),
  legacyMongoId: text("legacy_mongo_id"),
});

export const territories = pgTable("territories", {
  id: uuid("id").primaryKey().defaultRandom(),
  congregationId: uuid("congregation_id").notNull(),
  number: text("number").notNull(),
  numberSort: integer("number_sort").generatedAlwaysAs(
    () => sql.raw("NULLIF(substring(number FROM '^[0-9]{1,9}'), '')::integer"),
  ),
  category: territoryCategory("category").notNull(),
  localities: text("localities").array().notNull(),
  description: text("description"),
  todoNote: text("todo_note"),
  mapUrl: text("map_url"),
  latitude: numeric("latitude", { mode: "number" }),
  longitude: numeric("longitude", { mode: "number" }),
  publicToken: text("public_token"),
  version: integer("version").notNull().default(1),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
  archivedAt: ts("archived_at"),
  legacyMongoId: text("legacy_mongo_id"),
});

export const territoryDoNotVisit = pgTable("territory_do_not_visit", {
  id: uuid("id").primaryKey().defaultRandom(),
  territoryId: uuid("territory_id").notNull(),
  congregationId: uuid("congregation_id").notNull(),
  address: text("address").notNull(),
  note: text("note"),
  position: integer("position").notNull(),
  createdBy: uuid("created_by"),
  version: integer("version").notNull().default(1),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
  archivedAt: ts("archived_at"),
});

export const assignments = pgTable("assignments", {
  id: uuid("id").primaryKey().defaultRandom(),
  congregationId: uuid("congregation_id").notNull(),
  territoryId: uuid("territory_id").notNull(),
  userId: uuid("user_id").notNull(),
  status: assignmentStatus("status").notNull().default("OPEN"),
  assignedAt: ts("assigned_at").notNull(),
  returnedAt: ts("returned_at"),
  voidedAt: ts("voided_at"),
  assignedBy: uuid("assigned_by"),
  returnedBy: uuid("returned_by"),
  voidedBy: uuid("voided_by"),
  source: text("source").notNull().default("app"),
  version: integer("version").notNull().default(1),
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
  legacyRef: jsonb("legacy_ref"),
});

export const eventTypes = pgTable("event_types", {
  code: text("code").primaryKey(),
  category: text("category").notNull(),
  reversible: boolean("reversible").notNull(),
  security: boolean("security").notNull(),
  description: text("description").notNull(),
});

export const activityEvents = pgTable("activity_events", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  occurredAt: ts("occurred_at").notNull().defaultNow(),
  congregationId: uuid("congregation_id"),
  actorUserId: uuid("actor_user_id"),
  actorDisplayName: text("actor_display_name"),
  actorRole: userRole("actor_role"),
  eventType: text("event_type").notNull(),
  entityType: text("entity_type").notNull(),
  entityId: uuid("entity_id"),
  territoryId: uuid("territory_id"),
  subjectUserId: uuid("subject_user_id"),
  entityVersion: integer("entity_version"),
  before: jsonb("before").$type<Record<string, unknown> | null>(),
  after: jsonb("after").$type<Record<string, unknown> | null>(),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull(),
  correlationId: uuid("correlation_id").notNull(),
  revertsEventId: bigint("reverts_event_id", { mode: "number" }),
  schemaVersion: smallint("schema_version").notNull().default(1),
});

export const sessions = pgTable("sessions", {
  id: text("id").primaryKey(),
  userId: uuid("user_id").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
  lastSeenAt: ts("last_seen_at").notNull().defaultNow(),
  expiresAt: ts("expires_at").notNull(),
  ip: inet("ip"),
  userAgent: text("user_agent"),
  revokedAt: ts("revoked_at"),
  revokedReason: text("revoked_reason"),
});

export const idempotencyKeys = pgTable("idempotency_keys", {
  userId: uuid("user_id").notNull(),
  key: text("key").notNull(),
  requestHash: text("request_hash").notNull(),
  responseStatus: integer("response_status"),
  responseBody: jsonb("response_body"),
  createdAt: ts("created_at").notNull().defaultNow(),
});
