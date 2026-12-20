import { createHmac, randomBytes } from "node:crypto";
import { lstatSync } from "node:fs";
import { chmod, link, lstat, mkdir, open, readFile, rm } from "node:fs/promises";
import { dirname, resolve } from "node:path";

import { getOpencodeRuntimeDirs } from "./opencode-runtime-paths.js";
import { checkWindowsIdentityAcl } from "./windows-identity-acl.js";

const RESOLVED_AUTH_IDENTITY_VERSION = "resolved-auth-identity-v1";
const RESOLVED_AUTH_KEY_DIRNAME = "opencode-quota";
const RESOLVED_AUTH_KEY_FILENAME = "resolved-auth-key-v1";
const RESOLVED_AUTH_KEY_PREFIX = "v1:";
const RESOLVED_AUTH_KEY_BYTES = 32;
const RESOLVED_AUTH_IDENTITY_PREFIX = "rai1_";
const WINNER_READ_ATTEMPTS = 20;
const WINNER_READ_DELAY_MS = 5;

const resolvedAuthIdentityBrand: unique symbol = Symbol("ResolvedAuthIdentity");

/**
 * Provider-scoped opaque identity for one winning resolved-auth principal.
 *
 * The token is safe to use only as an internal derivation input. It must not be
 * rendered, logged, diagnosed, telemetered, or included in JSON exports.
 */
export type ResolvedAuthIdentity = string & {
  readonly [resolvedAuthIdentityBrand]: true;
};

type ResolvedAuthPrincipal =
  | { kind: "stable-id"; value: string }
  | { kind: "credential"; value: string };

// A failed Windows verification also stays cached: the memory key must not change mid-session.
const identityKeys = new Map<string, { key: Promise<Buffer | null>; durable: boolean }>();

export function isPosixIdentityStorageSupported(params: {
  platform: NodeJS.Platform;
  hasOwnerIdentity: boolean;
}): boolean {
  return params.platform !== "win32" && params.hasOwnerIdentity;
}

function canUsePosixPermissions(): boolean {
  return isPosixIdentityStorageSupported({
    platform: process.platform,
    hasOwnerIdentity: typeof process.getuid === "function",
  });
}

/** True only after loading a verified key for the current state directory. */
export function isResolvedAuthIdentityKeyDurable(): boolean {
  return identityKeys.get(getResolvedAuthIdentityKeyPath())?.durable ?? false;
}

export function getResolvedAuthIdentityKeyPath(): string {
  // Windows has no legacy key. Keep its protected ACL separate from the existing
  // snapshot and external sources directory, which may have inherited permissions.
  return resolve(
    getOpencodeRuntimeDirs().stateDir,
    process.platform === "win32" ? "opencode-quota-identity" : RESOLVED_AUTH_KEY_DIRNAME,
    RESOLVED_AUTH_KEY_FILENAME,
  );
}

function decodeIdentityKey(raw: string): Buffer | null {
  const normalized = raw.trim();
  if (!normalized.startsWith(RESOLVED_AUTH_KEY_PREFIX)) return null;

  try {
    const key = Buffer.from(normalized.slice(RESOLVED_AUTH_KEY_PREFIX.length), "base64url");
    return key.length === RESOLVED_AUTH_KEY_BYTES ? key : null;
  } catch {
    return null;
  }
}

async function readProtectedIdentityKey(path: string): Promise<Buffer | null> {
  if (process.platform === "win32") {
    const info = lstatSync(path, { throwIfNoEntry: false });
    if (!info) return null;
    if (!info.isFile() || info.isSymbolicLink()) throw new Error("Unexpected Windows key path");
    const raw = await checkWindowsIdentityAcl(path, "file");
    const key = raw && decodeIdentityKey(raw);
    if (!key) throw new Error("Invalid Windows identity key");
    return key;
  }

  try {
    if (!canUsePosixPermissions()) return null;
    const uid = process.getuid?.();
    if (uid === undefined) return null;

    let info = await lstat(path);
    if (!info.isFile() || info.isSymbolicLink() || info.uid !== uid) return null;

    if ((info.mode & 0o077) !== 0) {
      await chmod(path, 0o600);
      info = await lstat(path);
      if ((info.mode & 0o077) !== 0) return null;
    }

    return decodeIdentityKey(await readFile(path, "utf8"));
  } catch {
    return null;
  }
}

async function readPublishedIdentityKey(path: string): Promise<Buffer | null> {
  for (let attempt = 0; attempt < WINNER_READ_ATTEMPTS; attempt += 1) {
    const key = await readProtectedIdentityKey(path);
    if (key) return key;
    if (attempt + 1 < WINNER_READ_ATTEMPTS) {
      await new Promise((resolve) => setTimeout(resolve, WINNER_READ_DELAY_MS));
    }
  }
  return null;
}

async function protectIdentityKeyDirectory(directory: string): Promise<boolean> {
  if (!canUsePosixPermissions()) return false;
  const uid = process.getuid?.();
  if (uid === undefined) return false;

  let info = await lstat(directory);
  if (!info.isDirectory() || info.isSymbolicLink() || info.uid !== uid) return false;

  if ((info.mode & 0o077) !== 0) {
    await chmod(directory, 0o700);
    info = await lstat(directory);
    if ((info.mode & 0o077) !== 0) return false;
  }

  return true;
}

async function writeTemporaryIdentityKey(path: string, key: Buffer): Promise<void> {
  const handle = await open(path, "wx", 0o600);
  try {
    if (process.platform === "win32") await checkWindowsIdentityAcl(path, "temporary");
    await handle.writeFile(`${RESOLVED_AUTH_KEY_PREFIX}${key.toString("base64url")}\n`, "utf8");
    await handle.sync();
  } finally {
    await handle.close();
  }
}

async function createOrReadIdentityKey(path: string): Promise<Buffer | null> {
  const directory = dirname(path);
  const windows = process.platform === "win32";
  try {
    if (windows) {
      const info = lstatSync(directory, { throwIfNoEntry: false });
      if (info && (!info.isDirectory() || info.isSymbolicLink())) return null;
      await checkWindowsIdentityAcl(directory, "directory");
    } else {
      await mkdir(directory, { recursive: true, mode: 0o700 });
      if (!(await protectIdentityKeyDirectory(directory))) return null;
    }

    const existing = await readProtectedIdentityKey(path);
    if (existing) return existing;

    const generated = randomBytes(RESOLVED_AUTH_KEY_BYTES);
    const temporaryPath = `${path}.tmp-${process.pid}-${randomBytes(8).toString("hex")}`;
    try {
      await writeTemporaryIdentityKey(temporaryPath, generated);
      if (!windows && !(await readProtectedIdentityKey(temporaryPath))) return null;

      try {
        await link(temporaryPath, path);
        return await readProtectedIdentityKey(path);
      } catch (error) {
        if ((error as NodeJS.ErrnoException | undefined)?.code !== "EEXIST") return null;
        // Windows only publishes complete, synced files. Never retry an ACL failure.
        return windows
          ? await readProtectedIdentityKey(path)
          : await readPublishedIdentityKey(path);
      }
    } finally {
      await rm(temporaryPath, { force: true }).catch(() => undefined);
    }
  } catch {
    return null;
  }
}

function getIdentityKey(): Promise<Buffer | null> {
  const path = getResolvedAuthIdentityKeyPath();
  const existing = identityKeys.get(path);
  if (existing) return existing.key;

  const windows = process.platform === "win32";
  const canPersist = windows || canUsePosixPermissions();
  const attempt = canPersist ? createOrReadIdentityKey(path) : Promise.resolve(null);
  const entry = {
    durable: false,
    key: attempt.then((key) => {
      if (key) {
        entry.durable = true;
        return key;
      }
      if (windows || !canPersist) return randomBytes(RESOLVED_AUTH_KEY_BYTES);
      // Keep POSIX transient failures retryable without silently switching identities.
      if (identityKeys.get(path) === entry) identityKeys.delete(path);
      return null;
    }),
  };
  identityKeys.set(path, entry);
  return entry.key;
}

function identityPayload(parts: readonly unknown[]): string {
  return JSON.stringify([RESOLVED_AUTH_IDENTITY_VERSION, ...parts]);
}

async function keyedIdentity(parts: readonly unknown[]): Promise<ResolvedAuthIdentity | null> {
  const key = await getIdentityKey();
  if (!key) return null;

  return `${RESOLVED_AUTH_IDENTITY_PREFIX}${createHmac("sha256", key)
    .update(identityPayload(parts))
    .digest("base64url")}` as ResolvedAuthIdentity;
}

export async function deriveResolvedAuthIdentity(params: {
  providerId: string;
  principal: ResolvedAuthPrincipal;
  qualifiers?: readonly string[];
}): Promise<ResolvedAuthIdentity | null> {
  const value = params.principal.value.trim();
  if (!params.providerId || !value) return null;

  return keyedIdentity([
    "principal",
    params.providerId,
    params.principal.kind,
    value,
    params.qualifiers ?? [],
  ]);
}

export async function composeResolvedAuthIdentities(params: {
  providerId: string;
  identities: readonly ResolvedAuthIdentity[];
  qualifiers?: readonly string[];
}): Promise<ResolvedAuthIdentity | null> {
  if (!params.providerId || params.identities.length === 0) return null;

  return keyedIdentity([
    "composition",
    params.providerId,
    [...params.identities],
    params.qualifiers ?? [],
  ]);
}

/**
 * Who a provider is signed in as across every login it checks: each login's connection with its
 * own identity and whether OpenCode uses it, in a stable order. Adding, removing, switching or
 * swapping a login changes it. Null without logins, or when one of them can't be told apart
 * safely.
 */
export async function loginListIdentity(
  providerId: string,
  logins: ReadonlyArray<{
    row: { id: string; active: boolean };
    identity: ResolvedAuthIdentity | null;
  }>,
): Promise<ResolvedAuthIdentity | null> {
  if (logins.length === 0 || logins.some((login) => login.identity === null)) return null;
  const members = logins
    .map(({ row, identity }) => JSON.stringify([row.id, identity, row.active]))
    .sort();
  return keyedIdentity(["logins", providerId, members]);
}

export function __resetResolvedAuthIdentityForTests(): void {
  identityKeys.clear();
}
