// Konfiguracja walidowana przy starcie (A2) – aplikacja nie wystartuje z błędną konfiguracją.
import path from "node:path";
import { z } from "zod";
import { DEFAULT_MAP_HOSTS } from "../shared";

const bool = z
  .enum(["true", "false", "1", "0"])
  .transform((v) => v === "true" || v === "1");

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().default(5000),
  // 0.0.0.0 = cała sieć lokalna; 127.0.0.1 = tylko przez nginx na tej samej maszynie.
  HOST: z.string().min(1).default("0.0.0.0"),
  DB_POOL_MAX: z.coerce.number().int().min(1).default(10),
  DATABASE_URL: z.string().min(1, "DATABASE_URL jest wymagany (rola fm_app)"),
  MIGRATION_DATABASE_URL: z.string().optional(),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  SESSION_IDLE_MINUTES: z.coerce.number().int().min(5).default(30),
  SESSION_ABSOLUTE_HOURS: z.coerce.number().int().min(1).default(12),
  COOKIE_SECURE: bool.optional(),
  TRUST_PROXY: z.string().optional(),
  MAP_HOSTS: z.string().optional(),
  CORS_ORIGINS: z.string().optional(),
  FRONTEND_DIR: z.string().optional(),
  MAPS_DIR: z.string().optional(),
  LOGIN_MAX_FAILED: z.coerce.number().int().min(3).default(5),
  LOGIN_LOCK_MINUTES: z.coerce.number().int().min(1).default(15),
  RATE_LIMIT_PER_5MIN: z.coerce.number().int().min(10).default(600),
  STATS_LONG_MONTHS: z.coerce.number().int().min(1).default(6),
  // Token dla /api/v1/metrics (Prometheus). Puste = endpoint wyłączony.
  METRICS_TOKEN: z.string().min(16).optional(),
});

export type Config = ReturnType<typeof loadConfig>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env) {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Nieprawidłowa konfiguracja: ${msg}`);
  }
  const c = parsed.data;
  const isProd = c.NODE_ENV === "production";
  return {
    env: c.NODE_ENV,
    isProd,
    port: c.PORT,
    host: c.HOST,
    dbPoolMax: c.DB_POOL_MAX,
    databaseUrl: c.DATABASE_URL,
    migrationDatabaseUrl: c.MIGRATION_DATABASE_URL ?? c.DATABASE_URL,
    logLevel: c.LOG_LEVEL,
    sessionIdleMs: c.SESSION_IDLE_MINUTES * 60_000,
    sessionAbsoluteMs: c.SESSION_ABSOLUTE_HOURS * 3_600_000,
    cookieSecure: c.COOKIE_SECURE ?? isProd,
    // Liczba proxy musi być liczbą: Express traktuje tekst "1" jako adres IP.
    trustProxy: c.TRUST_PROXY && /^\d+$/.test(c.TRUST_PROXY) ? Number(c.TRUST_PROXY) : c.TRUST_PROXY,
    mapHosts: c.MAP_HOSTS ? c.MAP_HOSTS.split(",").map((h) => h.trim()).filter(Boolean) : [...DEFAULT_MAP_HOSTS],
    corsOrigins: c.CORS_ORIGINS ? c.CORS_ORIGINS.split(",").map((h) => h.trim()) : [],
    // Domyślnie ../frontend/build (backend działa w katalogu backend/).
    frontendDir: path.resolve(c.FRONTEND_DIR || "../frontend/build"),
    // Pliki graficzne map: <mapsDir>/<nazwa zboru>/<numer>.jpg.
    mapsDir: path.resolve(c.MAPS_DIR || "../mapy"),
    loginMaxFailed: c.LOGIN_MAX_FAILED,
    loginLockMs: c.LOGIN_LOCK_MINUTES * 60_000,
    rateLimitPer5Min: c.RATE_LIMIT_PER_5MIN,
    statsLongMonths: c.STATS_LONG_MONTHS,
    metricsToken: c.METRICS_TOKEN,
  };
}
