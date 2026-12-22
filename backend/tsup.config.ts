import { defineConfig } from "tsup";

export default defineConfig({
  entry: { index: "index.ts", "scripts/cli": "scripts/cli.ts" },
  format: ["esm"],
  target: "node22",
  platform: "node",
  clean: true,
  sourcemap: true,
});
