import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts", "src/smoke.ts"],
  format: ["esm"],
  platform: "node",
  target: "node18",
  outDir: "dist",
  sourcemap: true,
  clean: true,
  banner: {
    js: "#!/usr/bin/env node"
  }
});

