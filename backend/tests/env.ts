// Jedno źródło adresów bazy testowej (dla workerów i globalSetup).
const host = process.env.TEST_PG ?? "localhost:5440";
export const TEST_ENV = {
  NODE_ENV: "test",
  DATABASE_URL: process.env.TEST_DATABASE_URL ?? `postgres://fm_app:fm_app_dev@${host}/fieldmanager_test`,
  MIGRATION_DATABASE_URL:
    process.env.TEST_MIGRATION_DATABASE_URL ?? `postgres://fm_owner:fm_owner_dev@${host}/fieldmanager_test`,
  LOG_LEVEL: process.env.TEST_LOG_LEVEL ?? "silent",
  COOKIE_SECURE: "false",
};
