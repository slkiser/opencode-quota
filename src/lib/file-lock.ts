/**
 * One holder at a time for settings, snapshots and per-login checks. A complete owner record
 * is published in one exclusive operation. Only a waiter holding <lock>.claim may remove an
 * abandoned lock, after rechecking its owner. Claims left by a crash are recovered the same way.
 * The fence waits out any takeover before checking ownership immediately before a commit.
 */
import { randomUUID } from "node:crypto";
import {
  link,
  lstat,
  mkdir,
  open,
  readFile,
  rm,
  symlink,
  unlink,
  writeFile,
} from "node:fs/promises";
import { basename, dirname } from "node:path";
import { performance } from "node:perf_hooks";

const LOCK_STALE_MS = 10_000;
const LOCK_FILE_MODE = 0o600;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// OpenCode can reload the plugin within one process. Those copies share this set, but a
// different worker thread can have the same pid and a separate set, hence the prefix.
const tokenState = Symbol.for("@slkiser/opencode-quota/file-lock/v1");
const { tokenPrefix, activeTokens } = ((globalThis as Record<symbol, unknown>)[tokenState] ??= {
  tokenPrefix: `${randomUUID()}-`,
  activeTokens: new Set<string>(),
}) as { tokenPrefix: string; activeTokens: Set<string> };

const errorCode = (error: unknown) =>
  error && typeof error === "object" && "code" in error ? String(error.code) : "";

function sharingViolation(error: unknown): boolean {
  return ["EPERM", "EACCES", "EBUSY"].includes(errorCode(error));
}

/** A scanner or a reader on Windows can briefly prevent opening, replacing or removing a file. */
export async function retryFileAccess<T>(access: () => Promise<T>): Promise<T> {
  for (let delay = 10; ; delay *= 2) {
    try {
      return await access();
    } catch (error) {
      if (delay > 80 || (!sharingViolation(error) && errorCode(error) !== "EEXIST")) {
        throw error;
      }
      await sleep(delay);
    }
  }
}

/** The lock was taken over or the work's input changed. Nothing committed, so try again. */
export class LockLostError extends Error {}

/** The caller timed out waiting for another holder. */
export class LockBusyError extends Error {}

/** The directory or lock file could not be created. */
export class LockUnavailableError extends Error {}

function unavailable(error: unknown): never {
  if (error instanceof LockUnavailableError) throw error;
  throw new LockUnavailableError(error instanceof Error ? error.message : String(error), {
    cause: error,
  });
}

type Owner = { token: string; text: string; temporary?: string };

async function discardTemporary(path: string): Promise<void> {
  await retryFileAccess(() => unlink(path)).catch(() => {});
}

/** Both link operations are exclusive and expose only the already complete owner record. */
async function publish(path: string, temporary: string, owner: Owner): Promise<Owner | undefined> {
  try {
    await link(temporary, path);
    return owner;
  } catch (error) {
    if (errorCode(error) === "EEXIST") return undefined;
    if (!["ENOSYS", "ENOTSUP", "EOPNOTSUPP", "EXDEV"].includes(errorCode(error))) throw error;
  }
  try {
    // On a filesystem without hard links the backing file stays until release.
    await symlink(basename(temporary), path, "file");
    return { ...owner, temporary };
  } catch (error) {
    if (errorCode(error) === "EEXIST") return undefined;
    throw error;
  }
}

async function createExclusive(path: string): Promise<Owner | undefined> {
  const token = tokenPrefix + randomUUID();
  const owner = { token, text: JSON.stringify({ pid: process.pid, token }) };
  const temporary = `${path}.tmp-${randomUUID()}`;
  let held: Owner | undefined;
  activeTokens.add(token);
  try {
    await retryFileAccess(() =>
      writeFile(temporary, owner.text, { flag: "wx", mode: LOCK_FILE_MODE }),
    );
    held = await retryFileAccess(() => publish(path, temporary, owner));
    return held;
  } catch (error) {
    // Windows can report a sharing violation for an existing lock or claim.
    if (!sharingViolation(error)) unavailable(error);
    try {
      await lstat(path);
    } catch (statError) {
      if (errorCode(statError) !== "ENOENT") unavailable(statError);
      if (errorCode(error) !== "EBUSY") unavailable(error);
    }
    return undefined;
  } finally {
    if (!held) activeTokens.delete(token);
    if (!held?.temporary) await discardTemporary(temporary);
  }
}

type LockFile = { text: string; mtimeMs: number };

async function readOwner(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if (errorCode(error) === "ENOENT") return undefined;
    throw error;
  }
}

async function readLock(path: string): Promise<LockFile | undefined> {
  const text = await readOwner(path);
  if (text === undefined) return undefined;
  try {
    return { text, mtimeMs: (await lstat(path)).mtimeMs };
  } catch (error) {
    if (errorCode(error) === "ENOENT") return undefined;
    throw error;
  }
}

function isAbandoned(lock: LockFile): boolean {
  let pid: unknown;
  try {
    const owner = JSON.parse(lock.text) as { pid?: unknown; token?: unknown; released?: unknown };
    pid = owner.pid;
    if (pid === 0 && owner.released === true) return true;
    const token = owner.token;
    if (pid === process.pid && typeof token === "string" && token.startsWith(tokenPrefix)) {
      return !activeTokens.has(token);
    }
  } catch {
    // Empty or malformed legacy lock: only its age tells.
  }
  if (!(typeof pid === "number" && Number.isInteger(pid) && pid > 0)) {
    return Date.now() - lock.mtimeMs > LOCK_STALE_MS;
  }
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return errorCode(error) === "ESRCH";
  }
}

/** A failed read or removal due to sharing leaves the decision to the next wait iteration. */
async function removeAbandoned(path: string, background = false): Promise<void> {
  try {
    const seen = await retryFileAccess(() => readLock(path));
    if (!seen || !isAbandoned(seen)) return;
    const claim = `${path}.claim`;
    const mine = await createExclusive(claim);
    if (!mine) {
      await removeAbandoned(claim, background);
      return;
    }
    try {
      // Every retry must revalidate both paths before unlinking.
      await retryFileAccess(async () => {
        if ((await readOwner(claim)) !== mine.text) return;
        const now = await readLock(path);
        if (now && now.text === seen.text && now.mtimeMs === seen.mtimeMs && isAbandoned(now)) {
          await rm(path, { force: true });
        }
      });
    } finally {
      await releaseLock(claim, mine, background);
    }
  } catch (error) {
    if (!sharingViolation(error)) unavailable(error);
  }
}

function releasedText(mine: Owner): string {
  return JSON.stringify({ pid: 0, released: true, token: mine.token });
}

/** Use the same open file for the ownership check and the marker, even if the path changes. */
async function markReleased(lock: string, mine: Owner): Promise<void> {
  const handle = await open(lock, "r+");
  try {
    if ((await handle.readFile("utf8")) !== mine.text) return;
    await handle.write(releasedText(mine), 0, "utf8");
  } finally {
    await handle.close();
  }
}

/**
 * Keep trying to remove (or mark released) our orphaned lock while a sharing violation holds it,
 * backing off up to 1 s with `.unref()` so exit is never blocked. Stops as soon as the lock is
 * gone, replaced, or hits a non-sharing error.
 */
function scheduleCleanup(lock: string, mine: Owner, delay = 250): void {
  setTimeout(async () => {
    let keepTrying = false;
    try {
      const owner = await readOwner(lock);
      if (owner === mine.text || owner === releasedText(mine)) {
        await removeAbandoned(lock, true).catch((error) => {
          if (!sharingViolation(error)) throw error;
        });
      }
      const remaining = await readOwner(lock);
      if (remaining === mine.text) {
        await markReleased(lock, mine).catch(() => {});
        keepTrying = true;
      } else if (remaining === releasedText(mine)) {
        keepTrying = true;
      } else {
        if (mine.temporary) await discardTemporary(mine.temporary);
        return;
      }
    } catch (error) {
      keepTrying = sharingViolation(error);
    }
    if (keepTrying) scheduleCleanup(lock, mine, Math.min(delay * 2, 1_000));
  }, delay).unref();
}

/** Release failures never replace the result or exception of the protected work. */
async function releaseLock(lock: string, mine: Owner, background = false): Promise<void> {
  try {
    await retryFileAccess(async () => {
      if ((await readOwner(lock)) === mine.text) await rm(lock, { force: true });
    });
    if (mine.temporary) await discardTemporary(mine.temporary);
  } catch {
    await markReleased(lock, mine).catch(() => {});
    if (!background) scheduleCleanup(lock, mine);
  } finally {
    activeTokens.delete(mine.token);
  }
}

/** A reaper that has already revalidated its target can still be about to unlink it. */
async function checkOwnership(lock: string, mine: Owner, wait: () => Promise<void>): Promise<void> {
  const claim = `${lock}.claim`;
  for (;;) {
    try {
      if ((await readOwner(claim)) === undefined) {
        if ((await readOwner(lock)) !== mine.text) {
          throw new LockLostError(`${lock} was taken over; trying again`);
        }
        return;
      }
      await removeAbandoned(claim);
    } catch (error) {
      if (!sharingViolation(error)) throw error;
    }
    await wait();
  }
}

/** Call right before the write that commits (the atomic rename over the file). */
export type LockFence = () => Promise<void>;

/**
 * Runs `work` while holding the lock file `lock`, making its folder (mode 700) first. `work`
 * calls the fence it gets right before it commits; when the lock was lost, the work runs again
 * under a new lock. `onBusy` reports contention. Aborting the wait or reaching `waitMs`
 * throws LockBusyError, without interrupting work that already started.
 */
export async function withFileLock<T>(
  lock: string,
  work: (fence: LockFence) => Promise<T>,
  options: { waitMs: number; busyMessage: string; onBusy?: () => void; signal?: AbortSignal },
): Promise<T> {
  const deadline = performance.now() + options.waitMs;
  const wait = async () => {
    const remaining = deadline - performance.now();
    if (options.signal?.aborted || remaining <= 0) throw new LockBusyError(options.busyMessage);
    await sleep(Math.min(20, remaining));
    if (options.signal?.aborted || performance.now() >= deadline)
      throw new LockBusyError(options.busyMessage);
  };
  await retryFileAccess(() => mkdir(dirname(lock), { recursive: true, mode: 0o700 })).catch(
    unavailable,
  );
  for (;;) {
    if (options.signal?.aborted) throw new LockBusyError(options.busyMessage);
    const mine = await createExclusive(lock);
    if (mine) {
      try {
        if (options.signal?.aborted) throw new LockBusyError(options.busyMessage);
        return await work(() => checkOwnership(lock, mine, wait));
      } catch (error) {
        if (!(error instanceof LockLostError)) throw error;
      } finally {
        await releaseLock(lock, mine);
      }
    } else {
      options.onBusy?.();
      await removeAbandoned(lock);
    }
    await wait();
  }
}
