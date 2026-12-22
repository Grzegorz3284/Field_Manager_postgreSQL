// Czysta logika domenowa współdzielona przez API, frontend i narzędzie migracji.

export const TERRITORY_CATEGORIES = ["CITY", "VILLAGE", "COMMERCIAL"] as const;
export type TerritoryCategory = (typeof TERRITORY_CATEGORIES)[number];

export const CATEGORY_LABELS: Record<TerritoryCategory, string> = {
  CITY: "Miasto",
  VILLAGE: "Wioska",
  COMMERCIAL: "Handlowy",
};

/**
 * Kategoria ze starych zakresów numerów (DashboadTerrainItem.js, TerrainItem.js):
 * < 300 miasto, 300–499 wioska, ≥ 500 handlowy. Używana przy migracji i jako
 * podpowiedź w formularzu – w V2 kategoria jest jawną kolumną (decyzja 12).
 */
export function categoryFromNumber(num: string): TerritoryCategory {
  const n = Number.parseInt(num, 10);
  if (Number.isNaN(n) || n < 300) return "CITY";
  if (n < 500) return "VILLAGE";
  return "COMMERCIAL";
}

export const ASSIGNMENT_STATUSES = ["OPEN", "RETURNED", "VOIDED"] as const;
export type AssignmentStatus = (typeof ASSIGNMENT_STATUSES)[number];

export type TerritoryStatus = "AVAILABLE" | "ASSIGNED" | "ARCHIVED";
export const TERRITORY_STATUS_LABELS: Record<TerritoryStatus, string> = {
  AVAILABLE: "Dostępny",
  ASSIGNED: "Przydzielony",
  ARCHIVED: "Zarchiwizowany",
};

/** "lat,lon" → liczby; null gdy format niepoprawny. */
export function parseCoords(input: string | null | undefined): { lat: number; lon: number } | null {
  if (!input) return null;
  const parts = input.split(",").map((p) => p.trim());
  if (parts.length !== 2) return null;
  const lat = Number(parts[0]);
  const lon = Number(parts[1]);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return { lat: round6(lat), lon: round6(lon) };
}

function round6(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}

/** Odległość po kuli ziemskiej w km (wzór haversine, jak distanceCalc.js). */
export function distanceKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const R = 6371;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

/** Hosty map dozwolone w iframe (S11). */
export const DEFAULT_MAP_HOSTS = [
  "www.google.com",
  "google.com",
  "maps.google.com",
  "www.openstreetmap.org",
  "umap.openstreetmap.fr",
  "mapy.cz",
  "en.mapy.cz",
  "mapy.com",
] as const;

/**
 * Zwraca bezpieczny adres mapy albo null. Akceptuje też wklejony kod <iframe>,
 * z którego wycina atrybut src (częsty przypadek w starych danych).
 */
export function normalizeMapUrl(
  input: string | null | undefined,
  allowedHosts: readonly string[] = DEFAULT_MAP_HOSTS,
): string | null {
  if (!input) return null;
  let raw = input.trim();
  const iframe = /<iframe[^>]*\ssrc\s*=\s*["']([^"']+)["']/i.exec(raw);
  if (iframe?.[1]) raw = iframe[1];
  raw = raw.replace(/&amp;/g, "&");
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  if (!allowedHosts.includes(url.hostname.toLowerCase())) return null;
  return url.toString();
}

/** "Miejscowość A; Miejscowość B;" → ["Miejscowość A", "Miejscowość B"] */
export function splitList(input: string | null | undefined): string[] {
  if (!input) return [];
  return input
    .split(";")
    .map((s) => s.trim().replace(/\s+/g, " "))
    .filter((s) => s.length > 0);
}

export interface GroupsImportRow {
  groupNumber: number;
  name: string;
}

/**
 * Parser importu grup – zachowuje zachowanie z user.js (PUT /groups):
 * tekst wklejony z arkusza (TSV), każda kolumna to grupa (1, 2, …), komórka
 * w formacie „Nazwisko Imię” (dokładnie dwa słowa) jest odwracana na „Imię Nazwisko”.
 */
export function parseGroupsTsv(rawText: string): GroupsImportRow[] {
  const rows = rawText
    .split(/\r?\n/)
    .filter((r) => r.trim() !== "")
    .map((r) => r.split("\t"));
  const width = Math.max(0, ...rows.map((r) => r.length));
  const result: GroupsImportRow[] = [];
  for (let col = 0; col < width; col++) {
    for (const row of rows) {
      const value = (row[col] ?? "").trim();
      if (!value) continue;
      const parts = value.split(/\s+/);
      const name = parts.length === 2 ? `${parts[1]} ${parts[0]}` : parts.join(" ");
      result.push({ groupNumber: col + 1, name });
    }
  }
  return result;
}

export function daysBetween(from: Date | string, to: Date | string = new Date()): number {
  return (new Date(to).getTime() - new Date(from).getTime()) / 86_400_000;
}

/** Największy plik mapy przyjmowany przez formularz. */
export const MAP_IMAGE_MAX_MB = 15;

/** Nazwa pliku mapy (bez rozszerzenia) dla numeru terenu: Z001/4 → Z001_4. */
export function mapImageBaseName(number: string): string {
  return number.replaceAll("/", "_");
}
