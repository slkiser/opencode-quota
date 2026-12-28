import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { describe, expect, it, onTestFinished } from "vite-plus/test";

import { isolatedGitEnv } from "./helpers/isolated-git-env.js";

const script = ".github/scripts/verified-commit-receipt.mjs";
const hook = resolve(".github/hooks/pre-push");

function fixture(duringVerify = "") {
  const cwd = mkdtempSync(join(tmpdir(), "verify-receipt-"));
  onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));
  const env = isolatedGitEnv();
  delete env.OPENCODE_QUOTA_FORCE_VERIFY;
  env.PATH = cwd + delimiter + env.PATH;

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
  git("add", ".");
  git("commit", "-qm", "fixture");
  const receipt = join(cwd, ".git/opencode-quota-verified.json");
  const head = git("rev-parse", "HEAD");
  const zero = "0".repeat(head.length);
  const update = (sha = head) => `refs/heads/main ${sha} refs/heads/main ${zero}\n`;

  // The stand-ins expose the exact command and propagate failures through the real hook.
  for (const name of ["pnpm", "vmtest"]) {
    writeFileSync(
      join(cwd, name),
      `#!/bin/sh\n${duringVerify}\necho "${name} $*"\nexit "$RESULT"\n`,
      {
        mode: 0o755,
      },
    );
    writeFileSync(
      join(cwd, name + ".cmd"),
      `@echo off\r\n${duringVerify}\r\necho ${name} %*\r\nexit /b %RESULT%\r\n`,
    );
  }

  function verify(mode = "verify", result = 0) {
    const run = spawnSync(process.execPath, [script, mode], {
      cwd,
      env: { ...env, RESULT: String(result) },
      encoding: "utf8",
    });
    expect(run.status, run.stderr).toBe(result);
    expect(run.stdout.trim()).toBe(
      mode === "vm" ? "vmtest -- pnpm verify" : "pnpm run verify:full",
    );
  }

  function push(input = update(), force = "") {
    const run = spawnSync("bash", ["-e", hook], {
      cwd,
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
  it.each(["verify", "vm"])("only reuses a successful %s run on clean HEAD", (mode) => {
    const { verify, push } = fixture();
    expect(push()).toEqual(full);
    verify(mode);
    expect(push()).toEqual(hit);
    verify(mode, 9);
    expect(push()).toEqual(full);
  });

  it("rejects staged and unstaged changes and never records a dirty run", () => {
    const { cwd, git, verify, push } = fixture();
    verify();
    writeFileSync(join(cwd, "tracked"), "changed");
    git("add", "tracked");
    expect(push()).toEqual(full);
    git("reset", "-q", "HEAD", "tracked");
    expect(push()).toEqual(hit);
    writeFileSync(join(cwd, "pnpm-lock.yaml"), "updated");
    expect(push()).toEqual(full);
    verify();
    git("restore", "pnpm-lock.yaml");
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
    verify("vm");
    const next = git("rev-parse", "HEAD");
    expect(next).not.toBe(head);
    expect(push(update(next))).toEqual(full);
  });

  it("checks every pushed object, ignores deletions in a batch, and honors forced verification", () => {
    const { verify, push, update, head, zero } = fixture();
    verify();
    const other = update("1".repeat(head.length));
    expect(push(other)).toEqual(full);
    expect(push(update() + other)).toEqual(full);
    expect(push(update() + `(delete) ${zero} refs/heads/old ${head}\n`)).toEqual(hit);
    expect(push("")).toEqual(full);
    expect(push(update() + "malformed")).toEqual(full);
    expect(push(update(), "1")).toEqual(full);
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
