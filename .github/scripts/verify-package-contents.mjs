import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "../..");
const manifestPath = process.argv[2];

function parsePackManifest(raw) {
  const jsonStart = Math.min(
    ...["{", "["].map((token) => {
      const index = raw.indexOf(token);
      return index === -1 ? Number.POSITIVE_INFINITY : index;
    }),
  );

  if (!Number.isFinite(jsonStart)) throw new Error("pnpm pack did not return JSON.");
  const parsed = JSON.parse(raw.slice(jsonStart));
  const manifest = Array.isArray(parsed) ? parsed[0] : parsed;

  if (!manifest || !Array.isArray(manifest.files)) {
    throw new Error("pnpm pack JSON is missing its files list.");
  }

  return manifest;
}

let rawManifest;
if (manifestPath) {
  rawManifest = await readFile(path.resolve(repoRoot, manifestPath), "utf8");
} else {
  const pnpmCliPath = process.env.npm_execpath;
  if (!pnpmCliPath) {
    throw new Error("pnpm CLI path is unavailable; run this script through pnpm.");
  }
  const args = ["--config.ignore-scripts=true", "pack", "--json", "--dry-run"];
  const isJavaScript = /\.(?:c?js|mjs)$/u.test(pnpmCliPath);
  const result = spawnSync(
    isJavaScript ? process.execPath : pnpmCliPath,
    isJavaScript ? [pnpmCliPath, ...args] : args,
    {
      cwd: repoRoot,
      encoding: "utf8",
    },
  );

  if (result.error) throw result.error;
  if (result.status !== 0) {
    if (result.stdout) process.stdout.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);
    process.exit(result.status ?? 1);
  }
  rawManifest = result.stdout;
}

const manifest = parsePackManifest(rawManifest);
const files = manifest.files.map((entry) => entry.path).sort();
const allowedRootFiles = new Set(["LICENSE", "README.md", "package.json"]);
const unexpected = files.filter(
  (file) =>
    !allowedRootFiles.has(file) &&
    !file.startsWith("dist/") &&
    !file.startsWith("gui-experimental/"),
);

if (unexpected.length > 0) {
  console.error("npm package contains files outside the strict allowlist:");
  for (const file of unexpected) console.error(`- ${file}`);
  process.exit(1);
}

const packageJson = JSON.parse(await readFile(path.join(repoRoot, "package.json"), "utf8"));
const requiredFiles = new Set([
  "LICENSE",
  "README.md",
  "package.json",
  "dist/data/modelsdev-pricing.min.json",
]);

function addManifestPath(value) {
  if (typeof value === "string" && value.startsWith("./dist/")) {
    requiredFiles.add(value.slice(2));
  }
  if (typeof value === "string" && value.startsWith("./gui-experimental/")) {
    requiredFiles.add(value.slice(2));
  }
}

addManifestPath(packageJson.main);
addManifestPath(packageJson.types);
for (const value of Object.values(packageJson.bin ?? {})) addManifestPath(value);
for (const target of Object.values(packageJson.exports ?? {})) {
  if (typeof target === "string") {
    addManifestPath(target);
    continue;
  }
  for (const value of Object.values(target ?? {})) addManifestPath(value);
}

const missing = [...requiredFiles].filter((file) => !files.includes(file)).sort();
if (missing.length > 0) {
  console.error("npm package is missing required release output:");
  for (const file of missing) console.error(`- ${file}`);
  process.exit(1);
}

// The Desktop GUI is a PsychoScript plugin folder (OpenCode 2.6+): `./gui-experimental` must
// resolve to the folder's `plugin.toml` manifest, which names its window half (`init.js`).
// The app compiles that source itself; the old `.cjs` bundle is no longer the export.
const guiExport = packageJson.exports?.["./gui-experimental"];
if (guiExport !== "./gui-experimental/plugin.toml") {
  console.error(`package.json ./gui-experimental must be ./gui-experimental/plugin.toml.`);
  process.exit(1);
}
for (const required of [
  "gui-experimental/plugin.toml",
  "gui-experimental/init.js",
  "gui-experimental/gui-model.js",
  "gui-experimental/locales/en.json",
]) {
  if (!files.includes(required)) {
    console.error(`npm package is missing the Desktop GUI file: ${required}`);
    process.exit(1);
  }
}

const distCount = files.filter((file) => file.startsWith("dist/")).length;
console.log(
  `npm contents verified: ${files.length} files (${distCount} dist files plus package.json, README.md, and LICENSE).`,
);
