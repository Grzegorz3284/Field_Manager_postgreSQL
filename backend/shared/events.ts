// Katalog typów zdarzeń (sekcja D.3 raportu). Synchronizowany do tabeli
// event_types przy każdej migracji – nieznanego typu nie da się zapisać (FK).

export const ENTITY_TYPES = [
  "CONGREGATION",
  "USER",
  "GROUP",
  "TERRITORY",
  "DNV_ENTRY",
  "ASSIGNMENT",
  "SESSION",
] as const;
export type EntityType = (typeof ENTITY_TYPES)[number];

export interface EventTypeDef {
  code: string;
  category: "ASSIGNMENT" | "TERRITORY" | "USER" | "GROUP" | "CONGREGATION" | "AUTH" | "LEGACY";
  reversible: boolean;
  security: boolean;
  label: string;
}

const def = (
  code: string,
  category: EventTypeDef["category"],
  reversible: boolean,
  label: string,
  security = false,
): EventTypeDef => ({ code, category, reversible, security, label });

export const EVENT_TYPES = [
  def("TERRITORY_ASSIGNED", "ASSIGNMENT", true, "Przydział terenu"),
  def("TERRITORY_RETURNED", "ASSIGNMENT", true, "Zwrot terenu"),
  def("TERRITORY_TRANSFERRED", "ASSIGNMENT", true, "Przekazanie terenu"),
  def("ASSIGNMENT_DATES_CORRECTED", "ASSIGNMENT", true, "Korekta dat przydziału"),
  def("ASSIGNMENT_VOIDED", "ASSIGNMENT", false, "Anulowanie przydziału (cofnięcie)"),
  def("ASSIGNMENT_REOPENED", "ASSIGNMENT", false, "Ponowne otwarcie przydziału (cofnięcie zwrotu)"),

  def("TERRITORY_CREATED", "TERRITORY", true, "Utworzenie terenu"),
  def("TERRITORY_UPDATED", "TERRITORY", true, "Zmiana danych terenu"),
  def("TERRITORY_ARCHIVED", "TERRITORY", true, "Archiwizacja terenu"),
  def("TERRITORY_RESTORED", "TERRITORY", true, "Przywrócenie terenu"),
  def("TERRITORY_MAP_UPLOADED", "TERRITORY", false, "Wgranie pliku mapy"),
  def("TERRITORY_MAP_REMOVED", "TERRITORY", false, "Usunięcie pliku mapy"),
  def("DNV_ENTRY_ADDED", "TERRITORY", true, "Dodanie adresu „nie zachodzić”"),
  def("DNV_ENTRY_UPDATED", "TERRITORY", true, "Zmiana adresu „nie zachodzić”"),
  def("DNV_ENTRY_REMOVED", "TERRITORY", true, "Usunięcie adresu „nie zachodzić”"),

  def("CONGREGATION_CREATED", "CONGREGATION", true, "Utworzenie zboru"),
  def("CONGREGATION_UPDATED", "CONGREGATION", true, "Zmiana ustawień zboru"),
  def("CONGREGATION_ARCHIVED", "CONGREGATION", true, "Archiwizacja zboru", true),
  def("CONGREGATION_RESTORED", "CONGREGATION", true, "Przywrócenie zboru", true),
  def("CONGREGATION_ACCESSED", "CONGREGATION", false, "Wejście superadmina do zboru", true),

  def("USER_CREATED", "USER", true, "Utworzenie użytkownika", true),
  def("USER_UPDATED", "USER", true, "Zmiana danych użytkownika"),
  def("USER_ROLE_CHANGED", "USER", true, "Zmiana roli użytkownika", true),
  def("USER_DEACTIVATED", "USER", true, "Dezaktywacja konta", true),
  def("USER_ACTIVATED", "USER", true, "Aktywacja konta", true),
  def("USER_ARCHIVED", "USER", true, "Archiwizacja użytkownika", true),
  def("USER_RESTORED", "USER", true, "Przywrócenie użytkownika", true),
  def("USER_GROUP_CHANGED", "GROUP", true, "Zmiana grupy użytkownika"),
  def("USER_PASSWORD_CHANGED", "AUTH", false, "Zmiana własnego hasła", true),
  def("USER_PASSWORD_RESET", "AUTH", false, "Reset hasła przez administratora", true),
  def("USER_UNLOCKED", "AUTH", false, "Odblokowanie konta", true),

  def("GROUP_CREATED", "GROUP", true, "Utworzenie grupy"),
  def("GROUP_UPDATED", "GROUP", true, "Zmiana grupy"),
  def("GROUP_ARCHIVED", "GROUP", true, "Archiwizacja grupy"),
  def("GROUP_RESTORED", "GROUP", true, "Przywrócenie grupy"),
  def("GROUPS_IMPORTED", "GROUP", true, "Import grup z arkusza"),

  def("AUTH_LOGIN_SUCCEEDED", "AUTH", false, "Udane logowanie", true),
  def("AUTH_LOGIN_FAILED", "AUTH", false, "Nieudane logowanie", true),
  def("AUTH_LOGOUT", "AUTH", false, "Wylogowanie", true),
  def("AUTH_ACCOUNT_LOCKED", "AUTH", false, "Czasowa blokada konta", true),
  def("AUTH_SESSION_REVOKED", "AUTH", false, "Zakończenie sesji", true),

  def("LEGACY_ENTITY_IMPORTED", "LEGACY", false, "Import rekordu ze starej aplikacji"),
  def("LEGACY_HISTORY_IMPORTED", "LEGACY", false, "Wpis historii ze starej aplikacji"),
] as const satisfies readonly EventTypeDef[];

export type EventType = (typeof EVENT_TYPES)[number]["code"];

export const EVENT_TYPE_MAP: ReadonlyMap<string, EventTypeDef> = new Map(
  EVENT_TYPES.map((e) => [e.code, e as EventTypeDef]),
);

export function eventLabel(code: string): string {
  return EVENT_TYPE_MAP.get(code)?.label ?? code;
}
