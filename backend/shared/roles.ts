// Role i macierz uprawnień – jedno źródło prawdy dla backendu (egzekwowanie)
// i frontendu (ukrywanie elementów UI). Mapowanie ze starego permLevel:
// 10 → PUBLISHER, 20 → ASSISTANT, 30 → CONGREGATION_ADMIN, 40 → SUPERADMIN, 0 → konto nieaktywne.

export const ROLES = ["PUBLISHER", "ASSISTANT", "CONGREGATION_ADMIN", "SUPERADMIN"] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_RANK: Record<Role, number> = {
  PUBLISHER: 10,
  ASSISTANT: 20,
  CONGREGATION_ADMIN: 30,
  SUPERADMIN: 40,
};

export const ROLE_LABELS: Record<Role, string> = {
  PUBLISHER: "Głosiciel",
  ASSISTANT: "Pomocnik",
  CONGREGATION_ADMIN: "Administrator zboru",
  SUPERADMIN: "Superadministrator",
};

export function roleFromLegacyPermLevel(level: string | number | null | undefined): {
  role: Role;
  isActive: boolean;
} | null {
  switch (String(level ?? "").trim()) {
    case "0":
      return { role: "PUBLISHER", isActive: false };
    case "10":
      return { role: "PUBLISHER", isActive: true };
    case "20":
      return { role: "ASSISTANT", isActive: true };
    case "30":
      return { role: "CONGREGATION_ADMIN", isActive: true };
    case "40":
      return { role: "SUPERADMIN", isActive: true };
    default:
      return null;
  }
}

/**
 * Minimalna rola wymagana do danej czynności. Kontrola przynależności do zboru
 * jest osobna (congregationScope) – uprawnienie dotyczy zawsze bieżącego zboru.
 */
export const PERMISSIONS = {
  "myTerritories.read": "PUBLISHER",
  "account.changePassword": "PUBLISHER",

  "territory.list": "ASSISTANT",
  "territory.read": "ASSISTANT",
  "territory.readHistory": "ASSISTANT",
  "territory.create": "ASSISTANT",
  "territory.update": "CONGREGATION_ADMIN",
  "territory.archive": "CONGREGATION_ADMIN",
  "dnv.read": "ASSISTANT",
  "dnv.write": "CONGREGATION_ADMIN",

  "assignment.assign": "ASSISTANT",
  "assignment.return": "ASSISTANT",
  "assignment.transfer": "ASSISTANT",
  "assignment.correctDates": "CONGREGATION_ADMIN",
  "assignment.overdueList": "ASSISTANT",

  "user.list": "ASSISTANT",
  "user.read": "ASSISTANT",
  "user.readPhone": "ASSISTANT",
  "user.create": "CONGREGATION_ADMIN",
  "user.update": "CONGREGATION_ADMIN",
  "user.archive": "CONGREGATION_ADMIN",
  "user.resetPassword": "CONGREGATION_ADMIN",
  "user.manageSessions": "CONGREGATION_ADMIN",

  "group.read": "ASSISTANT",
  "group.manage": "CONGREGATION_ADMIN",
  "group.import": "CONGREGATION_ADMIN",

  "events.read": "ASSISTANT",
  "events.revertOwn": "ASSISTANT",
  "events.revertAny": "CONGREGATION_ADMIN",
  "events.readSecurity": "CONGREGATION_ADMIN",

  "statistics.read": "CONGREGATION_ADMIN",
  "congregation.read": "PUBLISHER",
  "congregation.settings": "CONGREGATION_ADMIN",
  "congregation.manage": "SUPERADMIN",
} as const satisfies Record<string, Role>;

export type Permission = keyof typeof PERMISSIONS;

export function hasRole(role: Role, minimum: Role): boolean {
  return ROLE_RANK[role] >= ROLE_RANK[minimum];
}

export function can(role: Role | null | undefined, permission: Permission): boolean {
  if (!role) return false;
  return hasRole(role, PERMISSIONS[permission]);
}

/** Nikt nie nadaje roli wyższej niż własna; SUPERADMIN nadaje tylko SUPERADMIN. */
export function canGrantRole(actorRole: Role, targetRole: Role): boolean {
  if (targetRole === "SUPERADMIN") return actorRole === "SUPERADMIN";
  return ROLE_RANK[targetRole] <= ROLE_RANK[actorRole];
}

/** Czy aktor może zarządzać kontem o danej roli (edycja, reset hasła, archiwizacja). */
export function canManageUserWithRole(actorRole: Role, targetRole: Role): boolean {
  if (actorRole === "SUPERADMIN") return true;
  return ROLE_RANK[targetRole] <= ROLE_RANK[actorRole];
}

/** Limity cofania (decyzja 7): pomocnik swoje operacje do 24 h, admin wszystkie do 30 dni. */
export const REVERT_WINDOW_HOURS = {
  own: 24,
  any: 24 * 30,
} as const;
