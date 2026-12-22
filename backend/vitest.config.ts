import { defineConfig } from "vitest/config";
import { TEST_ENV } from "./tests/env.ts";

export default defineConfig({
  test: {
    globalSetup: ["./tests/globalSetup.ts"],
    testTimeout: 60_000,
    hookTimeout: 120_000,
    fileParallelism: false,
    env: TEST_ENV,
  },
});
