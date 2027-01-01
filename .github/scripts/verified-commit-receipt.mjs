import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  accessSync,
  constants,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { delimiter, join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";

const ttl = 24 * 60 * 60 * 1000;

function git(...args) {
  return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function receiptPath() {
  return join(git("rev-parse", "--absolute-git-dir"), "opencode-quota-verified.json");
}

function sha256(data) {
  return createHash("sha256").update(data).digest("hex");
}

function realFile(filePath) {
  const resolved = realpathSync(filePath);
  if (!statSync(resolved).isFile()) throw new Error(`Expected regular file: ${filePath}`);
  return { path: resolved, hash: sha256(readFileSync(resolved)) };
}

function resolveExecutableInDirs(dirs, command) {
  const isWin = process.platform === "win32";
  let names = [command];
  if (isWin) {
    const exts = (process.env.PATHEXT || ".com;.exe;.bat;.cmd")
      .split(";")
      .map((ext) => ext.trim().toLowerCase())
      .filter(Boolean);
    names = (exts.length > 0 ? exts : [".com", ".exe", ".bat", ".cmd"]).map(
      (ext) => `${command}${ext.startsWith(".") ? ext : `.${ext}`}`,
    );
  }

  for (const dir of dirs) {
    for (const name of names) {
      const candidate = resolve(dir, name);
      try {
        accessSync(candidate, isWin ? constants.F_OK : constants.X_OK);
        if (statSync(candidate).isFile()) return candidate;
      } catch {
        // Keep searching candidate directories.
      }
    }
  }
  throw new Error(`Could not resolve ${command} executable`);
}

function findPnpmExecutable() {
  const rawPath = process.env.PATH;
  if (process.platform === "win32") {
    const pathDirs = (rawPath ?? "")
      .split(delimiter)
      .map((dir) => dir.trim().replace(/^"|"$/g, ""))
      .filter(Boolean);
    return resolveExecutableInDirs([".", ...pathDirs], "pnpm");
  }
  if (rawPath === undefined) throw new Error("PATH is unset");
  const dirs = rawPath.split(delimiter).map((dir) => dir || ".");
  return resolveExecutableInDirs(dirs, "pnpm");
}

function pnpmVersion(executable) {
  const isWinCmd = process.platform === "win32" && /\.(?:cmd|bat)$/iu.test(executable);
  const result = isWinCmd
    ? spawnSync(
        process.env.ComSpec || "cmd.exe",
        ["/d", "/s", "/c", `""${executable}" --version"`],
        {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "pipe"],
          windowsVerbatimArguments: true,
        },
      )
    : spawnSync(executable, ["--version"], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
  if (result.error || result.status !== 0) {
    throw result.error ?? new Error(`pnpm --version failed with status ${result.status}`);
  }
  const version = result.stdout.trim();
  if (!version) throw new Error("pnpm --version returned empty output");
  return version;
}

function pnpmFingerprint() {
  const executable = findPnpmExecutable();
  const { path, hash } = realFile(executable);
  return { path, hash, version: pnpmVersion(executable) };
}

function scriptsHash() {
  const files = readdirSync(".github/scripts", { recursive: true, withFileTypes: true })
    .filter((entry) => !entry.isDirectory())
    .map((entry) => {
      if (!entry.isFile()) throw new Error("Unexpected script file type");
      return join(entry.parentPath, entry.name);
    })
    .sort();
  return sha256(JSON.stringify(files.map((file) => [file, sha256(readFileSync(file))])));
}

function cleanFingerprint() {
  if (git("status", "--porcelain")) return;
  const [commit, tree] = git("rev-parse", "HEAD", "HEAD^{tree}").split("\n");
  const modules = realFile("node_modules/.modules.yaml");
  const vp = realFile(resolveExecutableInDirs([join("node_modules", ".bin")], "vp"));
  const pnpm = pnpmFingerprint();
  return {
    commit,
    tree,
    lockfile: sha256(readFileSync("pnpm-lock.yaml")),
    modulesState: modules.hash,
    vpBinPath: vp.path,
    vpBinHash: vp.hash,
    pnpmPath: pnpm.path,
    pnpmHash: pnpm.hash,
    pnpmVersion: pnpm.version,
    packageScripts: sha256(
      JSON.stringify(JSON.parse(readFileSync("package.json", "utf8")).scripts),
    ),
    scripts: scriptsHash(),
    node: process.version,
    nodeOptions: process.env.NODE_OPTIONS ?? null,
    platform: process.platform,
    arch: process.arch,
  };
}

function pushesOnlyHead(input, commit) {
  const zero = "0".repeat(commit.length);
  let sawHead = false;
  for (const line of input.trim().split(/\r?\n/)) {
    const fields = line.split(/\s+/);
    if (fields.length !== 4) return false;
    const [local, sha, remote, old] = fields;
    if (!remote.startsWith("refs/") || old.length !== commit.length || !/^[a-f0-9]+$/.test(old))
      return false;
    if (local === "(delete)" && sha === zero) continue;
    if (local === "(delete)" || sha !== commit) return false;
    sawHead = true;
  }
  return sawHead;
}

function verifiedPush() {
  const input = readFileSync(0, "utf8");
  const force = process.env.OPENCODE_QUOTA_FORCE_VERIFY;
  if (force && !/^(?:0|false)$/iu.test(force)) return false;
  const fingerprint = cleanFingerprint();
  if (!fingerprint || !pushesOnlyHead(input, fingerprint.commit)) return false;
  const receipt = JSON.parse(readFileSync(receiptPath(), "utf8"));
  const age = Date.now() - receipt.timestamp;
  return (
    Number.isSafeInteger(receipt.timestamp) &&
    age >= 0 &&
    age < ttl &&
    isDeepStrictEqual(receipt.fingerprint, fingerprint)
  );
}

// Cache failures must never replace the gate or turn a successful gate into a failure.
function verify(command) {
  let before;
  try {
    rmSync(receiptPath(), { force: true });
    before = cleanFingerprint();
  } catch {
    console.warn("Verification receipt unavailable.");
  }

  const result = spawnSync(command, { shell: true, stdio: "inherit" });
  if (result.status !== 0) {
    process.exitCode = result.status ?? 1;
    return;
  }
  if (!before) return;
  try {
    if (!isDeepStrictEqual(before, cleanFingerprint())) return;
    const path = receiptPath();
    const temporary = `${path}.${process.pid}.tmp`;
    writeFileSync(temporary, JSON.stringify({ fingerprint: before, timestamp: Date.now() }), {
      mode: 0o600,
    });
    renameSync(temporary, path);
  } catch {
    console.warn("Could not record verification receipt.");
  }
}

switch (process.argv[2]) {
  case "verify":
    verify("pnpm run verify:full");
    break;
  case "pre-push":
    process.exitCode = 1;
    try {
      if (verifiedPush()) {
        console.log("Verified commit receipt matched. Skipping pnpm verify.");
        process.exitCode = 0;
      }
    } catch {
      // Missing or unreadable state falls through to pnpm verify in the hook.
    }
    break;
  default:
    throw new Error("Expected verify or pre-push");
}
