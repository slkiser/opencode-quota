/**
 * Serves the Cursor account's usage through the `cursor.usage` RPC.
 *
 * Every Location's setup registers its own handler and watch over the shared
 * cache (`usage-cache.ts`), so a fetch by any session, Location or process
 * reaches every client through `changed`. Like Cursor IDE, nothing refreshes
 * while no client is watching: a turn end refreshes only after a client read
 * within the last ten minutes, and only for a session on a Cursor model.
 * While the display is off (`usage-ui.ts`) it reads no login and fetches nothing.
 */
import type { PluginContext } from "./types.js";
export interface CursorUsageService {
    /** A session's execution ended; refreshes usage for a Cursor session while a client watches. */
    readonly executionEnded: (sessionID: string) => void;
    /** The Cursor credential changed; clients receive the new account's usage. */
    readonly credentialChanged: () => void;
    readonly dispose: () => Promise<void>;
}
export declare function registerCursorUsage(ctx: Pick<PluginContext, "rpc" | "integration" | "session">, options?: {
    readonly now?: () => number;
    readonly cacheRoot?: string;
}): Promise<CursorUsageService | undefined>;
