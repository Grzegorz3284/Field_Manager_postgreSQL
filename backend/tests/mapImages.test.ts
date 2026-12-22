// Mapy z plików graficznych: plik → link → brak.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MapImageStore } from "../services/mapImages";
import { hashPassword } from "../utils/password";
import { Client, PASSWORD, eventsOf, makeCongregation, setupTestApp, type Fixture, type TestApp } from "./helpers";

const LINK = "https://www.google.com/maps/d/embed?mid=abc";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

let mapsDir: string;
let t: TestApp;
let f: Fixture;
let folder: string;
beforeAll(async () => {
  mapsDir = mkdtempSync(path.join(tmpdir(), "fm-mapy-"));
  process.env.MAPS_DIR = mapsDir;
  t = setupTestApp();
  folder = `Kielce-Północ ${Date.now()}`;
  f = await makeCongregation(t, folder);
  mkdirSync(path.join(mapsDir, folder));
});
afterAll(async () => {
  await t.close();
  rmSync(mapsDir, { recursive: true });
});

const put = (name: string) => writeFileSync(path.join(mapsDir, folder, name), PNG);

describe("mapa z pliku graficznego", () => {
  it("teren Z001/4 dostaje plik Z001_4 (wielkość liter bez znaczenia), link zostaje w danych", async () => {
    put("z001_4.PNG");
    const id = await f.territory("Z001/4", { mapUrl: LINK });
    const admin = await f.as("admin");
    const detail = (await admin.get(`${f.base}/territories/${id}`)).body;
    expect(detail.mapUrl).toBe(LINK);
    expect(detail.mapImageUrl).toMatch(new RegExp(`^${f.base}/territories/${id}/map\\?v=\\w+$`));
    const img = await admin.get(detail.mapImageUrl);
    expect(img.status).toBe(200);
    expect(img.headers["content-type"]).toBe("image/png");
    expect(img.body).toEqual(PNG);
  });

  it("bez pliku zostaje link, a endpoint obrazu zwraca 404", async () => {
    put("Z001_40.png");
    const id = await f.territory("Z001/5", { mapUrl: LINK });
    const admin = await f.as("admin");
    const detail = (await admin.get(`${f.base}/territories/${id}`)).body;
    expect(detail).toMatchObject({ mapImageUrl: null, mapUrl: LINK });
    expect((await admin.get(`${f.base}/territories/${id}/map`)).status).toBe(404);
  });

  it("obraz wymaga tych samych uprawnień co teren", async () => {
    put("201.png");
    const id = await f.territory("201");
    const url = `${f.base}/territories/${id}/map`;
    expect((await new Client(t.app).get(url)).status).toBe(401);
    expect((await (await f.as("pub1")).get(url)).status).toBe(403);
    await (await f.as("admin")).post(`${f.base}/territories/${id}/assign`, { userId: f.users.pub1.id }, true);
    expect((await (await f.as("pub1")).get(url)).status).toBe(200);
  });

  it("inny zbór z tym samym numerem nie widzi pliku", async () => {
    const other = await makeCongregation(t);
    const id = await other.territory("201");
    expect((await (await other.as("admin")).get(`${other.base}/territories/${id}`)).body.mapImageUrl).toBeNull();
  });

  it("folder zboru może być zapisany bez polskich znaków", async () => {
    const stamp = Date.now();
    const other = await makeCongregation(t, `Łódź Główna ${stamp}`);
    const dir = path.join(mapsDir, `lodz-glowna-${stamp}`);
    mkdirSync(dir);
    writeFileSync(path.join(dir, "301.png"), PNG);
    const id = await other.territory("301");
    expect((await (await other.as("admin")).get(`${other.base}/territories/${id}`)).body.mapImageUrl).toContain("/map?v=");
  });

  it("folder powstaje sam i zmienia nazwę razem ze zborem, także przy cofnięciu", async () => {
    const stamp = Date.now();
    const [a, b] = [`Żary ${stamp}`, `Żagań ${stamp}`];
    const other = await makeCongregation(t, a);
    await t.services.congregations.ensureMapFolders();
    expect(readdirSync(mapsDir)).toContain(a);
    writeFileSync(path.join(mapsDir, a, "401.png"), PNG);
    const id = await other.territory("401");
    const admin = await other.as("admin");
    const image = async () => (await admin.get(`${other.base}/territories/${id}`)).body.mapImageUrl;
    // Nazwę zboru zmienia tylko superadministrator.
    const login = `root-mapy-${stamp}`;
    await t.ownerDb.execute(sql`INSERT INTO users (display_name, login, password_hash, role)
      VALUES ('Root', ${login}, ${await hashPassword(PASSWORD)}, 'SUPERADMIN')`);
    const root = new Client(t.app);
    await root.login(login);
    const { version } = (await root.get(other.base)).body;
    expect((await root.patch(other.base, { version, name: b })).status).toBeLessThan(300);
    expect(readdirSync(mapsDir)).toContain(b);
    expect(existsSync(path.join(mapsDir, a))).toBe(false);
    expect(await image()).toContain("/map?v=");
    const event = (await eventsOf(t, other.cid)).find((e) => e.event_type === "CONGREGATION_UPDATED")!;
    const reverted = await root.post(`${other.base}/events/${String(event.id)}/revert`, { reason: "pomyłka" }, true);
    expect(reverted.status).toBeLessThan(300);
    expect(existsSync(path.join(mapsDir, a, "401.png"))).toBe(true);
    expect(await image()).toContain("/map?v=");
  });

  it("zmiana nazwy nie nadpisuje folderu z plikami, a nazwa nie wychodzi poza folder map", async () => {
    const store = new MapImageStore(mapsDir);
    await store.ensureFolders(["Pełny A", "Pełny B", "../Obok"]);
    writeFileSync(path.join(mapsDir, "Pełny A", "1.png"), PNG);
    writeFileSync(path.join(mapsDir, "Pełny B", "2.png"), PNG);
    await store.renameFolder("Pełny A", "Pełny B");
    expect(readdirSync(path.join(mapsDir, "Pełny A"))).toEqual(["1.png"]);
    expect(readdirSync(path.join(mapsDir, "Pełny B"))).toEqual(["2.png"]);
    expect(readdirSync(mapsDir)).toContain("obok");
  });

  it("administrator wgrywa, podmienia i usuwa mapę; stary plik zostaje w „poprzednie”", async () => {
    const id = await f.territory("Z002/7");
    const url = `${f.base}/territories/${id}/map`;
    const admin = await f.as("admin");
    const send = (c: Client, type: string, data: Buffer) => c.post(url).set("Content-Type", type).send(data);
    const dir = path.join(mapsDir, folder);
    const files = () => readdirSync(dir).filter((n) => n.toLowerCase().startsWith("z002_7") || n.startsWith("."));

    expect((await send(await f.as("assistant"), "image/png", PNG)).status).toBe(403);
    const fake = await send(admin, "image/png", Buffer.from("<svg onload=alert(1)></svg>"));
    expect(fake.body.code).toBe("INVALID_MAP_IMAGE");
    expect((await send(admin, "image/png", Buffer.alloc(15 * 1024 * 1024 + 1))).status).toBe(413);
    expect(files()).toEqual([]);

    expect((await send(admin, "image/png", PNG)).status).toBe(204);
    expect(files()).toEqual(["Z002_7.png"]);
    const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(20)]);
    expect((await send(admin, "image/jpeg", jpg)).status).toBe(204);
    expect(files()).toEqual(["Z002_7.jpg"]);
    expect((await admin.get(url)).body).toEqual(jpg);

    expect((await admin.delete(url)).status).toBe(204);
    expect(files()).toEqual([]);
    expect((await admin.get(url)).status).toBe(404);
    expect((await admin.delete(url)).status).toBe(404);
    expect(readdirSync(path.join(dir, "poprzednie")).filter((n) => n.startsWith("Z002_7"))).toHaveLength(2);

    const events = (await eventsOf(t, f.cid)).filter((e) => e.territory_id === id).map((e) => e.event_type);
    expect(events).toEqual(["TERRITORY_CREATED", "TERRITORY_MAP_UPLOADED", "TERRITORY_MAP_UPLOADED", "TERRITORY_MAP_REMOVED"]);
  });

  it("publiczny podgląd pokazuje plik po tokenie i po starym adresie", async () => {
    put("202_1.png");
    const id = await f.territory("202/1");
    const admin = await f.as("admin");
    const { publicToken } = (await admin.get(`${f.base}/territories/${id}`)).body;
    const name = (await admin.get(f.base)).body.name;
    const anon = new Client(t.app);
    const byToken = (await anon.get(`/api/v1/public/territories/${publicToken}`)).body;
    expect(Object.keys(byToken).sort()).toEqual(["localities", "mapImageUrl", "mapUrl", "number"]);
    expect(byToken.mapImageUrl).toContain(`/api/v1/public/territories/${publicToken}/map?v=`);
    const legacy = (await anon.get(`/api/v1/public/legacy/${encodeURIComponent(name)}/${encodeURIComponent("202/1")}`)).body;
    expect(legacy.mapImageUrl).toBe(byToken.mapImageUrl);
    expect((await anon.get(byToken.mapImageUrl)).status).toBe(200);
  });
});
