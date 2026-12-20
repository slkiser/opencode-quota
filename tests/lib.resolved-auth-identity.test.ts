import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { chmod, mkdir, readdir, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { useOpencodeFolders } from "./helpers/opencode-folders.js";

const TEST_RUNTIME_ROOT = useOpencodeFolders().root;
const TEST_SYMLINK_TARGET = `${TEST_RUNTIME_ROOT}-symlink-target`;
const RESOLVED_AUTH_IDENTITY_PATTERN = /^rai1_[A-Za-z0-9_-]{43}$/u;
const POSIX_IDENTITY_STORAGE = process.platform !== "win32" && typeof process.getuid === "function";
const originalPlatform = Object.getOwnPropertyDescriptor(process, "platform");

const WINDOWS_USER = "S-1-5-21-1-2-3-1001";
const ADMINISTRATORS = "S-1-5-32-544";
const SAFE_ACL = {
  user: WINDOWS_USER,
  owner: WINDOWS_USER,
  protected: true,
  reparse: false,
  ancestorMask: 0,
  allow: [WINDOWS_USER, "S-1-5-18", ADMINISTRATORS],
};

function mockWindowsAcl(report: (kind: string) => object = () => SAFE_ACL) {
  Object.defineProperty(process, "platform", { configurable: true, value: "win32" });
  vi.stubEnv("SystemRoot", "C:\\Windows");
  const execute = vi.fn((_exe, _args, { env }, callback) => {
    const { QUOTA_ACL_KIND: kind, QUOTA_ACL_PATH: path } = env;
    const directory = kind === "directory" ? path : dirname(path);
    const end = vi.fn();
    queueMicrotask(() => {
      try {
        mkdirSync(directory, { recursive: true });
        const folder = report("directory");
        if (kind === "temporary") {
          writeFileSync(path, `v1:${randomBytes(32).toString("base64url")}\n`, { flag: "wx" });
        }
        const key = kind === "file" ? readFileSync(path, "utf8") : undefined;
        const file = kind === "directory" ? undefined : { key, ...report(kind) };
        callback(null, JSON.stringify({ directory: folder, file }), "");
      } catch (error) {
        callback(error, "", "sensitive subprocess error");
      }
    });
    return { stdin: { end } };
  });
  vi.doMock("node:child_process", () => ({ execFile: execute }));
  return execute;
}

function derive(module: typeof import("../src/lib/resolved-auth-identity.js")) {
  return module.deriveResolvedAuthIdentity({
    providerId: "anthropic",
    principal: { kind: "credential", value: "windows-secret" },
  });
}

describe("resolved-auth identity", () => {
  beforeEach(async () => {
    vi.resetModules();
    await Promise.all([
      rm(TEST_RUNTIME_ROOT, { recursive: true, force: true }),
      rm(TEST_SYMLINK_TARGET, { recursive: true, force: true }),
    ]);
  });

  afterEach(async () => {
    vi.doUnmock("node:child_process");
    vi.doUnmock("node:fs/promises");
    if (originalPlatform) Object.defineProperty(process, "platform", originalPlatform);
    vi.resetModules();
    await Promise.all([
      rm(TEST_RUNTIME_ROOT, { recursive: true, force: true }),
      rm(TEST_SYMLINK_TARGET, { recursive: true, force: true }),
    ]);
  });

  it.runIf(POSIX_IDENTITY_STORAGE)(
    "derives stable provider-scoped opaque identities without exposing principal material",
    async () => {
      const identity = await import("../src/lib/resolved-auth-identity.js");
      const first = await identity.deriveResolvedAuthIdentity({
        providerId: "zai",
        principal: { kind: "credential", value: "account-one-secret" },
      });
      const repeat = await identity.deriveResolvedAuthIdentity({
        providerId: "zai",
        principal: { kind: "credential", value: "account-one-secret" },
      });
      const changedAccount = await identity.deriveResolvedAuthIdentity({
        providerId: "zai",
        principal: { kind: "credential", value: "account-two-secret" },
      });
      const changedProvider = await identity.deriveResolvedAuthIdentity({
        providerId: "zhipu",
        principal: { kind: "credential", value: "account-one-secret" },
      });

      expect(first).toMatch(RESOLVED_AUTH_IDENTITY_PATTERN);
      expect(first).toBe(repeat);
      expect(changedAccount).not.toBe(first);
      expect(changedProvider).not.toBe(first);
      expect(first).not.toContain("account-one-secret");
    },
  );

  it.runIf(POSIX_IDENTITY_STORAGE)(
    "composes multi-account identities in deterministic order",
    async () => {
      const identity = await import("../src/lib/resolved-auth-identity.js");
      const first = await identity.deriveResolvedAuthIdentity({
        providerId: "google-agy",
        principal: { kind: "stable-id", value: "project-a\0one@example.com" },
      });
      const second = await identity.deriveResolvedAuthIdentity({
        providerId: "google-agy",
        principal: { kind: "stable-id", value: "project-b\0two@example.com" },
      });
      expect(first).not.toBeNull();
      expect(second).not.toBeNull();
      if (!first || !second) throw new Error("Expected durable test identities");

      const ordered = await identity.composeResolvedAuthIdentities({
        providerId: "google-agy",
        identities: [first, second],
      });
      const repeat = await identity.composeResolvedAuthIdentities({
        providerId: "google-agy",
        identities: [first, second],
      });
      const reversed = await identity.composeResolvedAuthIdentities({
        providerId: "google-agy",
        identities: [second, first],
      });

      expect(ordered).toBe(repeat);
      expect(reversed).not.toBe(ordered);
      expect(JSON.stringify({ ordered })).not.toContain("one@example.com");
      expect(JSON.stringify({ ordered })).not.toContain("project-a");
    },
  );

  it.runIf(POSIX_IDENTITY_STORAGE)(
    "creates one private durable key during concurrent first use",
    async () => {
      const identity = await import("../src/lib/resolved-auth-identity.js");
      const values = await Promise.all(
        Array.from({ length: 12 }, () =>
          identity.deriveResolvedAuthIdentity({
            providerId: "deepseek",
            principal: { kind: "credential", value: "shared-secret" },
          }),
        ),
      );

      expect(new Set(values).size).toBe(1);
      expect(identity.isResolvedAuthIdentityKeyDurable()).toBe(true);
      const keyPath = identity.getResolvedAuthIdentityKeyPath();
      const raw = await readFile(keyPath, "utf8");
      expect(raw).toMatch(/^v1:[A-Za-z0-9_-]{43}\n$/u);
      expect(raw).not.toContain("shared-secret");
      if (process.platform !== "win32") {
        expect((await stat(dirname(keyPath))).mode & 0o777).toBe(0o700);
        expect((await stat(keyPath)).mode & 0o777).toBe(0o600);
      }
    },
  );

  it.runIf(POSIX_IDENTITY_STORAGE)(
    "converges isolated module instances through exclusive key creation",
    async () => {
      const firstModule = await import("../src/lib/resolved-auth-identity.js");
      vi.resetModules();
      const secondModule = await import("../src/lib/resolved-auth-identity.js");

      const [first, second] = await Promise.all([
        firstModule.deriveResolvedAuthIdentity({
          providerId: "zai",
          principal: { kind: "credential", value: "shared-process-secret" },
        }),
        secondModule.deriveResolvedAuthIdentity({
          providerId: "zai",
          principal: { kind: "credential", value: "shared-process-secret" },
        }),
      ]);

      expect(first).not.toBeNull();
      expect(second).toBe(first);
      expect(await readFile(firstModule.getResolvedAuthIdentityKeyPath(), "utf8")).toMatch(
        /^v1:[A-Za-z0-9_-]{43}\n$/u,
      );
    },
  );

  it.runIf(POSIX_IDENTITY_STORAGE)(
    "recovers when a losing first-use process initially observes a partial winner file",
    async () => {
      const identity = await import("../src/lib/resolved-auth-identity.js");
      const keyPath = identity.getResolvedAuthIdentityKeyPath();
      await mkdir(dirname(keyPath), { recursive: true, mode: 0o700 });
      await writeFile(keyPath, "", { mode: 0o600 });

      const publishedKey = `v1:${Buffer.alloc(32, 7).toString("base64url")}\n`;
      const resolving = identity.deriveResolvedAuthIdentity({
        providerId: "zai",
        principal: { kind: "credential", value: "race-secret" },
      });
      await vi.waitFor(
        async () => {
          expect((await readdir(dirname(keyPath))).some((name) => name.includes(".tmp-"))).toBe(
            true,
          );
        },
        { timeout: 1_000, interval: 1 },
      );
      await writeFile(keyPath, publishedKey, { mode: 0o600 });
      const resolved = await resolving;

      expect(resolved).toMatch(RESOLVED_AUTH_IDENTITY_PATTERN);
      expect(await readFile(keyPath, "utf8")).toBe(publishedKey);
      expect(
        await identity.deriveResolvedAuthIdentity({
          providerId: "zai",
          principal: { kind: "credential", value: "race-secret" },
        }),
      ).toBe(resolved);
    },
  );

  it("fails closed when private owner-bound storage cannot be guaranteed", async () => {
    const { isPosixIdentityStorageSupported } =
      await import("../src/lib/resolved-auth-identity.js");

    expect(isPosixIdentityStorageSupported({ platform: "win32", hasOwnerIdentity: true })).toBe(
      false,
    );
    expect(isPosixIdentityStorageSupported({ platform: "linux", hasOwnerIdentity: false })).toBe(
      false,
    );
    expect(isPosixIdentityStorageSupported({ platform: "linux", hasOwnerIdentity: true })).toBe(
      true,
    );
  });

  it.each([
    { SYSTEMROOT: "D:\\Windows" },
    { WinDir: "D:\\Windows", systemRoot: "  " },
    { windir: "C:\\Windows", SyStEmRoOt: "D:\\Windows" },
  ])("locates PowerShell in a case-sensitive environment %j", async (env) => {
    const execute = mockWindowsAcl();
    const { checkWindowsIdentityAcl } = await import("../src/lib/windows-identity-acl.js");
    const original = process.env;
    try {
      process.env = { ...env };
      await checkWindowsIdentityAcl(TEST_RUNTIME_ROOT, "directory");
      expect(execute.mock.calls[0]?.[0]).toBe(
        join("D:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
      );
    } finally {
      process.env = original;
    }
  });

  it.each([WINDOWS_USER, ADMINISTRATORS])(
    "reuses a verified Windows key with owner %s across reloads and caches per state folder",
    async (owner) => {
      const execute = mockWindowsAcl(() => ({ ...SAFE_ACL, owner }));
      const identity = await import("../src/lib/resolved-auth-identity.js");
      expect(identity.isResolvedAuthIdentityKeyDurable()).toBe(false);
      const first = await derive(identity);
      expect(first).toMatch(RESOLVED_AUTH_IDENTITY_PATTERN);
      expect(identity.isResolvedAuthIdentityKeyDurable()).toBe(true);
      expect(await readFile(identity.getResolvedAuthIdentityKeyPath(), "utf8")).toMatch(
        /^v1:[A-Za-z0-9_-]{43}\n$/u,
      );
      const calls = execute.mock.calls.length;
      expect(calls).toBe(2);
      for (const [, args, options] of execute.mock.calls) {
        expect(args).toEqual([
          "-NoLogo",
          "-NoProfile",
          "-NonInteractive",
          "-InputFormat",
          "None",
          "-EncodedCommand",
          expect.any(String),
        ]);
        const script = Buffer.from(args.at(-1), "base64").toString("utf16le");
        expect(script).toContain("$stream.GetAccessControl()");
        expect(script).toContain(
          "[int]$ace.AceFlags -band [int][Security.AccessControl.AceFlags]::InheritOnly",
        );
        for (const target of ["$parent.FullName", "$target", "$directory", "$path"]) {
          expect(script).toContain(
            `[int][IO.File]::GetAttributes(${target}) -band [int][IO.FileAttributes]::ReparsePoint`,
          );
        }
        expect(options).toMatchObject({ windowsHide: true, timeout: 15_000 });
      }
      for (const { value } of execute.mock.results) expect(value.stdin.end).toHaveBeenCalledOnce();
      expect(await derive(identity)).toBe(first);
      expect(identity.isResolvedAuthIdentityKeyDurable()).toBe(true);
      expect(execute).toHaveBeenCalledTimes(calls);
      identity.__resetResolvedAuthIdentityForTests();
      expect(await derive(identity)).toBe(first);
      expect(identity.isResolvedAuthIdentityKeyDurable()).toBe(true);
      expect(execute).toHaveBeenCalledTimes(calls + 1);
      vi.stubEnv("XDG_STATE_HOME", join(TEST_RUNTIME_ROOT, "other"));
      expect(identity.isResolvedAuthIdentityKeyDurable()).toBe(false);
      expect(await derive(identity)).not.toBe(first);
    },
  );

  it.each([
    ["directory", { owner: "S-1-5-21-1-2-3-1002" }],
    ["file", { owner: "S-1-5-21-1-2-3-1002" }],
    ["directory", { allow: [...SAFE_ACL.allow, "S-1-5-32-545"] }],
    ["file", { allow: [...SAFE_ACL.allow, "S-1-1-0"] }],
    ["directory", { protected: false }],
    ["file", { protected: false }],
    ["directory", { reparse: true }],
    ["file", { reparse: true }],
  ] as const)(
    "rejects an unsafe Windows %s ACL %j without trusting the saved key",
    async (kind, bad) => {
      let unsafe = false;
      const execute = mockWindowsAcl((target) =>
        unsafe && target === kind ? { ...SAFE_ACL, ...bad } : SAFE_ACL,
      );
      const identity = await import("../src/lib/resolved-auth-identity.js");
      const saved = await derive(identity);
      expect(identity.isResolvedAuthIdentityKeyDurable()).toBe(true);
      unsafe = true;
      identity.__resetResolvedAuthIdentityForTests();
      const fallback = await derive(identity);
      expect(fallback).toMatch(RESOLVED_AUTH_IDENTITY_PATTERN);
      expect(fallback).not.toBe(saved);
      const calls = execute.mock.calls.length;
      expect(identity.isResolvedAuthIdentityKeyDurable()).toBe(false);
      expect(await derive(identity)).toBe(fallback);
      expect(execute).toHaveBeenCalledTimes(calls);
    },
  );

  it.each([
    ["DeleteSubdirectoriesAndFiles", 0x40],
    ["Delete", 0x10000],
    ["WriteDac", 0x40000],
    ["WriteOwner", 0x80000],
    ["GenericAll", 0x10000000],
    ["Modify", 0x301bf],
    ["FullControl", 0x1f01ff],
  ] as const)(
    "falls back to memory for an untrusted ancestor grant of %s",
    async (_, ancestorMask) => {
      const execute = mockWindowsAcl(() => ({ ...SAFE_ACL, ancestorMask }));
      const identity = await import("../src/lib/resolved-auth-identity.js");
      const first = await derive(identity);
      expect(first).toMatch(RESOLVED_AUTH_IDENTITY_PATTERN);
      expect(identity.isResolvedAuthIdentityKeyDurable()).toBe(false);
      expect(await derive(identity)).toBe(first);
      expect(execute).toHaveBeenCalledTimes(1);
      await expect(readFile(identity.getResolvedAuthIdentityKeyPath())).rejects.toMatchObject({
        code: "ENOENT",
      });
    },
  );

  it("accepts Windows root grants for CreateFiles, CreateDirectories and ReadAndExecute", async () => {
    const execute = mockWindowsAcl(() => ({ ...SAFE_ACL, ancestorMask: 0x200a9 | 2 | 4 }));
    const identity = await import("../src/lib/resolved-auth-identity.js");
    expect(await derive(identity)).toMatch(RESOLVED_AUTH_IDENTITY_PATTERN);
    expect(identity.isResolvedAuthIdentityKeyDurable()).toBe(true);
    expect(execute.mock.calls[0]?.[2].timeout).toBe(15_000);
  });

  it("accepts a single explicit user access rule for both directory and file", async () => {
    mockWindowsAcl(() => ({ ...SAFE_ACL, allow: [WINDOWS_USER] }));
    const identity = await import("../src/lib/resolved-auth-identity.js");
    const first = await derive(identity);
    expect(identity.isResolvedAuthIdentityKeyDurable()).toBe(true);
    identity.__resetResolvedAuthIdentityForTests();
    expect(await derive(identity)).toBe(first);
    expect(identity.isResolvedAuthIdentityKeyDurable()).toBe(true);
  });

  it("does not expose the PowerShell command or its stderr when execution fails", async () => {
    mockWindowsAcl(() => {
      throw new Error("Command failed with sensitive subprocess error");
    });
    const { checkWindowsIdentityAcl } = await import("../src/lib/windows-identity-acl.js");
    await expect(checkWindowsIdentityAcl(TEST_RUNTIME_ROOT, "directory")).rejects.toThrow(
      /^Windows ACL command failed$/u,
    );
  });

  it("uses only the Windows key read from the verified handle, without reopening the path", async () => {
    let verified: string | undefined;
    mockWindowsAcl((kind) =>
      kind === "file" && verified ? { ...SAFE_ACL, key: verified } : SAFE_ACL,
    );
    const reopen = vi.fn(readFile);
    vi.doMock("node:fs/promises", async (original) => ({
      ...(await original<typeof import("node:fs/promises")>()),
      readFile: reopen,
    }));
    const identity = await import("../src/lib/resolved-auth-identity.js");
    const first = await derive(identity);
    const path = identity.getResolvedAuthIdentityKeyPath();
    verified = await readFile(path, "utf8");
    await writeFile(path, "replaced after verification");
    identity.__resetResolvedAuthIdentityForTests();
    expect(await derive(identity)).toBe(first);
    expect(identity.isResolvedAuthIdentityKeyDurable()).toBe(true);
    expect(reopen).not.toHaveBeenCalled();
  });

  it("never publishes a Windows key when the temporary file fails verification", async () => {
    mockWindowsAcl((kind) => (kind === "temporary" ? { ...SAFE_ACL, protected: false } : SAFE_ACL));
    const identity = await import("../src/lib/resolved-auth-identity.js");
    expect(await derive(identity)).toMatch(RESOLVED_AUTH_IDENTITY_PATTERN);
    expect(identity.isResolvedAuthIdentityKeyDurable()).toBe(false);
    expect(await readdir(dirname(identity.getResolvedAuthIdentityKeyPath()))).toEqual([]);
  });

  it("converges on one Windows key across concurrent module instances", async () => {
    mockWindowsAcl();
    const first = await import("../src/lib/resolved-auth-identity.js");
    vi.resetModules();
    const second = await import("../src/lib/resolved-auth-identity.js");
    const values = await Promise.all([derive(first), derive(second)]);
    expect(values[0]).toMatch(RESOLVED_AUTH_IDENTITY_PATTERN);
    expect(values[1]).toBe(values[0]);
    expect(first.isResolvedAuthIdentityKeyDurable()).toBe(true);
    expect(second.isResolvedAuthIdentityKeyDurable()).toBe(true);
    expect(await readdir(dirname(first.getResolvedAuthIdentityKeyPath()))).toEqual([
      "resolved-auth-key-v1",
    ]);
  });

  it.runIf(POSIX_IDENTITY_STORAGE).each(["directory", "file"])(
    "rejects a Windows %s symlink even when the ACL helper would approve it",
    async (kind) => {
      mockWindowsAcl();
      const identity = await import("../src/lib/resolved-auth-identity.js");
      const path = identity.getResolvedAuthIdentityKeyPath();
      const link = kind === "directory" ? dirname(path) : path;
      await mkdir(dirname(link), { recursive: true });
      if (kind === "directory") await mkdir(TEST_SYMLINK_TARGET);
      else await writeFile(TEST_SYMLINK_TARGET, `v1:${Buffer.alloc(32).toString("base64url")}\n`);
      await symlink(TEST_SYMLINK_TARGET, link);
      expect(await derive(identity)).toMatch(RESOLVED_AUTH_IDENTITY_PATTERN);
      expect(identity.isResolvedAuthIdentityKeyDurable()).toBe(false);
    },
  );

  it.runIf(process.platform === "win32")(
    "protects the NTFS directory and key, then refuses a directory granting Everyone access",
    async () => {
      const identity = await import("../src/lib/resolved-auth-identity.js");
      const first = await derive(identity);
      expect(first).toMatch(RESOLVED_AUTH_IDENTITY_PATTERN);
      const path = identity.getResolvedAuthIdentityKeyPath();
      if (!identity.isResolvedAuthIdentityKeyDurable()) {
        // Surface directory errors directly, without including any key material.
        const { checkWindowsIdentityAcl } = await import("../src/lib/windows-identity-acl.js");
        await checkWindowsIdentityAcl(dirname(path), "directory");
      }
      expect(identity.isResolvedAuthIdentityKeyDurable()).toBe(true);
      const raw = await readFile(path, "utf8");
      expect(raw).toMatch(/^v1:[A-Za-z0-9_-]{43}\n$/u);
      identity.__resetResolvedAuthIdentityForTests();
      expect(await derive(identity)).toBe(first);
      expect(identity.isResolvedAuthIdentityKeyDurable()).toBe(true);
      execFileSync("icacls.exe", [dirname(path), "/grant", "*S-1-1-0:(R)"], { timeout: 5000 });
      identity.__resetResolvedAuthIdentityForTests();
      expect(await derive(identity)).not.toBe(first);
      expect(identity.isResolvedAuthIdentityKeyDurable()).toBe(false);
      expect(await readFile(path, "utf8")).toBe(raw);
    },
  );

  it.runIf(process.platform === "win32")(
    "refuses a real NTFS ancestor granting Everyone the right to delete children",
    async () => {
      const identity = await import("../src/lib/resolved-auth-identity.js");
      const saved = await derive(identity);
      expect(identity.isResolvedAuthIdentityKeyDurable()).toBe(true);
      const path = identity.getResolvedAuthIdentityKeyPath();
      const ancestor = dirname(dirname(path));
      execFileSync("icacls.exe", [ancestor, "/grant", "*S-1-1-0:(DC)"], { timeout: 15_000 });
      identity.__resetResolvedAuthIdentityForTests();
      const fallback = await derive(identity);
      expect(fallback).toMatch(RESOLVED_AUTH_IDENTITY_PATTERN);
      expect(fallback).not.toBe(saved);
      expect(identity.isResolvedAuthIdentityKeyDurable()).toBe(false);
    },
  );

  it.runIf(process.platform === "win32")("refuses a real NTFS directory junction", async () => {
    const identity = await import("../src/lib/resolved-auth-identity.js");
    const directory = dirname(identity.getResolvedAuthIdentityKeyPath());
    await mkdir(dirname(directory), { recursive: true });
    await mkdir(TEST_SYMLINK_TARGET);
    await symlink(TEST_SYMLINK_TARGET, directory, "junction");
    expect(await derive(identity)).toMatch(RESOLVED_AUTH_IDENTITY_PATTERN);
    expect(identity.isResolvedAuthIdentityKeyDurable()).toBe(false);
    expect(await readdir(TEST_SYMLINK_TARGET)).toEqual([]);
  });

  it("keys identities in memory only on Windows when the ACL command fails", async () => {
    mockWindowsAcl(() => {
      throw new Error("ACL command timed out");
    });

    const identity = await import("../src/lib/resolved-auth-identity.js");
    const first = await derive(identity);

    expect(first).toMatch(RESOLVED_AUTH_IDENTITY_PATTERN);
    expect(await derive(identity)).toBe(first);
    expect(identity.isResolvedAuthIdentityKeyDurable()).toBe(false);
    await expect(readFile(identity.getResolvedAuthIdentityKeyPath(), "utf8")).rejects.toMatchObject(
      { code: "ENOENT" },
    );

    // A reload loads the module afresh with another key.
    vi.resetModules();
    const reloaded = await import("../src/lib/resolved-auth-identity.js");
    const afterReload = await derive(reloaded);
    expect(afterReload).toMatch(RESOLVED_AUTH_IDENTITY_PATTERN);
    expect(afterReload).not.toBe(first);
  });

  it.runIf(POSIX_IDENTITY_STORAGE)(
    "refuses a symlinked key directory instead of redirecting key creation",
    async () => {
      const identity = await import("../src/lib/resolved-auth-identity.js");
      const keyPath = identity.getResolvedAuthIdentityKeyPath();
      await mkdir(dirname(dirname(keyPath)), { recursive: true });
      await mkdir(TEST_SYMLINK_TARGET, { recursive: true });
      await symlink(TEST_SYMLINK_TARGET, dirname(keyPath), "dir");

      const resolved = await identity.deriveResolvedAuthIdentity({
        providerId: "zai",
        principal: { kind: "credential", value: "must-not-leave-the-state-root" },
      });

      expect(resolved).toBeNull();
      await expect(
        readFile(`${TEST_SYMLINK_TARGET}/resolved-auth-key-v1`, "utf8"),
      ).rejects.toMatchObject({
        code: "ENOENT",
      });
    },
  );

  it.runIf(POSIX_IDENTITY_STORAGE)(
    "refuses malformed key material without permanently memoizing the transient failure",
    async () => {
      const identity = await import("../src/lib/resolved-auth-identity.js");
      const keyPath = identity.getResolvedAuthIdentityKeyPath();
      await mkdir(dirname(keyPath), { recursive: true });
      await writeFile(keyPath, "not-a-valid-key\n", { mode: 0o666 });
      await chmod(keyPath, 0o666);

      const resolved = await identity.deriveResolvedAuthIdentity({
        providerId: "zai",
        principal: { kind: "credential", value: "must-not-be-hashed-with-fallback" },
      });

      expect(resolved).toBeNull();
      expect(await readFile(keyPath, "utf8")).toBe("not-a-valid-key\n");
      expect((await stat(keyPath)).mode & 0o777).toBe(0o600);
      const publishedKey = `v1:${Buffer.alloc(32, 9).toString("base64url")}\n`;
      await writeFile(keyPath, publishedKey, { mode: 0o600 });
      const recovered = await identity.deriveResolvedAuthIdentity({
        providerId: "zai",
        principal: { kind: "credential", value: "must-not-be-hashed-with-fallback" },
      });
      expect(recovered).toMatch(RESOLVED_AUTH_IDENTITY_PATTERN);
    },
  );
});
