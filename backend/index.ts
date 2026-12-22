import { loadConfig } from "./config/env";
import { createDatabase } from "./config/db";
import { createLogger } from "./utils/logger";
import { createApp } from "./server";

const config = loadConfig();
const logger = createLogger(config.logLevel, config.env === "development");
const database = createDatabase(config.databaseUrl, config.dbPoolMax);
const { app, services } = createApp(database.db, config, logger);

const server = app.listen(config.port, config.host, () => {
  logger.info({ host: config.host, port: config.port, env: config.env }, "Field-Manager API started");
});

services.congregations.ensureMapFolders().catch((err) => logger.error({ err }, "map folders failed"));

// Sprzątanie wygasłych sesji i kluczy idempotencji co godzinę.
const cleanup = setInterval(() => {
  services.auth.cleanup().catch((err) => logger.error({ err }, "cleanup failed"));
}, 3_600_000);

async function shutdown(signal: string) {
  logger.info({ signal }, "Shutting down");
  clearInterval(cleanup);
  server.close();
  await database.close();
  process.exit(0);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
