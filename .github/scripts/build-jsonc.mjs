// Replace tsc's re-export with one self-contained ES module for local installs.
import { readFile, writeFile } from "node:fs/promises";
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
const parserTypes = await readFile(
  new URL(import.meta.resolve("jsonc-parser/lib/umd/main.d.ts")),
  "utf8",
);
const moduleReference =
  /\b(?:import\s+(?:(?:type\s+)?[^;"']*?\s+from\s+)?|export\s+[^;"']*?\s+from\s+)["'][^"']+["']/;
if (moduleReference.test(parserTypes)) {
  throw new Error(
    "jsonc-parser main.d.ts contains an import or export module reference; update the jsonc type bundling before writing dist/lib/jsonc-types.d.ts",
  );
}
await writeFile(path.join(rootDir, "dist/lib/jsonc-types.d.ts"), parserTypes);

let replacements = 0;
const rewritten = types.replace(/(['"])jsonc-parser\1/g, () => {
  replacements += 1;
  return '"./jsonc-types.js"';
});
if (replacements === 0 || /(['"])jsonc-parser\1/.test(rewritten)) {
  throw new Error("dist/lib/jsonc.d.ts did not rewrite every jsonc-parser module specifier");
}
await writeFile(declaration, rewritten);
