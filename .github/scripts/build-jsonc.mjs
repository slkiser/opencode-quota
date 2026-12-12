// Replace tsc's re-export with one self-contained ES module for local installs.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite-plus";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const license = await readFile(new URL(import.meta.resolve("jsonc-parser/LICENSE.md")), "utf8");

await build({
  configFile: false,
  root: rootDir,
  logLevel: "warn",
  build: {
    lib: { entry: "src/lib/jsonc.ts", formats: ["es"], fileName: () => "jsonc.js" },
    outDir: "dist/lib",
    emptyOutDir: false,
    sourcemap: true,
    rollupOptions: { output: { banner: `/*! jsonc-parser\n${license}\n*/` } },
  },
});
