import { spawn, execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { constants } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export const BUILD_STAGES = [
  [{ script: "clean-dist.mjs" }],
  [
    { executable: "tsc", args: [] },
    { executable: "tsc", args: ["-p", "src/rune"] },
  ],
  [
    [{ script: "prepare-tui-dist.mjs" }],
    [{ script: "copy-data.mjs" }, { script: "build-jsonc.mjs" }, { script: "build-gui.mjs" }],
  ],
];

const typescriptPackage = require.resolve("typescript/package.json");
const typescriptManifest = JSON.parse(readFileSync(typescriptPackage, "utf8"));
const typescriptBin =
  typeof typescriptManifest.bin === "string" ? typescriptManifest.bin : typescriptManifest.bin.tsc;
if (!typescriptBin) throw new Error("TypeScript does not declare a tsc executable");
const tscPath = path.resolve(path.dirname(typescriptPackage), typescriptBin);
if (!existsSync(tscPath)) throw new Error(`TypeScript tsc executable not found: ${tscPath}`);
const tscHasNodeShebang = readFileSync(tscPath, "utf8").startsWith("#!/usr/bin/env node");

const controller = new AbortController();
const active = new Set();
let firstFailure;

class BuildFailure extends Error {
  constructor(message, exitCode = 1) {
    super(message);
    this.exitCode = exitCode;
  }
}

function signalExitCode(signal) {
  const number = constants.signals[signal];
  return typeof number === "number" ? 128 + number : 1;
}

function commandFor(step) {
  if (step.executable === "tsc") {
    const extension = path.extname(tscPath).toLowerCase();
    const viaNode =
      tscHasNodeShebang || extension === ".js" || extension === ".cjs" || extension === ".mjs";
    return {
      command: viaNode ? process.execPath : tscPath,
      args: viaNode ? [tscPath, ...step.args] : step.args,
    };
  }
  return { command: process.execPath, args: [path.join(rootDir, ".github/scripts", step.script)] };
}

function stopChild(entry) {
  if (entry.closed || !entry.child.pid) return;
  try {
    if (process.platform === "win32") {
      execFile("taskkill", ["/PID", String(entry.child.pid), "/T", "/F"], (error) => {
        if (error && !entry.child.killed) {
          try {
            entry.child.kill();
          } catch {}
        }
      });
    } else {
      try {
        process.kill(-entry.child.pid, "SIGTERM");
      } catch {
        try {
          entry.child.kill("SIGTERM");
        } catch {}
      }
    }
  } catch {
    try {
      entry.child.kill();
    } catch {}
  }
  entry.killTimer = setTimeout(() => {
    if (entry.closed) return;
    try {
      if (process.platform === "win32") {
        execFile("taskkill", ["/PID", String(entry.child.pid), "/T", "/F"]);
      } else {
        try {
          process.kill(-entry.child.pid, "SIGKILL");
        } catch {
          try {
            entry.child.kill("SIGKILL");
          } catch {}
        }
      }
    } catch {}
  }, 1000);
  entry.killTimer.unref();
}

function abortBuild(error) {
  if (!firstFailure) firstFailure = error;
  if (!controller.signal.aborted) controller.abort(error);
  for (const entry of active) stopChild(entry);
}

function settleActiveChildren() {
  return Promise.allSettled([...active].map((entry) => entry.closedPromise));
}

function run(step) {
  if (controller.signal.aborted)
    return Promise.reject(firstFailure ?? new BuildFailure("Build aborted"));
  const { command, args } = commandFor(step);
  return new Promise((resolve, reject) => {
    if (controller.signal.aborted) {
      reject(firstFailure ?? new BuildFailure("Build aborted"));
      return;
    }
    const child = spawn(command, args, {
      cwd: rootDir,
      detached: process.platform !== "win32",
      stdio: "inherit",
      windowsHide: true,
    });
    const entry = { child, closed: false, killTimer: undefined };
    let settleClosed;
    entry.closedPromise = new Promise((settled) => {
      settleClosed = settled;
    });
    const markClosed = () => {
      if (entry.closed) return;
      entry.closed = true;
      if (entry.killTimer) clearTimeout(entry.killTimer);
      active.delete(entry);
      settleClosed();
    };
    child.once("close", markClosed);
    active.add(entry);
    child.once("error", (error) => {
      markClosed();
      const failure = new BuildFailure(error.message);
      abortBuild(failure);
      reject(failure);
    });
    child.once("close", (code, signal) => {
      if (code === 0) {
        resolve();
        return;
      }
      const exitCode = typeof code === "number" ? code : signalExitCode(signal);
      const failure = new BuildFailure(
        `${command} failed with ${signal ? `signal ${signal}` : `exit code ${code}`}`,
        exitCode,
      );
      abortBuild(failure);
      reject(failure);
    });
  });
}

async function runLane(lane) {
  for (const step of lane) await run(step);
}

async function runStage(stage) {
  if (stage.length > 0 && Array.isArray(stage[0])) {
    const results = await Promise.allSettled(stage.map((lane) => runLane(lane)));
    const failure = results.find((result) => result.status === "rejected");
    if (failure) throw failure.reason;
    return;
  }
  await runLane(stage);
}

async function build() {
  for (const stage of BUILD_STAGES) {
    if (controller.signal.aborted) throw firstFailure ?? new BuildFailure("Build aborted");
    await runStage(stage);
  }
}

const isMain = import.meta.url === pathToFileURL(process.argv[1] ?? "").href;
if (isMain) {
  const handleSignal = async (signal) => {
    abortBuild(new BuildFailure(`Build interrupted by ${signal}`, signal === "SIGINT" ? 130 : 143));
    await settleActiveChildren();
    process.exitCode = firstFailure.exitCode;
  };
  process.once("SIGINT", () => void handleSignal("SIGINT"));
  process.once("SIGTERM", () => void handleSignal("SIGTERM"));
  try {
    await build();
  } catch (error) {
    abortBuild(error instanceof BuildFailure ? error : new BuildFailure(String(error)));
    await settleActiveChildren();
    process.exitCode = firstFailure?.exitCode ?? 1;
  }
}
