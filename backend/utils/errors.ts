// Błędy aplikacji → application/problem+json (RFC 9457).
import type { ProblemDetails } from "../shared";

export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly extra: Partial<ProblemDetails> = {},
  ) {
    super(message);
  }
}

export const badRequest = (code: string, msg: string, extra?: Partial<ProblemDetails>) =>
  new AppError(400, code, msg, extra);
export const unauthorized = (msg = "Wymagane zalogowanie") => new AppError(401, "UNAUTHENTICATED", msg);
export const forbidden = (msg = "Brak uprawnień do tej operacji") => new AppError(403, "FORBIDDEN", msg);
export const notFound = (what = "Zasób") => new AppError(404, "NOT_FOUND", `${what}: nie znaleziono`);
export const conflict = (code: string, msg: string, extra?: Partial<ProblemDetails>) =>
  new AppError(409, code, msg, extra);
export const unprocessable = (code: string, msg: string) => new AppError(422, code, msg);
export const tooMany = (msg: string) => new AppError(429, "TOO_MANY_REQUESTS", msg);

/** Komunikaty dla naruszeń ograniczeń bazy – ostatnia linia obrony (D.4). */
const CONSTRAINT_MESSAGES: Record<string, [string, string]> = {
  assignments_one_open_per_territory: ["TERRITORY_ALREADY_ASSIGNED", "Teren jest już przydzielony"],
  territories_number_active_uq: ["TERRITORY_NUMBER_TAKEN", "Teren o tym numerze już istnieje w zborze"],
  users_login_key: ["LOGIN_TAKEN", "Ten login jest już zajęty"],
  congregations_name_active_uq: ["CONGREGATION_NAME_TAKEN", "Zbór o tej nazwie już istnieje"],
  congregations_slug_key: ["CONGREGATION_NAME_TAKEN", "Zbór o tej nazwie już istnieje"],
  service_groups_number_active_uq: ["GROUP_NUMBER_TAKEN", "Grupa o tym numerze już istnieje"],
  activity_events_reverts_event_id_key: ["ALREADY_REVERTED", "To zdarzenie zostało już cofnięte"],
};

interface PgLikeError {
  code?: string;
  constraint?: string;
  cause?: unknown;
}

function findPgError(err: unknown): PgLikeError | null {
  let cur: unknown = err;
  for (let i = 0; i < 5 && cur; i++) {
    const e = cur as PgLikeError;
    if (typeof e.code === "string" && /^[0-9A-Z]{5}$/.test(e.code)) return e;
    cur = e.cause;
  }
  return null;
}

export function mapDbError(err: unknown): AppError | null {
  const pgErr = findPgError(err);
  if (!pgErr) return null;
  const known = pgErr.constraint ? CONSTRAINT_MESSAGES[pgErr.constraint] : undefined;
  switch (pgErr.code) {
    case "23505":
      return conflict(known?.[0] ?? "UNIQUE_VIOLATION", known?.[1] ?? "Taki rekord już istnieje");
    case "23503":
      return conflict("REFERENCE_VIOLATION", "Operacja narusza powiązania danych");
    case "23514":
    case "23P01":
      return conflict(known?.[0] ?? "CONSTRAINT_VIOLATION", known?.[1] ?? "Dane naruszają reguły spójności");
    case "40P01":
    case "40001":
      return new AppError(503, "RETRY", "Równoczesna operacja – spróbuj ponownie");
    default:
      return null;
  }
}

export function isPgCode(err: unknown, code: string): boolean {
  return findPgError(err)?.code === code;
}
