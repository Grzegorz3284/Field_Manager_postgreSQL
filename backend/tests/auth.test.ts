import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import bcrypt from "bcryptjs";
import { Client, makeCongregation, PASSWORD, setupTestApp, type Fixture, type TestApp } from "./helpers";

let t: TestApp;
let f: Fixture;
beforeAll(async () => {
  t = setupTestApp();
  f = await makeCongregation(t);
});
afterAll(() => t.close());

describe("logowanie i sesje (S2, S3, S9, S10)", () => {
  it("loguje i ustawia cookie HttpOnly, bez tokenu w treści", async () => {
    const c = new Client(t.app);
    const res = await c.login(f.users.pub1.login);
    const cookie = String(res.headers["set-cookie"]);
    expect(cookie).toMatch(/fm_session=/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(JSON.stringify(res.body)).not.toMatch(/"token"|passwordHash|password_hash|"password"/i);
    expect(res.body.user.role).toBe("PUBLISHER");
    const me = await c.get("/api/v1/auth/me");
    expect(me.status).toBe(200);
    expect(me.body.congregation.id).toBe(f.cid);
  });

  it("zwraca ten sam błąd dla złego loginu i złego hasła", async () => {
    const c = new Client(t.app);
    const a = await c.post("/api/v1/auth/login", { login: "nie-ma-takiego", password: "x" });
    const b = await c.post("/api/v1/auth/login", { login: f.users.pub2.login, password: "zle-haslo" });
    expect(a.status).toBe(401);
    expect(b.status).toBe(401);
    expect(a.body.code).toBe(b.body.code);
    expect(a.body.title).toBe(b.body.title);
  });

  it("blokuje konto po 5 nieudanych próbach, także dla poprawnego hasła", async () => {
    const g = await makeCongregation(t);
    const c = new Client(t.app);
    for (let i = 0; i < 5; i++) {
      await c.post("/api/v1/auth/login", { login: g.users.pub3.login, password: "zle-haslo" });
    }
    const res = await c.post("/api/v1/auth/login", { login: g.users.pub3.login, password: PASSWORD });
    expect(res.status).toBe(401);
    const ev = await t.db.execute(sql`SELECT count(*)::int AS n FROM activity_events
      WHERE subject_user_id = ${g.users.pub3.id} AND event_type = 'AUTH_ACCOUNT_LOCKED'`);
    expect((ev.rows[0] as { n: number }).n).toBe(1);
    // Odblokowanie przez admina przywraca możliwość logowania.
    const admin = await g.as("admin");
    expect((await admin.post(`${g.base}/users/${g.users.pub3.id}/unlock`)).status).toBe(204);
    expect((await c.post("/api/v1/auth/login", { login: g.users.pub3.login, password: PASSWORD })).status).toBe(200);
  });

  it("wylogowanie unieważnia sesję po stronie serwera (S09)", async () => {
    const c = new Client(t.app);
    await c.login(f.users.pub2.login);
    expect((await c.post("/api/v1/auth/logout")).status).toBe(204);
    expect((await c.get("/api/v1/auth/me")).status).toBe(401);
  });

  it("wymaga nagłówka X-Requested-With na metodach zmieniających stan (CSRF)", async () => {
    const c = new Client(t.app);
    await c.login(f.users.admin.login);
    const res = await c.agent.post(`${f.base}/territories`).send({ number: "1", category: "CITY", localities: ["A"] });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("CSRF");
  });

  it("dezaktywacja konta natychmiast kończy dostęp", async () => {
    const g = await makeCongregation(t);
    const pub = await g.as("pub1");
    expect((await pub.get(`${g.base}/me/territories`)).status).toBe(200);
    const admin = await g.as("admin");
    const user = (await admin.get(`${g.base}/users/${g.users.pub1.id}`)).body;
    const res = await admin.patch(`${g.base}/users/${g.users.pub1.id}`, { version: user.version, isActive: false });
    expect(res.status).toBe(200);
    expect((await pub.get(`${g.base}/me/territories`)).status).toBe(401);
  });

  it("reset hasła daje hasło tymczasowe i wymusza jego zmianę", async () => {
    const g = await makeCongregation(t);
    const admin = await g.as("admin");
    const reset = await admin.post(`${g.base}/users/${g.users.pub2.id}/reset-password`);
    expect(reset.status).toBe(200);
    const temp = reset.body.temporaryPassword as string;
    expect(temp).toHaveLength(16);

    const c = new Client(t.app);
    const login = await c.login(g.users.pub2.login, temp);
    expect(login.body.user.mustChangePassword).toBe(true);
    const blocked = await c.get(`${g.base}/me/territories`);
    expect(blocked.status).toBe(403);
    expect(blocked.body.code).toBe("PASSWORD_CHANGE_REQUIRED");

    const weak = await c.post("/api/v1/auth/password", {
      currentPassword: temp,
      newPassword: "krotkie",
      confirmNewPassword: "krotkie",
    });
    expect(weak.status).toBe(400);
    const ok = await c.post("/api/v1/auth/password", {
      currentPassword: temp,
      newPassword: "Nowe-dlugie-haslo-2026",
      confirmNewPassword: "Nowe-dlugie-haslo-2026",
    });
    expect(ok.status).toBe(204);
    expect((await c.get(`${g.base}/me/territories`)).status).toBe(200);
  });

  it("przyjmuje stare hashe bcrypt z MongoDB i przehashowuje je na argon2id", async () => {
    const g = await makeCongregation(t);
    const legacy = await bcrypt.hash("stare6", 10);
    await t.ownerDb.execute(sql`UPDATE users SET password_hash = ${legacy} WHERE id = ${g.users.pub1.id}`);
    const c = new Client(t.app);
    await c.login(g.users.pub1.login, "stare6");
    const row = await t.ownerDb.execute(sql`SELECT password_hash FROM users WHERE id = ${g.users.pub1.id}`);
    expect((row.rows[0] as { password_hash: string }).password_hash).toMatch(/^\$argon2id\$/);
  });

  it("nie ma endpointu tworzenia konta bez logowania ani /setup (S01, S14)", async () => {
    const c = new Client(t.app);
    const res = await c.post(`${f.base}/users`, { displayName: "X", login: "hacker", role: "PUBLISHER" });
    expect(res.status).toBe(401);
    expect((await c.post("/api/v1/setup", {})).status).toBe(404);
    expect((await c.post("/api/v1/user/create", {})).status).toBe(404);
  });

  it("odpowiedzi błędów to problem+json bez stack trace", async () => {
    const c = new Client(t.app);
    const res = await c.get("/api/v1/nie-istnieje");
    expect(res.headers["content-type"]).toMatch(/application\/problem\+json/);
    expect(JSON.stringify(res.body)).not.toMatch(/at .*\.ts/);
  });

  it("ustawia nagłówki bezpieczeństwa i CSP z frame-src tylko dla map", async () => {
    const res = await new Client(t.app).get("/api/v1/health");
    expect(res.headers["content-security-policy"]).toMatch(/frame-src [^;]*https:\/\/www\.openstreetmap\.org/);
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("metryki są niedostępne bez tokenu (K13)", async () => {
    const res = await new Client(t.app).get("/api/v1/metrics");
    expect(res.status).toBe(404);
  });
});

describe("metryki z tokenem (K13)", () => {
  it("zwraca histogram żądań w formacie Prometheus bez identyfikatorów w etykietach", async () => {
    const { loadConfig } = await import("../config/env");
    const { createApp } = await import("../server");
    const { createLogger } = await import("../utils/logger");
    const config = { ...loadConfig(), metricsToken: "token-metryk-testowy-123" };
    const { app } = createApp(t.db, config, createLogger("silent"));
    const c = new Client(app);
    await c.login(f.users.admin.login);
    await c.get(`${f.base}/territories`);
    const res = await c.get("/api/v1/metrics").set("Authorization", "Bearer token-metryk-testowy-123");
    expect(res.status).toBe(200);
    expect(res.text).toMatch(/fm_http_request_duration_seconds_count\{method="GET",route="\/api\/v1\/congregations\/:id\/territories",status="2xx"\} 1/);
    expect(res.text).not.toContain(f.cid);
    const wrong = await c.get("/api/v1/metrics").set("Authorization", "Bearer zly-token-zly-token-12");
    expect(wrong.status).toBe(404);
  });
});
