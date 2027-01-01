/**
 * One usage snapshot per Cursor account, shared by every session, Location and
 * OpenCode process.
 *
 * - In a process, every module copy shares one record and one in-flight fetch
 *   per account (`processShared`).
 * - Across processes, `<host cache>/cursor-usage/<account>.json` holds the
 *   latest record. Writes replace it atomically and never with an older one.
 * - One process fetches at a time: it publishes a lease directory holding its
 *   unique owner marker and renews it while it fetches; others keep serving the
 *   cached record and pick up the new file. A stale lease is reaped only while
 *   its observed owner is unchanged.
 * - Failures back off for every process through the record's `retryAt`.
 *
 * The account key is a hash of the token's `sub`; the token itself is never
 * written. Timings follow Cursor IDE's usage view: 30 s cache, 5 min refresh,
 * 30 min after a failure.
 */
import fs from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, rename, rm, rmdir, stat, unlink, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { decodeJwtPayload } from "./auth.js";
import { opencodeGlobalCacheDir } from "./context/paths.js";
import { errorMessage } from "./debug.js";
import { replaceFile } from "./fs-replace.js";
import { processShared } from "./process-shared.js";
import { USAGE_CACHE_DIR } from "./shared.js";
import { parseCursorUsageSnapshot } from "./usage-limits.js";
export const USAGE_FRESH_MS = 30_000;
export const USAGE_REFRESH_MS = 300_000;
export const USAGE_RETRY_MS = 1_800_000;
const LEASE_STALE_MS = 60_000;
/** A fetch can outlast the stale window (its event pages run in sequence), so its lease is renewed. */
const LEASE_RENEW_MS = LEASE_STALE_MS / 3;
/** File events can be lost (Bun's macOS watcher drops some), so watches also re-read on this period. */
const WATCH_POLL_MS = 2_000;
const RECORD_VERSION = 1;
const OWNER_MARKER = /^owner-[\da-f-]{36}$/;
const ACCOUNT_CHANGED = "cursor_usage_account_changed";
/**
 * Thrown by a fetch whose renewed credential belongs to another account: its
 * usage is not this account's, so nothing is stored and the read rejects.
 * Recognize it with `isUsageAccountChanged`: a read shared through
 * `processShared` rejects with the class of whichever package copy fetched.
 */
export class UsageAccountChangedError extends Error {
    code = ACCOUNT_CHANGED;
    constructor() {
        super("The Cursor login changed to another account");
        this.name = "UsageAccountChangedError";
    }
}
/** Whether `error` is any package copy's `UsageAccountChangedError`. */
export function isUsageAccountChanged(error) {
    return error instanceof Error && error.code === ACCOUNT_CHANGED;
}
function shared() {
    return processShared("usage-limits.v2", () => ({
        records: new Map(),
        inflight: new Map(),
        watchers: new Map(),
    }));
}
/**
 * Hash the exact subject to a lowercase filename. Base64url subject names
 * could alias another account on a case-insensitive filesystem, so never
 * read or migrate those files. Keep oversized subjects in memory as before.
 */
const MAX_PERSISTED_SUBJECT_BYTES = 142;
export function usageAccountKey(token) {
    const sub = decodeJwtPayload(token)?.sub;
    if (typeof sub === "string" && sub !== "" && Buffer.byteLength(sub) <= MAX_PERSISTED_SUBJECT_BYTES) {
        // Serialize only the account identifier. JSON escapes lone surrogates
        // that raw UTF-8 would collapse into the same replacement character.
        const account = JSON.stringify({ sub });
        return { key: `h-${createHash("sha256").update(account).digest("hex")}`, persistent: true };
    }
    return { key: `t-${token}`, persistent: false };
}
function accountFiles(key, cacheRoot) {
    const directory = path.join(cacheRoot, USAGE_CACHE_DIR);
    return { directory, file: path.join(directory, `${key}.json`), lock: path.join(directory, `${key}.lock`) };
}
function parseRecord(value) {
    if (value === null || typeof value !== "object")
        return undefined;
    const source = value;
    if (source.version !== RECORD_VERSION)
        return undefined;
    if (typeof source.updatedAt !== "number" || !Number.isFinite(source.updatedAt))
        return undefined;
    const snapshot = source.snapshot === undefined ? undefined : parseCursorUsageSnapshot(source.snapshot);
    if (source.snapshot !== undefined && !snapshot)
        return undefined;
    return {
        version: RECORD_VERSION,
        updatedAt: source.updatedAt,
        ...(snapshot ? { snapshot } : {}),
        ...(typeof source.error === "string" ? { error: source.error } : {}),
        ...(typeof source.retryAt === "number" && Number.isFinite(source.retryAt) ? { retryAt: source.retryAt } : {}),
    };
}
async function readRecord(file) {
    try {
        return parseRecord(JSON.parse(await readFile(file, "utf8")));
    }
    catch {
        return undefined;
    }
}
function newer(a, b) {
    if (!a)
        return b;
    if (!b)
        return a;
    return b.updatedAt > a.updatedAt ? b : a;
}
/** Replaces the file atomically unless it already holds a newer record, which is returned instead. */
async function writeRecord(files, record) {
    await mkdir(files.directory, { recursive: true, mode: 0o700 });
    const temporary = path.join(files.directory, `.${path.basename(files.file)}.${process.pid}.${randomUUID()}.tmp`);
    try {
        await writeFile(temporary, JSON.stringify(record), { mode: 0o600, flag: "wx" });
        const existing = await readRecord(files.file);
        if (existing && existing.updatedAt >= record.updatedAt)
            return existing;
        await replaceFile(temporary, files.file);
        return record;
    }
    finally {
        await unlink(temporary).catch(() => { });
    }
}
function errorCodeOf(error) {
    return error instanceof Error && "code" in error ? String(error.code) : undefined;
}
/** Removes a lease older than the stale window, only while its observed owner is unchanged. */
async function reapStaleLease(lock, now) {
    try {
        const before = await stat(lock);
        if (!before.isDirectory() || now - before.mtimeMs <= LEASE_STALE_MS)
            return;
        const entries = await readdir(lock);
        const after = await stat(lock);
        if (before.ino !== after.ino || before.mtimeMs !== after.mtimeMs)
            return;
        if (entries.length === 1 && OWNER_MARKER.test(entries[0]))
            await unlink(path.join(lock, entries[0]));
        else if (entries.length !== 0)
            return;
        await rmdir(lock);
    }
    catch {
        // Another process released, reaped or replaced it.
    }
}
/**
 * Only a directory is a lease. Windows can report a file at the lease path like
 * a competing lease, or let the rename replace it; fail on it as POSIX does.
 */
async function refuseBlockedLease(lock) {
    const current = await stat(lock).catch((error) => {
        if (errorCodeOf(error) === "ENOENT")
            return undefined;
        throw error;
    });
    if (current && !current.isDirectory())
        throw new Error("Cursor usage lease path is not a directory");
}
/**
 * Publishes a lease directory that already holds its owner marker, and renews
 * it while held; undefined when another process holds one.
 */
async function acquireLease(lock, now) {
    await refuseBlockedLease(lock);
    await reapStaleLease(lock, now);
    await mkdir(path.dirname(lock), { recursive: true, mode: 0o700 });
    const candidate = await mkdtemp(`${lock}-`);
    const owner = `owner-${randomUUID()}`;
    try {
        await writeFile(path.join(candidate, owner), "", { mode: 0o600, flag: "wx" });
        await rename(candidate, lock);
    }
    catch (error) {
        await rm(candidate, { recursive: true, force: true });
        if (["EEXIST", "ENOTEMPTY", "EPERM", "EACCES", "EISDIR"].includes(errorCodeOf(error) ?? "")) {
            await refuseBlockedLease(lock);
            return undefined;
        }
        throw error;
    }
    // Touching the directory renews it; a lease another owner took over is left alone.
    const renewal = setInterval(() => {
        void stat(path.join(lock, owner))
            .then(() => {
            const touched = new Date();
            return utimes(lock, touched, touched);
        })
            .catch(() => { });
    }, LEASE_RENEW_MS);
    renewal.unref?.();
    return async () => {
        clearInterval(renewal);
        try {
            await unlink(path.join(lock, owner));
            await rmdir(lock);
        }
        catch (error) {
            // A reaper may have replaced an expired lease; never remove another owner's.
            if (!["ENOENT", "ENOTEMPTY", "EEXIST"].includes(errorCodeOf(error) ?? ""))
                throw error;
        }
    };
}
function needsFetch(record, now, options) {
    if (record?.retryAt !== undefined && now < record.retryAt && !options.ignoreBackoff)
        return false;
    if (!record?.snapshot)
        return true;
    return now - record.snapshot.fetchedAt >= options.maxAgeMs;
}
function toState(record, now) {
    const backingOff = record?.retryAt !== undefined && now < record.retryAt;
    return {
        snapshot: record?.snapshot ?? null,
        ...(backingOff && record?.error ? { error: record.error, retryAt: record.retryAt } : {}),
    };
}
async function refresh(token, key, files, options) {
    const now = options.now ?? Date.now;
    const state = shared();
    const release = files ? await acquireLease(files.lock, now()) : async () => { };
    // Another process is fetching; its file write reaches every watcher.
    if (!release)
        return state.records.get(key);
    try {
        const latest = newer(state.records.get(key), files ? await readRecord(files.file) : undefined);
        if (!needsFetch(latest, now(), options))
            return latest;
        const updatedAt = Math.max(now(), (latest?.updatedAt ?? 0) + 1);
        let next;
        try {
            next = { version: RECORD_VERSION, updatedAt, snapshot: await options.fetch(token) };
        }
        catch (error) {
            if (isUsageAccountChanged(error))
                throw error;
            next = {
                version: RECORD_VERSION,
                updatedAt,
                ...(latest?.snapshot ? { snapshot: latest.snapshot } : {}),
                error: errorMessage(error),
                retryAt: now() + USAGE_RETRY_MS,
            };
        }
        const stored = files ? await writeRecord(files, next) : next;
        const current = newer(state.records.get(key), stored);
        state.records.set(key, current);
        return current;
    }
    finally {
        await release();
    }
}
/**
 * The account's usage, fetching first when the latest record is older than
 * `maxAgeMs` and no failure backs off. Concurrent callers in one process share
 * one fetch; another process's fetch is not awaited.
 */
export async function readUsage(token, options) {
    const now = options.now ?? Date.now;
    const { key, persistent } = usageAccountKey(token);
    const files = persistent ? accountFiles(key, options.cacheRoot ?? opencodeGlobalCacheDir()) : undefined;
    const state = shared();
    const record = newer(state.records.get(key), files ? await readRecord(files.file) : undefined);
    if (record)
        state.records.set(key, record);
    if (!needsFetch(record, now(), options))
        return toState(record, now());
    let pending = state.inflight.get(key);
    if (!pending) {
        pending = refresh(token, key, files, options).finally(() => {
            if (state.inflight.get(key) === pending)
                state.inflight.delete(key);
        });
        state.inflight.set(key, pending);
    }
    return toState(await pending, now());
}
/**
 * Calls `onChange` whenever another writer (this process or another) stores a
 * newer record for the token's account. Returns the disposer. File events
 * report changes at once; a periodic re-read catches any they miss.
 */
export function watchUsage(token, onChange, options = {}) {
    const now = options.now ?? Date.now;
    const { key, persistent } = usageAccountKey(token);
    if (!persistent)
        return () => { };
    const files = accountFiles(key, options.cacheRoot ?? opencodeGlobalCacheDir());
    const state = shared();
    let last = state.records.get(key)?.updatedAt ?? 0;
    return watchUsageDirectory(async (active) => {
        const record = await readRecord(files.file);
        if (!record || record.updatedAt <= last)
            return;
        last = record.updatedAt;
        const current = newer(state.records.get(key), record);
        state.records.set(key, current);
        if (active())
            onChange(toState(current, now()));
    }, options);
}
/** Calls `listener` after a file event in the usage directory, and periodically. Returns the disposer. */
export function watchUsageDirectory(listener, options = {}) {
    const directory = path.join(options.cacheRoot ?? opencodeGlobalCacheDir(), USAGE_CACHE_DIR);
    const state = shared();
    let watch = state.watchers.get(directory);
    if (!watch) {
        const created = {
            watcher: openWatcher(directory, () => schedule(created)),
            poll: setInterval(() => schedule(created), WATCH_POLL_MS),
            listeners: new Set(),
        };
        created.poll.unref?.();
        watch = created;
        state.watchers.set(directory, watch);
    }
    watch.listeners.add(listener);
    return () => {
        const current = state.watchers.get(directory);
        if (!current)
            return;
        current.listeners.delete(listener);
        if (current.listeners.size === 0)
            closeWatch(directory);
    };
}
/** A directory watcher, or undefined when the platform refuses one (the poll still runs). */
function openWatcher(directory, onEvent) {
    try {
        fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
        const watcher = fs.watch(directory, { persistent: false }, onEvent);
        watcher.on("error", () => watcher.close());
        return watcher;
    }
    catch {
        return undefined;
    }
}
function schedule(watch) {
    if (watch.timer || watch.notifying)
        return;
    // Coalesce the several events one rename produces.
    watch.timer = setTimeout(() => {
        watch.timer = undefined;
        void notify(watch);
    }, 50);
    watch.timer.unref?.();
}
async function notify(watch) {
    watch.notifying = true;
    try {
        for (const listener of [...watch.listeners])
            await listener(() => watch.listeners.has(listener));
    }
    finally {
        watch.notifying = false;
    }
}
function closeWatch(directory) {
    const state = shared();
    const watch = state.watchers.get(directory);
    if (!watch)
        return;
    state.watchers.delete(directory);
    if (watch.timer)
        clearTimeout(watch.timer);
    clearInterval(watch.poll);
    watch.watcher?.close();
}
/** Drops in-process records and watches (tests). */
export function resetUsageCacheForTests() {
    const state = shared();
    for (const directory of [...state.watchers.keys()])
        closeWatch(directory);
    state.records.clear();
    state.inflight.clear();
}
