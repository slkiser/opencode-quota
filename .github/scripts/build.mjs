import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
// Resolve TypeScript's package entry first because TypeScript 7 exports no `bin/tsc` subpath.
const typescriptEntry = require.resolve("typescript");
const tsc = [
  path.resolve(path.dirname(typescriptEntry), "../bin/tsc"),
  path.resolve(path.dirname(typescriptEntry), "../bin/tsc.js"),
].find(existsSync);
if (!tsc) throw new Error("Could not locate TypeScript's tsc entrypoint");
const active = new Set();

function commandLabel(command, args) {
  return [command, ...args].join(" ");
}

function stopActiveChildren() {
  for (const child of active) {
    if (!child.killed) child.kill();
  }
}

function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: rootDir,
      stdio: "inherit",
      windowsHide: true,
    });
    active.add(child);

    child.once("error", (error) => {
      active.delete(child);
      reject(error);
    });
    child.once("exit", (code, signal) => {
      active.delete(child);
      if (code === 0) {
        resolve();
        return;
      }
      const detail = signal ? `signal ${signal}` : `exit code ${code}`;
      reject(new Error(`${commandLabel(command, args)} failed with ${detail}`));
    });
  });
}

async function runParallel(commands) {
  try {
    await Promise.all(commands.map((command) => command()));
  } catch (error) {
    stopActiveChildren();
    throw error;
  }
}

process.once("SIGINT", () => {
  stopActiveChildren();
  process.exit(130);
});
process.once("SIGTERM", () => {
  stopActiveChildren();
  process.exit(143);
});

try {
  await run(process.execPath, [path.join(rootDir, ".github/scripts/clean-dist.mjs")]);

  // Equivalent to `tsc -p src/rune`, kept as a direct Node child for Windows.
  await runParallel([
    () => run(process.execPath, [tsc]),
    () => run(process.execPath, [tsc, "-p", "src/rune"]),
  ]);

  await runParallel([
    () => run(process.execPath, [path.join(rootDir, ".github/scripts/prepare-tui-dist.mjs")]),
    async () => {
      await run(process.execPath, [path.join(rootDir, ".github/scripts/copy-data.mjs")]);
      await run(process.execPath, [path.join(rootDir, ".github/scripts/build-jsonc.mjs")]);
      await run(process.execPath, [path.join(rootDir, ".github/scripts/build-gui.mjs")]);
    },
  ]);
} catch (error) {
  stopActiveChildren();
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
