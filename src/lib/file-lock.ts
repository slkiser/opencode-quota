/**
 * A lock file next to a file that several OpenCode processes change: it holds its owner's pid
 * and a random token. The settings file and the store's snapshot use it, so a read, change and
 * write never interleaves with another one. What it guarantees:
 *
 * - One holder at a time: a waiter holds the lock only once it created the lock file itself, and
 *   `work` never runs without it. After `waitMs` without the lock the call fails with
 *   `busyMessage`.
 * - A lock is taken over only when its owner is gone: the pid it names is not running, or it
 *   names none and is older than 10 s. A lock that names a running process is never taken over,
 *   however old.
 * - A takeover never removes a lock created since it saw the abandoned one. The waiter that
 *   removes a lock holds `<lock>.claim` while it checks the owner again, so no other waiter can
 *   remove it meanwhile. A claim whose waiter died is removed the same way.
 * - The holder's write checks its token right before it commits (the fence), for a holder that
 *   stalled over 10 s between creating the lock file and writing its pid into it: one that lost
 *   its lock writes nothing and redoes its read, change and write under a new lock.
 */
import { randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { performance } from "node:perf_hooks";

const LOCK_STALE_MS = 10_000;
const LOCK_FILE_MODE = 0o600;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const errorCode = (error: unknown) =>
  error && typeof error === "object" && "code" in error ? String(error.code) : "";

/** A scanner or a reader on Windows can briefly prevent opening, replacing or removing a file. */
export async function retryFileAccess<T>(access: () => Promise<T>): Promise<T> {
  for (let delay = 10; ; delay *= 2) {
    try {
      return await access();
    } catch (error) {
      if (delay > 80 || !["EPERM", "EACCES", "EBUSY", "EEXIST"].includes(errorCode(error))) {
        throw error;
      }
      await sleep(delay);
    }
  }
}

function lockOwnerText(token: string): string {
  return JSON.stringify({ pid: process.pid, token });
}

async function createExclusive(path: string, text: string): Promise<boolean> {
  return retryFileAccess(async () => {
    try {
      await writeFile(path, text, { flag: "wx", mode: LOCK_FILE_MODE });
      return true;
    } catch (error) {
      // An existing lock needs an owner check, not a blind retry.
      if (errorCode(error) === "EEXIST") return false;
      throw error;
    }
  });
}

type LockFile = { text: string; mtimeMs: number };

async function readOwner(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if (errorCode(error) === "ENOENT") return undefined;
    // A sharing violation tells us nothing about the owner's liveness.
    throw error;
  }
}

async function readLock(path: string): Promise<LockFile | undefined> {
  const text = await readOwner(path);
  if (text === undefined) return undefined;
  const stats = await lstat(path).catch(() => undefined);
  return stats && { text, mtimeMs: stats.mtimeMs };
}

/** Its owner is gone: the process it names died, or it names none and is older than 10 s. */
function isAbandoned(lock: LockFile): boolean {
  let pid: unknown;
  try {
    pid = (JSON.parse(lock.text) as { pid?: unknown }).pid;
  } catch {
    // Empty or malformed: only its age tells.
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

/**
 * Removes the lock file `path` when its owner is gone. Only the waiter that creates
 * `<path>.claim` may remove it, after it checks the owner again: no other waiter removes it
 * meanwhile, and a lock another waiter created since has a live owner, so it stays.
 */
async function removeAbandoned(path: string, token: string): Promise<void> {
  const seen = await retryFileAccess(() => readLock(path));
  if (!seen || !isAbandoned(seen)) return;
  const claim = `${path}.claim`;
  const mine = lockOwnerText(token);
  if (!(await createExclusive(claim, mine))) {
    // Another waiter is removing it; or that waiter died and its claim goes first.
    await removeAbandoned(claim, token);
    return;
  }
  try {
    // Revalidate on every attempt. The owner may finish publishing its pid during a
    // sharing violation, or the original lock may already have been replaced.
    await retryFileAccess(async () => {
      if ((await readOwner(claim)) !== mine) return;
      const now = await readLock(path);
      if (now && now.text === seen.text && now.mtimeMs === seen.mtimeMs && isAbandoned(now)) {
        await rm(path, { force: true });
      }
    });
  } finally {
    await releaseLock(claim, mine);
  }
}

/** Removes the lock only while it is still ours. */
async function releaseLock(lock: string, mine: string): Promise<void> {
  await retryFileAccess(async () => {
    if ((await readOwner(lock)) === mine) await rm(lock, { force: true });
  });
}

/**
 * The lock was taken over, or what the work read changed, while it ran: nothing was written, and
 * the work runs again.
 */
export class LockLostError extends Error {}

/** The caller timed out waiting for another holder. */
export class LockBusyError extends Error {}

/** The directory or lock file could not be created. No work has run. */
export class LockUnavailableError extends Error {}

function unavailable(error: unknown): never {
  throw new LockUnavailableError(error instanceof Error ? error.message : String(error), {
    cause: error,
  });
}

/**
 * Throws when the lock no longer holds our token. Call it right before the write that commits
 * (the atomic rename over the file).
 */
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
  const token = randomUUID();
  const mine = lockOwnerText(token);
  const fence: LockFence = async () => {
    const now = await retryFileAccess(() => readOwner(lock));
    if (now !== mine) throw new LockLostError(`${lock} was taken over; trying again`);
  };
  const start = performance.now();
  await retryFileAccess(() => mkdir(dirname(lock), { recursive: true, mode: 0o700 })).catch(
    unavailable,
  );
  for (;;) {
    if (options.signal?.aborted) throw new LockBusyError(options.busyMessage);
    const acquired = await createExclusive(lock, mine).catch(async (error) => {
      // Some Windows filesystems report a sharing violation for an existing lock.
      try {
        await lstat(lock);
        return false;
      } catch (statError) {
        if (errorCode(statError) === "ENOENT") unavailable(error);
        throw statError;
      }
    });
    if (acquired) {
      try {
        if (options.signal?.aborted) throw new LockBusyError(options.busyMessage);
        return await work(fence);
      } catch (error) {
        if (!(error instanceof LockLostError)) throw error;
      } finally {
        await releaseLock(lock, mine);
      }
    } else {
      options.onBusy?.();
      await removeAbandoned(lock, token);
    }
    const remaining = options.waitMs - (performance.now() - start);
    if (options.signal?.aborted || remaining <= 0) throw new LockBusyError(options.busyMessage);
    await sleep(Math.min(20, remaining));
    if (performance.now() - start >= options.waitMs) throw new LockBusyError(options.busyMessage);
  }
}
