import type { Role } from "../shared";

export interface AuthUser {
  id: string;
  displayName: string;
  login: string;
  role: Role;
  congregationId: string | null;
  mustChangePassword: boolean;
}

/** Kontekst żądania przekazywany do serwisów – aktor zawsze z sesji, nigdy z body (S08). */
export interface RequestContext {
  requestId: string;
  ip: string | null;
  userAgent: string | null;
  user: AuthUser | null;
  sessionId: string | null;
  source: "api" | "cli" | "migration";
}

/** Kontekst z gwarantowanym użytkownikiem i zborem roboczym (po congregationScope). */
export interface ScopedContext extends RequestContext {
  user: AuthUser;
  congregationId: string;
}

export function systemContext(source: "cli" | "migration" = "cli"): RequestContext {
  return {
    requestId: `${source}-${Date.now()}`,
    ip: null,
    userAgent: null,
    user: null,
    sessionId: null,
    source,
  };
}
