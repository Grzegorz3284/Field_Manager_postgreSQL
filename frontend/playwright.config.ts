// T8: testy E2E. Używa zainstalowanego Microsoft Edge (bez pobierania przeglądarek Playwright).
import { tmpdir } from "node:os";
import path from "node:path";
import { defineConfig, devices } from "@playwright/test";

const host = process.env.TEST_PG ?? "localhost:5440";
const db = "fieldmanager_e2e_test";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  timeout: 30_000,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: "http://localhost:5174",
    channel: process.env.PW_CHANNEL ?? "msedge",
    trace: "retain-on-failure",
    locale: "pl-PL",
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Edge"], channel: process.env.PW_CHANNEL ?? "msedge" } },
    { name: "mobile", use: { viewport: { width: 390, height: 844 }, isMobile: false, hasTouch: true }, grep: /@mobile/ },
  ],
  webServer: [
    {
      command: "node e2e/prepare.mjs && cd ../backend && node node_modules/tsx/dist/cli.mjs index.ts",
      url: "http://localhost:5100/api/v1/health",
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        NODE_ENV: "test",
        PORT: "5100",
        DATABASE_URL: `postgres://fm_app:fm_app_dev@${host}/${db}`,
        MIGRATION_DATABASE_URL: `postgres://fm_owner:fm_owner_dev@${host}/${db}`,
        LOG_LEVEL: "warn",
        COOKIE_SECURE: "false",
        MAPS_DIR: path.join(tmpdir(), "fm-mapy-e2e"),
      },
    },
    {
      command: "npm run dev",
      url: "http://localhost:5174",
      reuseExistingServer: false,
      timeout: 60_000,
      env: { WEB_PORT: "5174", API_PROXY_TARGET: "http://localhost:5100" },
    },
  ],
});
