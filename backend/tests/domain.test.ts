import { describe, expect, it } from "vitest";
import {
  can,
  canGrantRole,
  categoryFromNumber,
  distanceKm,
  normalizeMapUrl,
  parseCoords,
  parseGroupsTsv,
  passwordSchema,
  roleFromLegacyPermLevel,
  splitList,
} from "../shared";

describe("kategorie z numeru (jak DashboadTerrainItem.js)", () => {
  it.each([
    ["1", "CITY"],
    ["299", "CITY"],
    ["300", "VILLAGE"],
    ["499", "VILLAGE"],
    ["500", "COMMERCIAL"],
    ["12a", "CITY"],
    ["abc", "CITY"],
  ])("%s → %s", (n, cat) => expect(categoryFromNumber(n)).toBe(cat));
});

describe("import grup (user.js PUT /groups)", () => {
  it("kolumna = grupa, „Nazwisko Imię” odwracane, puste komórki pomijane", () => {
    const raw = "Kowalski Jan\tNowak Anna\r\nWiśniewska Maria\t\nJan Maria Rokita\tLewandowski Krzysztof\n";
    expect(parseGroupsTsv(raw)).toEqual([
      { groupNumber: 1, name: "Jan Kowalski" },
      { groupNumber: 1, name: "Maria Wiśniewska" },
      { groupNumber: 1, name: "Jan Maria Rokita" },
      { groupNumber: 2, name: "Anna Nowak" },
      { groupNumber: 2, name: "Krzysztof Lewandowski" },
    ]);
  });
  it("pusty tekst = brak wierszy", () => expect(parseGroupsTsv("  \n")).toEqual([]));
});

describe("link do mapy (S11)", () => {
  it("akceptuje https z dozwolonego hosta", () => {
    expect(normalizeMapUrl("https://www.google.com/maps/d/embed?mid=1")).toBe("https://www.google.com/maps/d/embed?mid=1");
  });
  it("wycina src z wklejonego iframe", () => {
    expect(normalizeMapUrl('<iframe src="https://mapy.cz/s/abc" width="1"></iframe>')).toBe("https://mapy.cz/s/abc");
  });
  it.each(["javascript:alert(1)", "http://www.google.com/maps", "https://evil.example/maps", "data:text/html,x", ""])(
    "odrzuca %s",
    (u) => expect(normalizeMapUrl(u)).toBeNull(),
  );
});

describe("współrzędne i odległość", () => {
  it("parsuje „lat,lon” i odrzuca błędy", () => {
    expect(parseCoords(" 50.0614, 19.9366 ")).toEqual({ lat: 50.0614, lon: 19.9366 });
    expect(parseCoords("50.06;19.93")).toBeNull();
    expect(parseCoords("91,0")).toBeNull();
  });
  it("liczy odległość haversine", () => {
    expect(distanceKm({ lat: 50, lon: 19 }, { lat: 50.005, lon: 19 })).toBeCloseTo(0.556, 2);
  });
  it("dzieli listy rozdzielone średnikiem", () => {
    expect(splitList(" A ;B;; C ; ")).toEqual(["A", "B", "C"]);
  });
});

describe("role i uprawnienia", () => {
  it("mapuje stary permLevel", () => {
    expect(roleFromLegacyPermLevel("0")).toEqual({ role: "PUBLISHER", isActive: false });
    expect(roleFromLegacyPermLevel(40)).toEqual({ role: "SUPERADMIN", isActive: true });
    expect(roleFromLegacyPermLevel("")).toBeNull();
  });
  it("nikt nie nadaje roli wyższej niż własna", () => {
    expect(canGrantRole("CONGREGATION_ADMIN", "ASSISTANT")).toBe(true);
    expect(canGrantRole("CONGREGATION_ADMIN", "SUPERADMIN")).toBe(false);
    expect(canGrantRole("ASSISTANT", "CONGREGATION_ADMIN")).toBe(false);
  });
  it("głosiciel nie widzi listy terenów, pomocnik tak", () => {
    expect(can("PUBLISHER", "territory.list")).toBe(false);
    expect(can("ASSISTANT", "territory.list")).toBe(true);
  });
});

describe("polityka haseł (S17)", () => {
  it("wymaga 12 znaków i odrzuca proste hasła", () => {
    expect(passwordSchema.safeParse("krotkie").success).toBe(false);
    expect(passwordSchema.safeParse("aaaaaaaaaaaaaa").success).toBe(false);
    expect(passwordSchema.safeParse("Nowe-dlugie-haslo-2026").success).toBe(true);
  });
});
