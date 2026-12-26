// Transforms every `.jsx` file emitted by `tsc` to `dist/**/*.js` with Babel (Solid's
// universal JSX for OpenTUI), then deletes the intermediate `.jsx` files. Finally writes
// `dist/tui.js`, the TUI entry in package.json, which re-exports `src/tui/index.tsx`.
// Desktop sources are type-checked separately and never compiled for the terminal.
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import babel from "@babel/core";
import solidPreset from "babel-preset-solid";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const distDir = path.join(rootDir, "dist");
let transformedJsxCount = 0;

for (const file of await fs.readdir(distDir, { recursive: true })) {
  if (!file.endsWith(".jsx")) continue;
  const sourcePath = path.join(distDir, file);
  const transformed = await babel.transformFileAsync(sourcePath, {
    configFile: false,
    babelrc: false,
    presets: [[solidPreset, { moduleName: "@opentui/solid", generate: "universal" }]],
  });
  if (!transformed?.code) {
    throw new Error(`Babel transform returned empty output for ${sourcePath}`);
  }
  await fs.writeFile(sourcePath.replace(/\.jsx$/, ".js"), `${transformed.code}\n`);
  await fs.rm(sourcePath);
  await fs.rm(`${sourcePath}.map`, { force: true });
  transformedJsxCount += 1;
}

if (transformedJsxCount === 0) {
  throw new Error(
    "No .jsx files were found and transformed in dist. Check that tsc is still emitting JSX files.",
  );
}

const reexport = `export { default } from "./tui/index.js";\n`;
await fs.writeFile(path.join(distDir, "tui.js"), reexport);
await fs.writeFile(path.join(distDir, "tui.d.ts"), reexport);
