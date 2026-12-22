import { randomUUID } from "node:crypto";
import request from "supertest";
import { sql } from "drizzle-orm";
import type { Role } from "../shared";
import { loadConfig } from "../config/env";
import { createDatabase } from "../config/db";
import { createLogger } from "../utils/logger";
import { createApp } from "../server";
import { hashPassword } from "../utils/password";

export const PASSWORD = "testowe-haslo-123";
let hashCache: Promise<string> | null = null;

export function setupTestApp() {
  const config = loadConfig();
  const database = createDatabase(config.databaseUrl, 30);
  const owner = createDatabase(config.migrationDatabaseUrl, 5);
  const { app, services } = createApp(database.db, config, createLogger(process.env.LOG_LEVEL ?? "silent"));
  return { app, db: database.db, ownerDb: owner.db, services, config, close: async () => { await database.close(); await owner.close(); } };
}
export type TestApp = ReturnType<typeof setupTestApp>;

/** Klient HTTP z cookie sesji i nagłówkiem CSRF. */
export class Client {
  agent: ReturnType<typeof request.agent>;
  constructor(app: TestApp["app"]) {
    this.agent = request.agent(app);
  }
  get(url: string) {
    return this.agent.get(url).set("X-Requested-With", "fetch");
  }
  post(url: string, body?: unknown, idem: string | boolean = false) {
    const r = this.agent.post(url).set("X-Requested-With", "fetch");
    if (idem) r.set("Idempotency-Key", typeof idem === "string" ? idem : randomUUID());
    return body === undefined ? r : r.send(body as object);
  }
  patch(url: string, body: unknown) {
    return this.agent.patch(url).set("X-Requested-With", "fetch").send(body as object);
  }
  delete(url: string) {
    return this.agent.delete(url).set("X-Requested-With", "fetch");
  }
  async login(login: string, password = PASSWORD) {
    const res = await this.post("/api/v1/auth/login", { login, password });
    if (res.status !== 200) throw new Error(`login ${login} failed: ${res.status} ${JSON.stringify(res.body)}`);
    return res;
  }
}

export interface Fixture {
  cid: string;
  base: string;
  users: Record<"admin" | "assistant" | "pub1" | "pub2" | "pub3", { id: string; login: string }>;
  as: (who: keyof Fixture["users"]) => Promise<Client>;
  territory: (number: string, extra?: Record<string, unknown>) => Promise<string>;
}

/** Nowy zbór z użytkownikami wszystkich ról – testy są izolowane per zbór. */
export async function makeCongregation(t: TestApp, name = `Zbór ${randomUUID().slice(0, 8)}`): Promise<Fixture> {
  hashCache ??= hashPassword(PASSWORD);
  const hash = await hashCache;
  const suffix = randomUUID().slice(0, 8);
  const [c] = (
    await t.ownerDb.execute(sql`INSERT INTO congregations (name, slug, overdue_after_days, nearby_radius_km)
      VALUES (${name}, ${"z-" + suffix}, 30, 1.2) RETURNING id`)
  ).rows as { id: string }[];
  const cid = c!.id;
  const mk = async (key: string, role: Role) => {
    const login = `${key}-${suffix}`;
    const [u] = (
      await t.ownerDb.execute(sql`INSERT INTO users (congregation_id, display_name, login, password_hash, role, phone)
        VALUES (${cid}, ${key.toUpperCase() + " " + suffix}, ${login}, ${hash}, ${role}, '600 000 000') RETURNING id`)
    ).rows as { id: string }[];
    return { id: u!.id, login };
  };
  const users = {
    admin: await mk("admin", "CONGREGATION_ADMIN"),
    assistant: await mk("assistant", "ASSISTANT"),
    pub1: await mk("pub1", "PUBLISHER"),
    pub2: await mk("pub2", "PUBLISHER"),
    pub3: await mk("pub3", "PUBLISHER"),
  };
  const clients = new Map<string, Client>();
  const as = async (who: keyof typeof users) => {
    if (!clients.has(who)) {
      const cl = new Client(t.app);
      await cl.login(users[who].login);
      clients.set(who, cl);
    }
    return clients.get(who)!;
  };
  const base = `/api/v1/congregations/${cid}`;
  const territory = async (number: string, extra: Record<string, unknown> = {}) => {
    const cl = await as("admin");
    const res = await cl.post(`${base}/territories`, {
      number,
      category: "CITY",
      localities: [`Ulica ${number}`],
      ...extra,
    });
    if (res.status !== 201) throw new Error(`territory: ${JSON.stringify(res.body)}`);
    return res.body.id as string;
  };
  return { cid, base, users, as, territory };
}

export async function eventsOf(t: TestApp, cid: string) {
  const res = await t.db.execute(sql`SELECT * FROM activity_events WHERE congregation_id = ${cid} ORDER BY id`);
  return res.rows as Record<string, unknown>[];
}
