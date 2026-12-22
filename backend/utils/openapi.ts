// K12: opis API w OpenAPI 3.1 generowany ze schematów Zod (jedno źródło prawdy).
import { z, type ZodType } from "zod";
import {
  assignSchema,
  changePasswordSchema,
  congregationCreateSchema,
  congregationUpdateSchema,
  correctDatesSchema,
  dnvEntrySchema,
  groupSchema,
  groupsImportSchema,
  loginSchema,
  PERMISSIONS,
  revertSchema,
  territoryCreateSchema,
  territoryUpdateSchema,
  transferSchema,
  userCreateSchema,
  userUpdateSchema,
  type Permission,
} from "../shared";

interface Op {
  method: "get" | "post" | "patch" | "delete";
  path: string;
  summary: string;
  perm?: Permission | "public" | "session";
  body?: ZodType;
  idempotent?: boolean;
}

const C = "/congregations/{cid}";
const OPS: Op[] = [
  { method: "post", path: "/auth/login", summary: "Logowanie (ustawia cookie sesji)", perm: "public", body: loginSchema },
  { method: "post", path: "/auth/logout", summary: "Wylogowanie (unieważnia sesję)", perm: "session" },
  { method: "get", path: "/auth/me", summary: "Zalogowany użytkownik i jego zbór", perm: "session" },
  { method: "post", path: "/auth/password", summary: "Zmiana własnego hasła", perm: "session", body: changePasswordSchema },
  { method: "get", path: "/auth/sessions", summary: "Aktywne sesje", perm: "session" },
  { method: "delete", path: "/auth/sessions/{prefix}", summary: "Zakończenie własnej sesji", perm: "session" },
  { method: "get", path: "/public/territories/{token}", summary: "Publiczny podgląd terenu", perm: "public" },
  { method: "get", path: "/public/territories/{token}/map", summary: "Mapa terenu – plik graficzny", perm: "public" },
  { method: "get", path: "/public/legacy/{congregationName}/{number}", summary: "Publiczny podgląd – stary adres", perm: "public" },
  { method: "get", path: "/congregations", summary: "Lista zborów", perm: "congregation.manage" },
  { method: "post", path: "/congregations", summary: "Nowy zbór", perm: "congregation.manage", body: congregationCreateSchema },
  { method: "post", path: "/congregations/{id}/restore", summary: "Przywrócenie zboru", perm: "congregation.manage" },
  { method: "get", path: C, summary: "Dane zboru", perm: "congregation.read" },
  { method: "patch", path: C, summary: "Ustawienia zboru", perm: "congregation.settings", body: congregationUpdateSchema },
  { method: "post", path: `${C}/archive`, summary: "Archiwizacja zboru", perm: "congregation.manage" },
  { method: "get", path: `${C}/territories`, summary: "Lista terenów (q, number, status, todo)", perm: "territory.list" },
  { method: "post", path: `${C}/territories`, summary: "Nowy teren", perm: "territory.create", body: territoryCreateSchema },
  { method: "get", path: `${C}/territories/{id}`, summary: "Szczegóły terenu", perm: "session" },
  { method: "get", path: `${C}/territories/{id}/map`, summary: "Mapa terenu – plik graficzny", perm: "session" },
  { method: "post", path: `${C}/territories/{id}/map`, summary: "Wgranie pliku mapy (treść = obraz JPG, PNG, WEBP lub GIF)", perm: "territory.update" },
  { method: "delete", path: `${C}/territories/{id}/map`, summary: "Usunięcie pliku mapy", perm: "territory.update" },
  { method: "patch", path: `${C}/territories/{id}`, summary: "Edycja terenu (version)", perm: "territory.update", body: territoryUpdateSchema },
  { method: "post", path: `${C}/territories/{id}/archive`, summary: "Archiwizacja terenu", perm: "territory.archive" },
  { method: "post", path: `${C}/territories/{id}/restore`, summary: "Przywrócenie terenu", perm: "territory.archive" },
  { method: "post", path: `${C}/territories/{id}/public-token`, summary: "Nowy token linku publicznego", perm: "territory.update" },
  { method: "post", path: `${C}/territories/{id}/dnv`, summary: "Dodanie adresu „nie zachodzić”", perm: "dnv.write", body: dnvEntrySchema },
  { method: "patch", path: `${C}/territories/{id}/dnv/{dnvId}`, summary: "Zmiana adresu", perm: "dnv.write", body: dnvEntrySchema },
  { method: "delete", path: `${C}/territories/{id}/dnv/{dnvId}`, summary: "Usunięcie adresu", perm: "dnv.write" },
  { method: "post", path: `${C}/territories/{id}/assign`, summary: "Przydział (BORROW)", perm: "assignment.assign", body: assignSchema, idempotent: true },
  { method: "post", path: `${C}/territories/{id}/return`, summary: "Zwrot (RETURN)", perm: "assignment.return", idempotent: true },
  { method: "post", path: `${C}/territories/{id}/transfer`, summary: "Przekazanie (MOVE)", perm: "assignment.transfer", body: transferSchema, idempotent: true },
  { method: "patch", path: `${C}/assignments/{id}/dates`, summary: "Korekta dat przydziału", perm: "assignment.correctDates", body: correctDatesSchema },
  { method: "get", path: `${C}/lists/available`, summary: "Dostępne do przydziału (q, number, categories, base)", perm: "assignment.assign" },
  { method: "get", path: `${C}/lists/borrowed`, summary: "Przydzielone do zwrotu", perm: "assignment.return" },
  { method: "get", path: `${C}/lists/overdue`, summary: "Osoby z zaległymi terenami", perm: "assignment.overdueList" },
  { method: "get", path: `${C}/lists/overdue.csv`, summary: "Zaległe – CSV", perm: "assignment.overdueList" },
  { method: "get", path: `${C}/lists/todo`, summary: "Tereny do modyfikacji", perm: "territory.list" },
  { method: "get", path: `${C}/me/territories`, summary: "Moje tereny", perm: "myTerritories.read" },
  { method: "get", path: `${C}/users`, summary: "Lista użytkowników", perm: "user.list" },
  { method: "post", path: `${C}/users`, summary: "Nowy użytkownik (zwraca hasło tymczasowe)", perm: "user.create", body: userCreateSchema },
  { method: "get", path: `${C}/users/{id}`, summary: "Szczegóły użytkownika", perm: "user.read" },
  { method: "patch", path: `${C}/users/{id}`, summary: "Edycja użytkownika (version)", perm: "user.update", body: userUpdateSchema },
  { method: "post", path: `${C}/users/{id}/archive`, summary: "Archiwizacja użytkownika", perm: "user.archive" },
  { method: "post", path: `${C}/users/{id}/restore`, summary: "Przywrócenie użytkownika", perm: "user.archive" },
  { method: "post", path: `${C}/users/{id}/reset-password`, summary: "Reset hasła (hasło tymczasowe)", perm: "user.resetPassword" },
  { method: "post", path: `${C}/users/{id}/unlock`, summary: "Odblokowanie konta", perm: "user.update" },
  { method: "get", path: `${C}/users/{id}/sessions`, summary: "Sesje użytkownika", perm: "user.manageSessions" },
  { method: "post", path: `${C}/users/{id}/sessions/revoke`, summary: "Wylogowanie ze wszystkich urządzeń", perm: "user.manageSessions" },
  { method: "get", path: `${C}/groups`, summary: "Grupy", perm: "group.read" },
  { method: "post", path: `${C}/groups`, summary: "Nowa grupa", perm: "group.manage", body: groupSchema },
  { method: "patch", path: `${C}/groups/{id}`, summary: "Edycja grupy", perm: "group.manage", body: groupSchema },
  { method: "post", path: `${C}/groups/{id}/archive`, summary: "Archiwizacja grupy", perm: "group.manage" },
  { method: "post", path: `${C}/groups/import/preview`, summary: "Podgląd importu grup", perm: "group.import", body: groupsImportSchema },
  { method: "post", path: `${C}/groups/import`, summary: "Import grup", perm: "group.import", body: groupsImportSchema, idempotent: true },
  { method: "get", path: `${C}/events`, summary: "Dziennik zdarzeń (filtry, beforeId)", perm: "events.read" },
  { method: "post", path: `${C}/events/{eventId}/revert`, summary: "Cofnięcie zdarzenia", perm: "events.revertOwn", body: revertSchema, idempotent: true },
  { method: "get", path: `${C}/statistics`, summary: "Statystyki", perm: "statistics.read" },
  { method: "get", path: `${C}/verify`, summary: "Weryfikacja spójności przydziałów z dziennikiem", perm: "events.revertAny" },
];

export function buildOpenApi() {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const op of OPS) {
    const params = [...op.path.matchAll(/\{(\w+)\}/g)].map((m) => ({ name: m[1], in: "path", required: true, schema: { type: "string" } }));
    const access =
      op.perm === "public" ? "publiczny" : op.perm === "session" ? "zalogowany użytkownik" : `rola ≥ ${PERMISSIONS[op.perm!]} (${op.perm})`;
    const headers = op.method === "get" ? [] : [{ name: "X-Requested-With", in: "header", required: true, schema: { const: "fetch" } }];
    if (op.idempotent) headers.push({ name: "Idempotency-Key", in: "header", required: true, schema: { type: "string" } as never });
    (paths[op.path] ??= {})[op.method] = {
      summary: op.summary,
      description: `Dostęp: ${access}.`,
      parameters: [...params, ...headers],
      ...(op.body
        ? { requestBody: { required: true, content: { "application/json": { schema: z.toJSONSchema(op.body, { io: "input", unrepresentable: "any" }) } } } }
        : {}),
      responses: {
        "2XX": { description: "Sukces" },
        default: { description: "Błąd", content: { "application/problem+json": { schema: { $ref: "#/components/schemas/Problem" } } } },
      },
    };
  }
  return {
    openapi: "3.1.0",
    info: { title: "Field-Manager V2 API", version: "2.0.0" },
    servers: [{ url: "/api/v1" }],
    components: {
      securitySchemes: { session: { type: "apiKey", in: "cookie", name: "__Host-fm_session" } },
      schemas: {
        Problem: {
          type: "object",
          required: ["type", "title", "status", "code"],
          properties: {
            type: { type: "string" },
            title: { type: "string" },
            status: { type: "integer" },
            code: { type: "string" },
            requestId: { type: "string" },
            errors: { type: "array", items: { type: "object", properties: { path: { type: "string" }, message: { type: "string" } } } },
            blockingEvents: { type: "array", items: { type: "object" } },
          },
        },
      },
    },
    security: [{ session: [] }],
    paths,
  };
}
