// Ustawienia ważne na Raspberry Pi: praca po HTTP w sieci lokalnej, nginx, gotowy frontend.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDatabase, type Database } from "../config/db";
import { loadConfig } from "../config/env";
import { createApp } from "../server";
import { createLogger } from "../utils/logger";

let database: Database;
let frontendDir: string;
beforeAll(() => {
  database = createDatabase(process.env.DATABASE_URL!, 2);
  frontendDir = mkdtempSync(path.join(tmpdir(), "fm-frontend-"));
  writeFileSync(path.join(frontendDir, "index.html"), "<!doctype html><title>fm</title>");
});
afterAll(async () => {
  await database.close();
  rmSync(frontendDir, { recursive: true });
});

const appWith = (env: Record<string, string>) =>
  createApp(database.db, loadConfig({ ...process.env, FRONTEND_DIR: frontendDir, ...env }), createLogger("silent")).app;

describe("wdrożenie na RPi", () => {
  it("bez HTTPS nie każe przeglądarce przechodzić na https", async () => {
    const http = await request(appWith({ COOKIE_SECURE: "false" })).get("/");
    expect(http.headers["content-security-policy"]).not.toContain("upgrade-insecure-requests");
    const https = await request(appWith({ COOKIE_SECURE: "true" })).get("/");
    expect(https.headers["content-security-policy"]).toContain("upgrade-insecure-requests");
  });

  it("TRUST_PROXY=1 oznacza jeden serwer proxy, a nie adres IP", () => {
    const trust = appWith({ TRUST_PROXY: "1" }).get("trust proxy fn") as (ip: string, hop: number) => boolean;
    expect(trust("127.0.0.1", 0)).toBe(true);
    expect(trust("127.0.0.1", 1)).toBe(false);
  });

  it("serwuje frontend dla adresów stron, a nieznane API zwraca 404", async () => {
    const app = appWith({});
    const page = await request(app).get("/c/abc/tereny");
    expect(page.status).toBe(200);
    expect(page.text).toContain("<title>fm</title>");
    expect((await request(app).get("/api/v1/brak")).status).toBe(404);
  });
});
