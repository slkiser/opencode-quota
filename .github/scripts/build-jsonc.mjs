// Replace tsc's re-export with one self-contained ES module for local installs.
import { readFile } from "node:fs/promises";
import { build } from "vite-plus";

const license = await readFile(new URL(import.meta.resolve("jsonc-parser/LICENSE.md")), "utf8");

await build({
  configFile: false,
  logLevel: "warn",
  build: {
    lib: { entry: "src/lib/jsonc.ts", formats: ["es"], fileName: () => "jsonc.js" },
    outDir: "dist/lib",
    emptyOutDir: false,
    sourcemap: true,
    rollupOptions: { output: { banner: `/*! jsonc-parser\n${license}\n*/` } },
  },
});
