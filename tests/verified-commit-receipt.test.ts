import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { describe, expect, it, onTestFinished } from "vite-plus/test";

import { isolatedGitEnv } from "./helpers/isolated-git-env.js";

const script = ".github/scripts/verified-commit-receipt.mjs";
const hook = resolve(".github/hooks/pre-push");

function fixture(duringVerify = "") {
  const root = mkdtempSync(join(tmpdir(), "verify-receipt-"));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const cwd = join(root, "repo");
  mkdirSync(cwd);
  const env = isolatedGitEnv();
  delete env.OPENCODE_QUOTA_FORCE_VERIFY;
  const pathKey = Object.keys(env).find((key) => key.toLowerCase() === "path") ?? "PATH";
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
  writeFileSync(join(cwd, ".gitignore"), "dist/\n.github/scripts/generated.mjs\n");
  git("add", ".");
  git("commit", "-qm", "fixture");
  const receipt = join(cwd, ".git/opencode-quota-verified.json");
  const head = git("rev-parse", "HEAD");
  const zero = "0".repeat(head.length);
  const update = (sha = head) => `refs/heads/main ${sha} refs/heads/main ${zero}\n`;

  // Keep the stand-ins outside both worktrees so they don't make a clean checkout dirty.
  writeFileSync(
    join(root, "pnpm"),
    `#!/bin/sh\n${duringVerify}\necho "pnpm $*"\nexit "$RESULT"\n`,
    {
      mode: 0o755,
    },
  );
  writeFileSync(
    join(root, "pnpm.cmd"),
    `@echo off\r\n${duringVerify}\r\necho pnpm %*\r\nexit /b %RESULT%\r\n`,
  );

  function verify(result = 0, directory = cwd) {
    const run = spawnSync(process.execPath, [script, "verify"], {
      cwd: directory,
      env: { ...env, RESULT: String(result) },
      encoding: "utf8",
    });
    expect(run.status, run.stderr).toBe(result);
    expect(run.stdout.trim()).toBe("pnpm run verify:full");
  }

  function push(input = update(), { force = "", directory = cwd } = {}) {
    const run = spawnSync("bash", ["-e", hook], {
      cwd: directory,
      input,
      env: { ...env, RESULT: "17", OPENCODE_QUOTA_FORCE_VERIFY: force },
      encoding: "utf8",
    });
    return [run.status, run.stdout.trim()];
  }

  return { cwd, git, receipt, head, zero, update, verify, push };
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
      "packageScripts",
      "scripts",
      "node",
      "platform",
      "arch",
    ]) {
      const fingerprint = { ...original.fingerprint, [key]: "different" };
      writeFileSync(receipt, JSON.stringify({ ...original, fingerprint }));
      expect(push(), key).toEqual(full);
    }
    writeFileSync(receipt, "{");
    expect(push()).toEqual(full);
  });
});
