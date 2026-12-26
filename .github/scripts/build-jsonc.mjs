// Replace tsc's re-export with one self-contained ES module for local installs.
import { copyFile, readFile, writeFile } from "node:fs/promises";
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

// Keep tsc's narrow re-export, resolving it against the bundled parser's own types.
const declaration = path.join(rootDir, "dist/lib/jsonc.d.ts");
const types = await readFile(declaration, "utf8");
await copyFile(
  new URL(import.meta.resolve("jsonc-parser/lib/umd/main.d.ts")),
  path.join(rootDir, "dist/lib/jsonc-types.d.ts"),
);
await writeFile(declaration, types.replace('"jsonc-parser"', '"./jsonc-types.js"'));
