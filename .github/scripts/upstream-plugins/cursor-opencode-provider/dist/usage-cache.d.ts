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
import { type CursorUsageSnapshot } from "./usage-limits.js";
export declare const USAGE_FRESH_MS = 30000;
export declare const USAGE_REFRESH_MS = 300000;
export declare const USAGE_RETRY_MS = 1800000;
declare const RECORD_VERSION = 1;
/**
 * Thrown by a fetch whose renewed credential belongs to another account: its
 * usage is not this account's, so nothing is stored and the read rejects.
 * Recognize it with `isUsageAccountChanged`: a read shared through
 * `processShared` rejects with the class of whichever package copy fetched.
 */
export declare class UsageAccountChangedError extends Error {
    readonly code = "cursor_usage_account_changed";
    constructor();
}
/** Whether `error` is any package copy's `UsageAccountChangedError`. */
export declare function isUsageAccountChanged(error: unknown): boolean;
export interface UsageRecord {
    readonly version: typeof RECORD_VERSION;
    /** Strictly increasing per account; decides which record is newer. */
    readonly updatedAt: number;
    readonly snapshot?: CursorUsageSnapshot;
    readonly error?: string;
    readonly retryAt?: number;
}
/** What clients receive: the latest snapshot, and the last failure while it backs off. */
export interface UsageState {
    readonly snapshot: CursorUsageSnapshot | null;
    readonly error?: string;
    readonly retryAt?: number;
    /** Usage display is off (`usage-ui.ts`): nothing was read, and clients show nothing. */
    readonly disabled?: true;
}
export interface UsageReadOptions {
    /** Oldest snapshot age that needs no fetch. */
    readonly maxAgeMs: number;
    readonly fetch: (token: string) => Promise<CursorUsageSnapshot>;
    /** Fetch even while a failure backs off (an explicit refresh). */
    readonly ignoreBackoff?: boolean;
    readonly now?: () => number;
    readonly cacheRoot?: string;
}
/** Re-reads what its owner follows; `active` turns false once the owner stops watching. */
type DirectoryListener = (active: () => boolean) => Promise<void>;
export declare function usageAccountKey(token: string): {
    readonly key: string;
    readonly persistent: boolean;
};
/**
 * The account's usage, fetching first when the latest record is older than
 * `maxAgeMs` and no failure backs off. Concurrent callers in one process share
 * one fetch; another process's fetch is not awaited.
 */
export declare function readUsage(token: string, options: UsageReadOptions): Promise<UsageState>;
/**
 * Calls `onChange` whenever another writer (this process or another) stores a
 * newer record for the token's account. Returns the disposer. File events
 * report changes at once; a periodic re-read catches any they miss.
 */
export declare function watchUsage(token: string, onChange: (state: UsageState) => void, options?: {
    readonly cacheRoot?: string;
    readonly now?: () => number;
}): () => void;
/** Calls `listener` after a file event in the usage directory, and periodically. Returns the disposer. */
export declare function watchUsageDirectory(listener: DirectoryListener, options?: {
    readonly cacheRoot?: string;
}): () => void;
/** Drops in-process records and watches (tests). */
export declare function resetUsageCacheForTests(): void;
export {};
