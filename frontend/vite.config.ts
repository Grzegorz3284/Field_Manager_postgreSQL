import path from "node:path";
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  // Kod wspólny leży w backend/shared; zod zawsze z frontend/node_modules.
  resolve: {
    alias: { "@fm/shared": path.resolve(import.meta.dirname, "../backend/shared/index.ts") },
    dedupe: ["zod"],
  },
  build: { outDir: "build" },
  server: {
    port: Number(process.env.WEB_PORT ?? 5173),
    strictPort: true,
    proxy: { "/api": { target: process.env.API_PROXY_TARGET ?? "http://localhost:5000", changeOrigin: false } },
  },
  test: { include: ["src/**/*.test.{ts,tsx}"], environment: "jsdom", setupFiles: ["./src/setupTests.ts"] },
});
