// M2, M3, M5: walidacja i transformacja dokumentów MongoDB do wierszy PostgreSQL.
// Czysta funkcja (bez I/O) – ta sama dla trybu próbnego i produkcyjnego, w pełni testowalna.
import { createHash } from "node:crypto";
import {
  categoryFromNumber,
  normalizeMapUrl,
  parseCoords,
  roleFromLegacyPermLevel,
  splitList,
  type Role,
  type TerritoryCategory,
} from "../../shared";

// ---------- Dokumenty wejściowe (kształt z modeli Mongoose starej aplikacji) ----------
type Id = string | { $oid: string } | { toString(): string };
type DateLike = string | number | Date | { $date: string | number } | null | undefined;

export interface MongoCongregation {
  _id: Id;
  name?: string;
  timeToSetReadyToWorkInDays?: string | number;
  maxNumberOfReadyToWorkTerrainsToView?: string | number;
  date?: DateLike;
}
interface UserTerrainRef {
  terrainId?: Id;
  terrainName?: string;
  terrainIndex?: string;
  borrowed?: DateLike;
  returned?: DateLike;
}
export interface MongoUser {
  _id: Id;
  name?: string;
  login?: string;
  password?: string;
  permLevel?: string | number;
  attributes?: string;
  phone?: string;
  congregationId?: Id | null;
  terrains?: UserTerrainRef[];
  history?: UserTerrainRef[];
  date?: DateLike;
}
interface TerrainHistory {
  userId?: Id;
  userName?: string;
  borrowed?: DateLike;
  returned?: DateLike;
}
export interface MongoTerrain {
  _id: Id;
  common?: {
    index?: string | number;
    name?: string;
    description?: string;
    toDoList?: string;
    congregationId?: Id;
    linkToMap?: string;
    cordsXY?: string;
  };
  actual?: {
    status?: string;
    borrowed?: DateLike;
    returned?: DateLike;
    userId?: Id;
    userName?: string;
    blackList?: string;
  };
  history?: TerrainHistory[];
  date?: DateLike;
}
export interface MongoHistoryChange {
  _id: Id;
  changeType?: string;
  terrainIndex?: string;
  terrainName?: string;
  userName?: string;
  changerUserName?: string;
  date?: DateLike;
}
export interface MongoData {
  congregations: MongoCongregation[];
  users: MongoUser[];
  terrains: MongoTerrain[];
  historyChanges: MongoHistoryChange[];
}

// ---------- Wynik ----------
export interface Issue {
  severity: "error" | "warning";
  collection: string;
  mongoId: string;
  code: string;
  message: string;
}

export interface Plan {
  congregations: {
    id: string; mongoId: string; name: string; slug: string; overdueAfterDays: number;
    maxReadyPreview: number | null; createdAt: Date;
  }[];
  groups: { id: string; congregationId: string; number: number }[];
  users: {
    id: string; mongoId: string | null; congregationId: string | null; displayName: string; login: string;
    passwordHash: string; mustChangePassword: boolean; role: Role; isActive: boolean; phone: string | null;
    groupId: string | null; notes: string | null; archived: boolean; createdAt: Date;
  }[];
  territories: {
    id: string; mongoId: string; congregationId: string; number: string; category: TerritoryCategory;
    localities: string[]; description: string | null; todoNote: string | null; mapUrl: string | null;
    latitude: number | null; longitude: number | null; publicToken: string; createdAt: Date;
  }[];
  dnv: { id: string; territoryId: string; congregationId: string; address: string; position: number }[];
  assignments: {
    id: string; congregationId: string; territoryId: string; userId: string; status: "OPEN" | "RETURNED";
    assignedAt: Date; returnedAt: Date | null; legacyRef: Record<string, unknown>;
  }[];
  history: {
    congregationId: string | null; territoryId: string | null; occurredAt: Date; legacy: Record<string, unknown>;
  }[];
  idMap: { collection: string; mongoId: string; pgTable: string; pgId: string }[];
  issues: Issue[];
}

// ---------- Pomocnicze ----------
const NAMESPACE = "6f1b9a52-3c4e-4b8e-9d21-0a7c5e8f4b10";

/** UUID v5 z ObjectId – powtarzalny między przebiegami (F.2). */
export function uuidV5(name: string, namespace = NAMESPACE): string {
  const ns = Buffer.from(namespace.replace(/-/g, ""), "hex");
  const hash = createHash("sha1").update(Buffer.concat([ns, Buffer.from(name, "utf8")])).digest();
  hash[6] = (hash[6]! & 0x0f) | 0x50;
  hash[8] = (hash[8]! & 0x3f) | 0x80;
  const h = hash.subarray(0, 16).toString("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

export function oid(v: Id | null | undefined): string | null {
  if (v == null) return null;
  if (typeof v === "string") return v;
  if (typeof v === "object" && "$oid" in v) return String(v.$oid);
  const s = v.toString();
  return s && s !== "[object Object]" ? s : null;
}

export function toDate(v: DateLike): Date | null {
  if (v == null || v === "") return null;
  const raw = typeof v === "object" && !(v instanceof Date) && "$date" in v ? v.$date : v;
  const d = raw instanceof Date ? raw : new Date(raw as string | number);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Czas utworzenia zapisany w ObjectId (pierwsze 4 bajty). */
export function oidTime(id: string): Date | null {
  return /^[0-9a-f]{24}$/i.test(id) ? new Date(Number.parseInt(id.slice(0, 8), 16) * 1000) : null;
}

function slugify(name: string): string {
  return (
    name
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/ł/g, "l")
      .replace(/Ł/g, "L")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "zbor"
  ).padEnd(2, "0");
}

const clip = (s: string | null | undefined, max: number) => {
  const t = (s ?? "").trim();
  return t ? t.slice(0, max) : null;
};

// ---------- Transformacja ----------
export function transform(data: MongoData, opts: { now?: Date; mapHosts?: readonly string[] } = {}): Plan {
  const now = opts.now ?? new Date();
  const plan: Plan = {
    congregations: [], groups: [], users: [], territories: [], dnv: [], assignments: [], history: [], idMap: [], issues: [],
  };
  const issue = (severity: Issue["severity"], collection: string, mongoId: string, code: string, message: string) =>
    plan.issues.push({ severity, collection, mongoId, code, message });
  const created = (doc: { date?: DateLike }, id: string) => toDate(doc.date) ?? oidTime(id) ?? now;
  const byOid = <T extends { _id: Id }>(xs: T[]) => [...xs].sort((a, b) => (oid(a._id)! < oid(b._id)! ? -1 : 1));

  // --- Zbory ---
  const congByMongo = new Map<string, Plan["congregations"][number]>();
  const usedNames = new Set<string>();
  const usedSlugs = new Set<string>();
  for (const c of byOid(data.congregations)) {
    const mid = oid(c._id)!;
    const name = clip(c.name, 120);
    if (!name || name.length < 2) {
      issue("error", "congregation", mid, "MISSING_NAME", "Zbór bez nazwy – pominięty");
      continue;
    }
    if (usedNames.has(name.toLowerCase())) {
      issue("error", "congregation", mid, "DUPLICATE_NAME", `Zduplikowana nazwa zboru „${name}” – pominięty (zostaje starszy)`);
      continue;
    }
    usedNames.add(name.toLowerCase());
    let overdue = Number.parseInt(String(c.timeToSetReadyToWorkInDays ?? ""), 10);
    if (!(overdue > 0)) {
      issue("warning", "congregation", mid, "INVALID_OVERDUE", `Nieprawidłowy timeToSetReadyToWorkInDays (${c.timeToSetReadyToWorkInDays}) – ustawiono 120`);
      overdue = 120;
    }
    const maxRaw = Number.parseInt(String(c.maxNumberOfReadyToWorkTerrainsToView ?? ""), 10);
    let slug = slugify(name);
    for (let i = 2; usedSlugs.has(slug); i++) slug = `${slugify(name)}-${i}`;
    usedSlugs.add(slug);
    const row = {
      id: uuidV5(`congregation:${mid}`), mongoId: mid, name, slug, overdueAfterDays: overdue,
      maxReadyPreview: maxRaw > 0 ? maxRaw : null, createdAt: created(c, mid),
    };
    plan.congregations.push(row);
    congByMongo.set(mid, row);
    plan.idMap.push({ collection: "congregation", mongoId: mid, pgTable: "congregations", pgId: row.id });
  }

  // --- Użytkownicy i grupy ---
  const userByMongo = new Map<string, Plan["users"][number]>();
  const usedLogins = new Set<string>();
  const groupKey = new Map<string, string>();
  const ensureGroup = (congregationId: string, number: number) => {
    const key = `${congregationId}:${number}`;
    if (!groupKey.has(key)) {
      const id = uuidV5(`group:${key}`);
      groupKey.set(key, id);
      plan.groups.push({ id, congregationId, number });
    }
    return groupKey.get(key)!;
  };
  for (const u of byOid(data.users)) {
    const mid = oid(u._id)!;
    const login = (u.login ?? "").trim();
    if (!login) {
      issue("error", "user", mid, "MISSING_LOGIN", "Użytkownik bez loginu – pominięty");
      continue;
    }
    if (usedLogins.has(login.toLowerCase())) {
      issue("error", "user", mid, "DUPLICATE_LOGIN", `Login „${login}” powtarza się (bez rozróżniania wielkości liter) – pominięty`);
      continue;
    }
    if (login !== login.toLowerCase()) {
      issue("warning", "user", mid, "UPPERCASE_LOGIN", `Login „${login}” ma wielkie litery – w starej aplikacji takie konto nie mogło się zalogować; w V2 logowanie działa bez względu na wielkość liter`);
    }
    let mapped = roleFromLegacyPermLevel(u.permLevel);
    if (!mapped) {
      issue("warning", "user", mid, "INVALID_PERMLEVEL", `Nieznany permLevel „${u.permLevel}” – konto nieaktywne, rola głosiciel`);
      mapped = { role: "PUBLISHER", isActive: false };
    }
    let congregationId: string | null = null;
    if (mapped.role !== "SUPERADMIN") {
      const c = congByMongo.get(oid(u.congregationId) ?? "");
      if (!c) {
        issue("error", "user", mid, "ORPHAN_USER", "Użytkownik bez istniejącego zboru – pominięty");
        continue;
      }
      congregationId = c.id;
    }
    usedLogins.add(login.toLowerCase());
    let displayName = clip(u.name, 120);
    if (!displayName) {
      issue("warning", "user", mid, "MISSING_NAME", `Brak imienia i nazwiska – użyto loginu „${login}”`);
      displayName = login.slice(0, 120);
    }
    let passwordHash = (u.password ?? "").trim();
    let mustChangePassword = false;
    if (!/^\$2[aby]\$\d{2}\$/.test(passwordHash)) {
      issue("warning", "user", mid, "INVALID_PASSWORD_HASH", "Brak poprawnego hasha bcrypt – konto wymaga resetu hasła przez administratora");
      passwordHash = "!invalid-legacy-hash";
      mustChangePassword = true;
    }
    let phone = (u.phone ?? "").replace(/[^0-9 +()-]/g, "").trim();
    if (phone.length > 32) {
      issue("warning", "user", mid, "INVALID_PHONE", "Telefon dłuższy niż 32 znaki – pominięty");
      phone = "";
    }
    let groupId: string | null = null;
    let notes: string | null = null;
    const attrs = (u.attributes ?? "").trim();
    const g = /Grupa:\s*(\d+)\s*;?/i.exec(attrs);
    if (g && congregationId) groupId = ensureGroup(congregationId, Number(g[1]));
    const rest = attrs.replace(/Grupa:\s*\d+\s*;?/i, "").trim();
    if (rest && rest !== "-") notes = rest.slice(0, 500);
    const row = {
      id: uuidV5(`user:${mid}`), mongoId: mid, congregationId, displayName, login, passwordHash, mustChangePassword,
      role: mapped.role, isActive: mapped.isActive, phone: phone || null, groupId, notes, archived: false,
      createdAt: created(u, mid),
    };
    plan.users.push(row);
    userByMongo.set(mid, row);
    plan.idMap.push({ collection: "user", mongoId: mid, pgTable: "users", pgId: row.id });
  }

  /** Decyzja 9: odwołania do usuniętych osób → jeden zarchiwizowany użytkownik zastępczy na zbór. */
  const placeholders = new Map<string, Plan["users"][number]>();
  const placeholderFor = (congregationId: string) => {
    if (!placeholders.has(congregationId)) {
      const c = plan.congregations.find((x) => x.id === congregationId)!;
      const row = {
        id: uuidV5(`placeholder:${congregationId}`), mongoId: null, congregationId,
        displayName: "Użytkownik usunięty (migracja)", login: `usuniety-${c.slug}`.slice(0, 64),
        passwordHash: "!no-login", mustChangePassword: false, role: "PUBLISHER" as Role, isActive: false,
        phone: null, groupId: null, notes: "Konto zastępcze dla historii osób usuniętych w starej aplikacji",
        archived: true, createdAt: now,
      };
      placeholders.set(congregationId, row);
      plan.users.push(row);
    }
    return placeholders.get(congregationId)!;
  };
  const resolveUser = (raw: Id | undefined, congregationId: string, collection: string, mid: string) => {
    const id = oid(raw);
    const u = id ? userByMongo.get(id) : undefined;
    if (u && u.congregationId === congregationId) return u;
    issue("warning", collection, mid, "UNKNOWN_USER", `Historia wskazuje nieistniejącego lub obcego użytkownika (${id ?? "brak"}) – przypisano do konta zastępczego`);
    return placeholderFor(congregationId);
  };

  // --- Tereny, „nie zachodzić”, przydziały ---
  const terrByMongo = new Map<string, Plan["territories"][number]>();
  const usedNumbers = new Set<string>();
  for (const t of byOid(data.terrains)) {
    const mid = oid(t._id)!;
    const c = congByMongo.get(oid(t.common?.congregationId) ?? "");
    if (!c) {
      issue("error", "terrain", mid, "ORPHAN_TERRAIN", "Teren bez istniejącego zboru – pominięty");
      continue;
    }
    const number = String(t.common?.index ?? "").trim().replace(/\s+/g, "");
    if (!/^[0-9A-Za-z/-]{1,16}$/.test(number)) {
      issue("error", "terrain", mid, "INVALID_NUMBER", `Nieprawidłowy numer terenu „${t.common?.index ?? ""}” – pominięty`);
      continue;
    }
    if (usedNumbers.has(`${c.id}:${number}`)) {
      issue("error", "terrain", mid, "DUPLICATE_NUMBER", `Numer ${number} powtarza się w zborze „${c.name}” – pominięty (zostaje starszy)`);
      continue;
    }
    usedNumbers.add(`${c.id}:${number}`);
    let localities = splitList(t.common?.name).map((l) => l.slice(0, 120));
    if (!localities.length) {
      issue("warning", "terrain", mid, "MISSING_NAME", `Teren ${number} bez nazwy`);
      localities = ["(brak nazwy)"];
    }
    const rawMap = (t.common?.linkToMap ?? "").trim();
    const mapUrl = rawMap ? normalizeMapUrl(rawMap, opts.mapHosts) : null;
    if (rawMap && !mapUrl) issue("warning", "terrain", mid, "INVALID_MAP_URL", `Teren ${number}: link do mapy odrzucony (nie https lub host spoza listy)`);
    const rawCoords = (t.common?.cordsXY ?? "").trim();
    const coords = rawCoords ? parseCoords(rawCoords) : null;
    if (rawCoords && !coords) issue("warning", "terrain", mid, "INVALID_COORDS", `Teren ${number}: niepoprawne współrzędne „${rawCoords}”`);
    for (const [field, value] of [["description", t.common?.description], ["toDoList", t.common?.toDoList]] as const) {
      if ((value ?? "").trim().length > 2000) issue("warning", "terrain", mid, "TRUNCATED", `Teren ${number}: pole ${field} skrócone do 2000 znaków`);
    }
    const row = {
      id: uuidV5(`terrain:${mid}`), mongoId: mid, congregationId: c.id, number, category: categoryFromNumber(number),
      localities, description: clip(t.common?.description, 2000), todoNote: clip(t.common?.toDoList, 2000), mapUrl,
      latitude: coords?.lat ?? null, longitude: coords?.lon ?? null,
      publicToken: uuidV5(`token:${mid}`).replace(/-/g, "").slice(0, 24),
      createdAt: created(t, mid),
    };
    plan.territories.push(row);
    terrByMongo.set(mid, row);
    plan.idMap.push({ collection: "terrain", mongoId: mid, pgTable: "territories", pgId: row.id });

    splitList(t.actual?.blackList).forEach((address, i) =>
      plan.dnv.push({ id: uuidV5(`dnv:${mid}:${i}`), territoryId: row.id, congregationId: c.id, address: address.slice(0, 200), position: i + 1 }),
    );

    // Zakończone przydziały z terrain.history (źródło główne).
    const seen = new Set<string>();
    for (const h of t.history ?? []) {
      const borrowed = toDate(h.borrowed);
      let returned = toDate(h.returned);
      if (!borrowed || !returned) {
        issue("warning", "terrain", mid, "INVALID_HISTORY_DATE", `Teren ${number}: wpis historii bez poprawnych dat – pominięty`);
        continue;
      }
      if (returned < borrowed) {
        issue("warning", "terrain", mid, "RETURN_BEFORE_BORROW", `Teren ${number}: zwrot przed wypożyczeniem – ustawiono zwrot = wypożyczenie`);
        returned = borrowed;
      }
      const u = resolveUser(h.userId, c.id, "terrain", mid);
      const key = `${u.id}:${borrowed.getTime()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      plan.assignments.push({
        id: uuidV5(`assignment:${mid}:${key}`), congregationId: c.id, territoryId: row.id, userId: u.id, status: "RETURNED",
        assignedAt: borrowed, returnedAt: returned, legacyRef: { source: "terrain.history", terrainId: mid, userName: h.userName ?? null },
      });
    }

    // Bieżący przydział z terrain.actual (źródło prawdy dla stanu – F.4).
    if (t.actual?.status === "borrowed") {
      const borrowed = toDate(t.actual.borrowed);
      if (!borrowed) {
        issue("error", "terrain", mid, "OPEN_WITHOUT_DATE", `Teren ${number} oznaczony jako wypożyczony bez daty – przydział nie zaimportowany`);
      } else {
        if (borrowed > now) issue("warning", "terrain", mid, "FUTURE_DATE", `Teren ${number}: data wypożyczenia w przyszłości`);
        const u = resolveUser(t.actual.userId, c.id, "terrain", mid);
        plan.assignments.push({
          id: uuidV5(`assignment:${mid}:open`), congregationId: c.id, territoryId: row.id, userId: u.id, status: "OPEN",
          assignedAt: borrowed, returnedAt: null, legacyRef: { source: "terrain.actual", terrainId: mid, userName: t.actual.userName ?? null },
        });
        seen.add(`open:${u.id}`);
      }
    } else if (t.actual?.status && t.actual.status !== "ReadyToWork") {
      issue("warning", "terrain", mid, "UNKNOWN_STATUS", `Teren ${number}: nieznany status „${t.actual.status}” – traktowany jako dostępny`);
    }
  }

  // Druga kopia historii (user.history, user.terrains) – uzupełnia i weryfikuje (M5).
  const known = new Set(plan.assignments.map((a) => `${a.territoryId}:${a.userId}:${a.assignedAt.getTime()}`));
  const openByTerritory = new Map(plan.assignments.filter((a) => a.status === "OPEN").map((a) => [a.territoryId, a]));
  for (const u of data.users) {
    const mid = oid(u._id)!;
    const user = userByMongo.get(mid);
    if (!user || !user.congregationId) continue;
    for (const h of u.history ?? []) {
      const terr = terrByMongo.get(oid(h.terrainId) ?? "");
      const borrowed = toDate(h.borrowed);
      const returned = toDate(h.returned);
      if (!terr || !borrowed || !returned || terr.congregationId !== user.congregationId) continue;
      const key = `${terr.id}:${user.id}:${borrowed.getTime()}`;
      if (known.has(key)) continue;
      known.add(key);
      issue("warning", "user", mid, "HISTORY_ONLY_IN_USER", `Przydział terenu ${terr.number} (${borrowed.toISOString().slice(0, 10)}) był tylko w historii użytkownika – zaimportowany`);
      plan.assignments.push({
        id: uuidV5(`assignment:user:${mid}:${key}`), congregationId: terr.congregationId, territoryId: terr.id, userId: user.id,
        status: "RETURNED", assignedAt: borrowed, returnedAt: returned < borrowed ? borrowed : returned,
        legacyRef: { source: "user.history", userId: mid },
      });
    }
    for (const r of u.terrains ?? []) {
      const terr = terrByMongo.get(oid(r.terrainId) ?? "");
      if (!terr) {
        issue("warning", "user", mid, "STALE_USER_TERRAIN", `user.terrains wskazuje nieistniejący teren (${oid(r.terrainId)}) – pominięte`);
        continue;
      }
      const open = openByTerritory.get(terr.id);
      if (!open || open.userId !== user.id) {
        issue("warning", "user", mid, "MISMATCH_OPEN", `user.terrains zawiera teren ${terr.number}, ale terrain.actual wskazuje ${open ? "inną osobę" : "brak przydziału"} – przyjęto terrain.actual`);
      }
    }
  }

  // --- Historia zmian (historyChanges) ---
  const terrByIndex = new Map<string, Plan["territories"][number][]>();
  for (const t of plan.territories) terrByIndex.set(t.number, [...(terrByIndex.get(t.number) ?? []), t]);
  const changes = [...data.historyChanges].sort((a, b) => (toDate(a.date)?.getTime() ?? 0) - (toDate(b.date)?.getTime() ?? 0));
  for (const h of changes) {
    const mid = oid(h._id)!;
    const candidates = terrByIndex.get(String(h.terrainIndex ?? "").trim()) ?? [];
    const terr = candidates.length === 1 ? candidates[0]! : null;
    if (candidates.length > 1) issue("warning", "historyChanges", mid, "AMBIGUOUS_TERRAIN", `Wpis historii dla numeru ${h.terrainIndex} pasuje do kilku zborów – zapisany bez powiązania z terenem`);
    plan.history.push({
      congregationId: terr?.congregationId ?? null,
      territoryId: terr?.id ?? null,
      occurredAt: toDate(h.date) ?? oidTime(mid) ?? now,
      legacy: {
        mongoId: mid, changeType: h.changeType ?? null, terrainIndex: h.terrainIndex ?? null, terrainName: h.terrainName ?? null,
        userName: h.userName ?? null, changerUserName: h.changerUserName ?? null,
      },
    });
  }
  return plan;
}

export function summarize(plan: Plan, data: MongoData) {
  const errors = plan.issues.filter((i) => i.severity === "error");
  const count = (col: string) => errors.filter((i) => i.collection === col).length;
  return {
    congregations: { source: data.congregations.length, imported: plan.congregations.length, rejected: count("congregation") },
    users: { source: data.users.length, imported: plan.users.filter((u) => u.mongoId).length, placeholders: plan.users.filter((u) => !u.mongoId).length, rejected: count("user") },
    territories: { source: data.terrains.length, imported: plan.territories.length, rejected: count("terrain") },
    groups: plan.groups.length,
    dnvEntries: plan.dnv.length,
    assignments: { open: plan.assignments.filter((a) => a.status === "OPEN").length, returned: plan.assignments.filter((a) => a.status === "RETURNED").length },
    historyChanges: { source: data.historyChanges.length, imported: plan.history.length },
    issues: { errors: errors.length, warnings: plan.issues.length - errors.length },
  };
}
