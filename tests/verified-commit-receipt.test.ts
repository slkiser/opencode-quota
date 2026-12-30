import { execFileSync, spawnSync } from "node:child_process";
import {
  accessSync,
  constants,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { describe, expect, it, onTestFinished } from "vite-plus/test";

import { isolatedGitEnv } from "./helpers/isolated-git-env.js";

const script = ".github/scripts/verified-commit-receipt.mjs";
const hook = resolve(".github/hooks/pre-push");
const vpBinName = process.platform === "win32" ? "vp.cmd" : "vp";

function writePnpmShims(directory: string, duringVerify = "", comment = "") {
  mkdirSync(directory, { recursive: true });
  const shComment = comment ? `# ${comment}\n` : "";
  const cmdComment = comment ? `rem ${comment}\r\n` : "";
  writeFileSync(
    join(directory, "pnpm"),
    `#!/bin/sh\n${shComment}if [ "$1" = "--version" ] && [ "$#" -eq 1 ]; then\n  if [ -n "$PNPM_VERSION_EXIT" ]; then\n    exit "$PNPM_VERSION_EXIT"\n  fi\n  if [ -z "$PNPM_VERSION_EMPTY" ]; then\n    printf '%s\\n' "\${PNPM_VERSION:-11.29.1}"\n  fi\n  exit 0\nfi\n${duringVerify}\necho "pnpm $*"\nexit "$RESULT"\n`,
    {
      mode: 0o755,
    },
  );
  writeFileSync(
    join(directory, "pnpm.cmd"),
    `@echo off\r\n${cmdComment}if "%~1"=="--version" if "%~2"=="" (\r\n  if defined PNPM_VERSION_EXIT exit /b %PNPM_VERSION_EXIT%\r\n  if not defined PNPM_VERSION_EMPTY (\r\n    if defined PNPM_VERSION (\r\n      echo %PNPM_VERSION%\r\n    ) else (\r\n      echo 11.29.1\r\n    )\r\n  )\r\n  exit /b 0\r\n)\r\n${duringVerify}\r\necho pnpm %*\r\nexit /b %RESULT%\r\n`,
  );
}

function installFixtureNodeModules(directory: string) {
  mkdirSync(join(directory, "node_modules/.bin"), { recursive: true });
  writeFileSync(join(directory, "node_modules/.modules.yaml"), "hoistedDependencies: {}\n");
  writeFileSync(join(directory, "node_modules/.bin/vp"), "#!/bin/sh\necho vp\n", { mode: 0o755 });
  writeFileSync(join(directory, "node_modules/.bin/vp.cmd"), "@echo off\r\necho vp\r\n");
}

function isExecutableFile(filePath: string): boolean {
  try {
    accessSync(filePath, process.platform === "win32" ? constants.F_OK : constants.X_OK);
    return statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function deleteEnvKey(env: NodeJS.ProcessEnv, key: string) {
  if (process.platform !== "win32") {
    delete env[key];
    return;
  }
  const lower = key.toLowerCase();
  for (const existing of Object.keys(env)) {
    if (existing.toLowerCase() === lower) delete env[existing];
  }
}

function mergeEnv(
  base: NodeJS.ProcessEnv,
  overrides: Record<string, string | undefined> = {},
): NodeJS.ProcessEnv {
  const merged: NodeJS.ProcessEnv = { ...base };
  for (const [key, value] of Object.entries(overrides)) {
    deleteEnvKey(merged, key);
    if (value !== undefined) merged[key] = value;
  }
  return merged;
}

function fixture(duringVerify = "") {
  const root = mkdtempSync(join(tmpdir(), "verify-receipt-"));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const cwd = join(root, "repo");
  mkdirSync(cwd);
  const env = mergeEnv(isolatedGitEnv(), {
    OPENCODE_QUOTA_FORCE_VERIFY: undefined,
    NODE_OPTIONS: undefined,
    PNPM_VERSION: undefined,
    PNPM_VERSION_EXIT: undefined,
    PNPM_VERSION_EMPTY: undefined,
  });
  const pathKey =
    process.platform === "win32"
      ? (Object.keys(env).find((key) => key.toLowerCase() === "path") ?? "PATH")
      : "PATH";
  env[pathKey] = [root, env[pathKey]].filter(Boolean).join(delimiter);

  function git(...args: string[]) {
    return execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
  }
  git("init", "-q");
  git("config", "user.name", "Receipt Test");
  git("config", "user.email", "receipt@example.invalid");
  mkdirSync(join(cwd, ".github/scripts"), { recursive: true });
  copyFileSync(script, join(cwd, script));
  writeFileSync(join(cwd, "package.json"), JSON.stringify({ scripts: { verify: "fixture" } }));
  writeFileSync(join(cwd, "pnpm-lock.yaml"), "lockfile");
  writeFileSync(join(cwd, ".gitignore"), "dist/\nnode_modules/\n.github/scripts/generated.mjs\n");
  git("add", ".");
  git("commit", "-qm", "fixture");
  installFixtureNodeModules(cwd);
  const receipt = join(cwd, ".git/opencode-quota-verified.json");
  const head = git("rev-parse", "HEAD");
  const zero = "0".repeat(head.length);
  const update = (sha = head) => `refs/heads/main ${sha} refs/heads/main ${zero}\n`;

  // Keep the stand-ins outside both worktrees so they don't make a clean checkout dirty.
  writePnpmShims(root, duringVerify);

  function verify(result = 0, directory = cwd, extraEnv: Record<string, string | undefined> = {}) {
    const run = spawnSync(process.execPath, [script, "verify"], {
      cwd: directory,
      env: mergeEnv(env, { RESULT: String(result), ...extraEnv }),
      encoding: "utf8",
    });
    expect(run.status, run.stderr).toBe(result);
    expect(run.stdout.trim()).toBe("pnpm run verify:full");
  }

  function push(
    input = update(),
    {
      force = "",
      directory = cwd,
      extraEnv = {},
    }: { force?: string; directory?: string; extraEnv?: Record<string, string | undefined> } = {},
  ) {
    const run = spawnSync("bash", ["-e", hook], {
      cwd: directory,
      input,
      env: mergeEnv(env, { RESULT: "17", OPENCODE_QUOTA_FORCE_VERIFY: force, ...extraEnv }),
      encoding: "utf8",
    });
    return [run.status, run.stdout.trim()];
  }

  return { root, cwd, env, pathKey, git, receipt, head, zero, update, verify, push };
}

const hit = [0, "Verified commit receipt matched. Skipping pnpm verify."];
const full = [17, "pnpm verify"];

describe("verified commit receipt", () => {
  it("only reuses a successful verify run on clean HEAD", () => {
    const { verify, push } = fixture();
    expect(push()).toEqual(full);
    verify();
    expect(push()).toEqual(hit);
    verify(9);
    expect(push()).toEqual(full);
  });

  it("ignores build output but rejects non-ignored untracked files and staged changes", () => {
    const { cwd, git, verify, push } = fixture();
    verify();
    mkdirSync(join(cwd, "dist"));
    writeFileSync(join(cwd, "dist/output.js"), "generated");
    expect(push()).toEqual(hit);
    writeFileSync(join(cwd, "new.ts"), "untracked");
    expect(git("status", "--porcelain")).toContain("?? new.ts");
    expect(push()).toEqual(full);
    git("add", "new.ts");
    expect(push()).toEqual(full);
    git("reset", "-q", "HEAD", "new.ts");
    verify();
    rmSync(join(cwd, "new.ts"));
    expect(push()).toEqual(full);
  });

  it("rejects unstaged changes and never records a dirty run", () => {
    const { cwd, git, verify, push } = fixture();
    verify();
    writeFileSync(join(cwd, "pnpm-lock.yaml"), "updated");
    expect(push()).toEqual(full);
    verify();
    git("restore", "pnpm-lock.yaml");
    expect(push()).toEqual(full);
  });

  it("isolates receipts between linked worktrees at the same commit", () => {
    const { cwd, git, verify, push, update } = fixture();
    const directory = join(cwd, "..", "linked");
    git("worktree", "add", "-q", "--detach", directory, "HEAD");
    installFixtureNodeModules(directory);
    verify();
    expect(push()).toEqual(hit);
    expect(push(update(), { directory })).toEqual(full);
    verify(0, directory);
    verify(9);
    expect(push()).toEqual(full);
    expect(push(update(), { directory })).toEqual(hit);
  });

  it("rehashes script contents even when Git reports a clean checkout", () => {
    const { cwd, git, verify, push } = fixture();
    const generated = join(cwd, ".github/scripts/generated.mjs");
    writeFileSync(generated, "export default 1;");
    verify();
    expect(push()).toEqual(hit);
    writeFileSync(generated, "export default 2;");
    expect(git("status", "--porcelain")).toBe("");
    expect(push()).toEqual(full);
  });

  it("rejects a new commit even with the same tree", () => {
    const { git, verify, push, update } = fixture();
    verify();
    git("commit", "--allow-empty", "-qm", "same tree");
    expect(push(update(git("rev-parse", "HEAD")))).toEqual(full);
  });

  it("does not certify a commit made while verification was running", () => {
    const { git, head, verify, push, update } = fixture("git commit --allow-empty -qm moved");
    verify();
    const next = git("rev-parse", "HEAD");
    expect(next).not.toBe(head);
    expect(push(update(next))).toEqual(full);
  });

  it("checks every pushed object, ignores deletions in a batch, and rejects malformed input", () => {
    const { verify, push, update, head, zero } = fixture();
    verify();
    const other = update("1".repeat(head.length));
    expect(push(other)).toEqual(full);
    expect(push(update() + other)).toEqual(full);
    expect(push(update() + `(delete) ${zero} refs/heads/old ${head}\n`)).toEqual(hit);
    expect(push("")).toEqual(full);
    expect(push(update() + "malformed")).toEqual(full);
  });

  it("treats zero and false as unset and other non-empty force flags as enabled", () => {
    const { verify, push, update } = fixture();
    verify();
    for (const force of ["0", "false", "FaLsE"]) expect(push(update(), { force })).toEqual(hit);
    for (const force of ["1", "yes"]) expect(push(update(), { force })).toEqual(full);
  });

  it("rejects corrupt, expired, future and mismatched receipts", () => {
    const { verify, receipt, push } = fixture();
    verify();
    const original = JSON.parse(readFileSync(receipt, "utf8"));
    for (const timestamp of [Date.now() - 86_400_000, Date.now() + 86_400_000]) {
      writeFileSync(receipt, JSON.stringify({ ...original, timestamp }));
      expect(push()).toEqual(full);
    }
    for (const key of [
      "tree",
      "lockfile",
      "modulesState",
      "vpBinPath",
      "vpBinHash",
      "pnpmPath",
      "pnpmHash",
      "pnpmVersion",
      "packageScripts",
      "scripts",
      "node",
      "nodeOptions",
      "platform",
      "arch",
    ]) {
      expect(Object.hasOwn(original.fingerprint, key), key).toBe(true);
      const fingerprint = { ...original.fingerprint, [key]: "different" };
      writeFileSync(receipt, JSON.stringify({ ...original, fingerprint }));
      expect(push(), key).toEqual(full);
    }
    writeFileSync(receipt, "{");
    expect(push()).toEqual(full);
  });

  it("misses an existing receipt when NODE_OPTIONS changes or toggles between unset and set", () => {
    const { verify, push, update } = fixture();
    verify();
    expect(push()).toEqual(hit);
    expect(push(update(), { extraEnv: { NODE_OPTIONS: "" } })).toEqual(full);
    expect(push(update(), { extraEnv: { NODE_OPTIONS: "--title=first" } })).toEqual(full);

    verify(0, undefined, { NODE_OPTIONS: "--title=first" });
    expect(push(update(), { extraEnv: { NODE_OPTIONS: "--title=first" } })).toEqual(hit);
    expect(push(update(), { extraEnv: { NODE_OPTIONS: "--title=second" } })).toEqual(full);
    expect(push()).toEqual(full);
  });

  it("misses an existing receipt when node_modules/.modules.yaml changes", () => {
    const { cwd, git, verify, push } = fixture();
    verify();
    expect(push()).toEqual(hit);
    writeFileSync(
      join(cwd, "node_modules/.modules.yaml"),
      "hoistedDependencies:\n  changed: true\n",
    );
    expect(git("status", "--porcelain")).toBe("");
    expect(push()).toEqual(full);
  });

  it("misses an existing receipt when node_modules/.bin/vp content changes", () => {
    const { cwd, git, verify, push } = fixture();
    verify();
    expect(push()).toEqual(hit);
    writeFileSync(
      join(cwd, "node_modules/.bin", vpBinName),
      process.platform === "win32" ? "@echo off\r\necho vp2\r\n" : "#!/bin/sh\necho vp2\n",
      { mode: 0o755 },
    );
    expect(git("status", "--porcelain")).toBe("");
    expect(push()).toEqual(full);
  });

  it.runIf(process.platform !== "win32")(
    "misses an existing receipt when node_modules/.bin/vp symlink realpath changes",
    () => {
      const { cwd, verify, push } = fixture();
      const targetA = join(cwd, "node_modules/vp-a/cli.js");
      const targetB = join(cwd, "node_modules/vp-b/cli.js");
      mkdirSync(join(cwd, "node_modules/vp-a"), { recursive: true });
      mkdirSync(join(cwd, "node_modules/vp-b"), { recursive: true });
      writeFileSync(targetA, "#!/bin/sh\necho vp\n", { mode: 0o755 });
      writeFileSync(targetB, "#!/bin/sh\necho vp\n", { mode: 0o755 });

      const binPath = join(cwd, "node_modules/.bin/vp");
      rmSync(binPath);
      symlinkSync("../vp-a/cli.js", binPath);
      verify();
      expect(push()).toEqual(hit);

      rmSync(binPath);
      symlinkSync("../vp-b/cli.js", binPath);
      expect(push()).toEqual(full);
    },
  );

  it("misses an existing receipt when pnpm executable, content, or version changes", () => {
    const { root, env, pathKey, verify, push, update } = fixture();
    verify();
    expect(push()).toEqual(hit);

    // Non-executable decoy earlier in PATH is skipped on POSIX.
    if (process.platform !== "win32") {
      const decoyBin = join(root, "decoy-bin");
      mkdirSync(decoyBin, { recursive: true });
      writeFileSync(join(decoyBin, "pnpm"), "#!/bin/sh\necho decoy\n", { mode: 0o644 });
      expect(
        push(update(), { extraEnv: { [pathKey]: [decoyBin, env[pathKey]].join(delimiter) } }),
      ).toEqual(hit);
    }

    // Different pnpm executable path with identical content and version.
    const altBin = join(root, "alt-bin");
    writePnpmShims(altBin);
    expect(
      push(update(), { extraEnv: { [pathKey]: [altBin, env[pathKey]].join(delimiter) } }),
    ).toEqual(full);

    // Same pnpm executable path and content, different reported version.
    expect(push(update(), { extraEnv: { PNPM_VERSION: "11.30.0" } })).toEqual(full);

    // Same pnpm executable path and version, modified content.
    writePnpmShims(root, "", "modified shim");
    expect(push()).toEqual(full);
  });

  it("resolves CWD pnpm precedence on POSIX empty PATH segments and Windows", () => {
    const { cwd, env, pathKey, git, receipt, verify, push, update } = fixture();
    verify();
    expect(push()).toEqual(hit);

    writeFileSync(join(cwd, ".git/info/exclude"), "\npnpm\npnpm.cmd\n", { flag: "a" });
    writePnpmShims(cwd, "", "cwd shim");
    expect(git("status", "--porcelain")).toBe("");

    if (process.platform === "win32") {
      // cmd.exe searches "." before PATH unconditionally.
      expect(push()).toEqual(full);
      verify();
      expect(JSON.parse(readFileSync(receipt, "utf8")).fingerprint.pnpmPath.toLowerCase()).toBe(
        realpathSync(join(cwd, "pnpm.cmd")).toLowerCase(),
      );
      expect(push()).toEqual(hit);
    } else {
      // Without an empty PATH segment, "." is not searched on POSIX.
      expect(push()).toEqual(hit);

      // Leading empty PATH segment resolves "." before the rest of PATH.
      const leadingEmptyPath = { [pathKey]: `:${env[pathKey]}` };
      expect(push(update(), { extraEnv: leadingEmptyPath })).toEqual(full);

      verify(0, cwd, leadingEmptyPath);
      expect(JSON.parse(readFileSync(receipt, "utf8")).fingerprint.pnpmPath).toBe(
        realpathSync(join(cwd, "pnpm")),
      );
      expect(push(update(), { extraEnv: leadingEmptyPath })).toEqual(hit);
      expect(push()).toEqual(full);
    }
  });

  it("fails closed when installed node_modules state or pnpm is missing or failing", () => {
    const { root, cwd, env, pathKey, receipt, verify, push, update } = fixture();

    // Missing node_modules/.modules.yaml
    verify();
    expect(push()).toEqual(hit);
    rmSync(join(cwd, "node_modules/.modules.yaml"));
    expect(push()).toEqual(full);
    verify();
    expect(existsSync(receipt)).toBe(false);
    expect(push()).toEqual(full);

    // Directory instead of regular file for node_modules/.modules.yaml
    mkdirSync(join(cwd, "node_modules/.modules.yaml"));
    verify();
    expect(existsSync(receipt)).toBe(false);
    expect(push()).toEqual(full);
    rmSync(join(cwd, "node_modules/.modules.yaml"), { recursive: true });
    installFixtureNodeModules(cwd);

    // Missing node_modules/.bin/vp
    verify();
    expect(push()).toEqual(hit);
    rmSync(join(cwd, "node_modules/.bin/vp"));
    rmSync(join(cwd, "node_modules/.bin/vp.cmd"));
    expect(push()).toEqual(full);
    verify();
    expect(existsSync(receipt)).toBe(false);
    expect(push()).toEqual(full);
    installFixtureNodeModules(cwd);

    // Failing pnpm --version
    verify();
    expect(push()).toEqual(hit);
    expect(push(update(), { extraEnv: { PNPM_VERSION_EXIT: "1" } })).toEqual(full);
    verify(0, cwd, { PNPM_VERSION_EXIT: "1" });
    expect(existsSync(receipt)).toBe(false);

    // Empty pnpm --version output
    verify();
    expect(push()).toEqual(hit);
    expect(push(update(), { extraEnv: { PNPM_VERSION_EMPTY: "1" } })).toEqual(full);
    verify(0, cwd, { PNPM_VERSION_EMPTY: "1" });
    expect(existsSync(receipt)).toBe(false);

    // Missing pnpm on PATH
    verify();
    expect(existsSync(receipt)).toBe(true);
    const isWin = process.platform === "win32";
    let noPnpmPath: string;
    if (isWin) {
      const pathExtKey = Object.keys(env).find((key) => key.toLowerCase() === "pathext");
      const rawExts = (pathExtKey ? env[pathExtKey] : undefined) || ".COM;.EXE;.BAT;.CMD";
      const parsedExts = rawExts
        .split(";")
        .map((ext) => ext.trim())
        .filter(Boolean);
      const exts = (parsedExts.length > 0 ? parsedExts : [".COM", ".EXE", ".BAT", ".CMD"]).map(
        (ext) => (ext.startsWith(".") ? ext : `.${ext}`),
      );
      const hasPnpm = (dir: string) =>
        exts.some((ext) => isExecutableFile(join(dir, `pnpm${ext}`)));
      const filteredDirs = (env[pathKey] ?? "")
        .split(delimiter)
        .map((entry) => entry.trim().replace(/^"|"$/g, ""))
        .filter((dir) => Boolean(dir) && !hasPnpm(dir));
      expect(filteredDirs.some((dir) => isExecutableFile(join(dir, "git.exe")))).toBe(true);
      expect(hasPnpm(cwd)).toBe(false);
      expect(filteredDirs.some((dir) => hasPnpm(dir))).toBe(false);
      noPnpmPath = filteredDirs.join(delimiter);
    } else {
      const gitOnlyDir = join(root, "git-only-bin");
      mkdirSync(gitOnlyDir, { recursive: true });
      let gitBin: string | undefined;
      for (const entry of (env[pathKey] ?? "").split(delimiter)) {
        const candidate = resolve(entry || ".", "git");
        if (isExecutableFile(candidate)) {
          gitBin = candidate;
          break;
        }
      }
      expect(gitBin).toBeDefined();
      writeFileSync(join(gitOnlyDir, "git"), `#!/bin/sh\nexec "${gitBin}" "$@"\n`, { mode: 0o755 });
      noPnpmPath = gitOnlyDir;
    }
    const noPnpmEnv = mergeEnv(env, { [pathKey]: noPnpmPath });
    expect(spawnSync("git", ["rev-parse", "--git-dir"], { cwd, env: noPnpmEnv }).status).toBe(0);
    const prePushMiss = spawnSync(process.execPath, [script, "pre-push"], {
      cwd,
      input: update(),
      env: noPnpmEnv,
      encoding: "utf8",
    });
    expect(prePushMiss.status).toBe(1);
    expect(prePushMiss.stdout.trim()).toBe("");
    const verifyNoPnpm = spawnSync(process.execPath, [script, "verify"], {
      cwd,
      env: noPnpmEnv,
      encoding: "utf8",
    });
    expect(verifyNoPnpm.status).not.toBe(0);
    expect(existsSync(receipt)).toBe(false);
  });
});
