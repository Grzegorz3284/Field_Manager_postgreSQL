// Kształty odpowiedzi API (DTO) używane przez frontend.
import type { Role } from "./roles";
import type { AssignmentStatus, TerritoryCategory, TerritoryStatus } from "./domain";

export interface CongregationDto {
  id: string;
  name: string;
  slug: string;
  overdueAfterDays: number;
  maxReadyPreview: number | null;
  nearbyRadiusKm: number;
  version: number;
  archivedAt: string | null;
}

export interface SessionUser {
  id: string;
  displayName: string;
  login: string;
  role: Role;
  congregationId: string | null;
  mustChangePassword: boolean;
}

export interface MeResponse {
  user: SessionUser;
  congregation: CongregationDto | null;
}

export interface AssignmentDto {
  id: string;
  territoryId: string;
  territoryNumber: string;
  category: TerritoryCategory;
  localities: string[];
  userId: string;
  userName: string;
  status: AssignmentStatus;
  assignedAt: string;
  returnedAt: string | null;
  assignedByName: string | null;
  returnedByName: string | null;
  source: "app" | "legacy";
}

export interface UserListItem {
  id: string;
  displayName: string;
  login: string;
  role: Role;
  isActive: boolean;
  phone: string | null;
  groupId: string | null;
  groupNumber: number | null;
  notes: string | null;
  openAssignments: number;
  totalAssignments: number;
  lockedUntil: string | null;
  archivedAt: string | null;
  version: number;
}

export interface UserDetail extends UserListItem {
  lastLoginAt: string | null;
  mustChangePassword: boolean;
  current: AssignmentDto[];
  history: AssignmentDto[];
}

export interface TerritoryListItem {
  id: string;
  number: string;
  category: TerritoryCategory;
  localities: string[];
  description: string | null;
  todoNote: string | null;
  mapUrl: string | null;
  latitude: number | null;
  longitude: number | null;
  status: TerritoryStatus;
  version: number;
  archivedAt: string | null;
  current: { assignmentId: string; userId: string; userName: string; assignedAt: string } | null;
  lastReturn: { returnedAt: string; userId: string; userName: string } | null;
}

export interface DnvEntryDto {
  id: string;
  address: string;
  note: string | null;
  position: number;
  createdAt: string;
}

export interface TerritoryDetail extends TerritoryListItem {
  publicToken: string | null;
  dnv: DnvEntryDto[] | null;
  history: AssignmentDto[] | null;
}

export interface AvailableTerritory extends TerritoryListItem {
  distanceKm: number | null;
  /** „Kolejność” – pozycja wśród terenów bez opisu (jak BorrowTerrain.js). */
  order: number | null;
  orderTotal: number;
}

export interface BorrowedTerritory extends TerritoryListItem {
  overdue: boolean;
  daysOut: number;
}

export interface OverdueUser {
  userId: string;
  userName: string;
  phone: string | null;
  territories: { territoryId: string; number: string; assignedAt: string; daysOut: number }[];
}

export interface EventDto {
  id: number;
  occurredAt: string;
  type: string;
  label: string;
  entityType: string;
  entityId: string | null;
  territoryId: string | null;
  subjectUserId: string | null;
  actor: { id: string | null; name: string | null; role: Role | null } | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  reason: string | null;
  source: string | null;
  correlationId: string;
  revertsEventId: number | null;
  revertedByEventId: number | null;
  reversible: boolean;
  security: boolean;
}

export interface GroupDto {
  id: string;
  number: number;
  name: string | null;
  memberCount: number;
  version: number;
}

export interface GroupsImportResult {
  applied: boolean;
  changes: { userId: string; userName: string; fromGroup: number | null; toGroup: number | null }[];
  warnings: string[];
  correlationId: string | null;
}

export interface StatisticsDto {
  withoutTerritoryNow: { userId: string; userName: string; lastReturnedAt: string | null }[];
  neverHadTerritory: { userId: string; userName: string }[];
  withoutTerritoryLong: { userId: string; userName: string; lastReturnedAt: string }[];
  longThresholdMonths: number;
}

export interface PublicTerritoryDto {
  number: string;
  localities: string[];
  mapUrl: string | null;
}

export interface SessionDto {
  id: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  ip: string | null;
  userAgent: string | null;
  current: boolean;
}

export interface Page<T> {
  items: T[];
  total: number;
}

export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  detail?: string;
  code: string;
  requestId?: string;
  errors?: { path: string; message: string }[];
  blockingEvents?: { id: number; type: string; occurredAt: string }[];
  current?: unknown;
}
