/**
 * The usage state an OpenCode 2.x client shows, read from the server plugin's
 * `cursor.usage` RPC: the TUI entry and the desktop entry share it. Reactive
 * through the host's own `solid-js`; the server's shared cache keeps every
 * client on one fetch.
 */
import { type Accessor } from "solid-js";
import type { UsageState } from "./usage-cache.js";
/** The server refreshes a watched snapshot after five minutes (`USAGE_REFRESH_MS`). */
export declare const USAGE_POLL_MS: number;
/** Relative reset times and the pace move with the clock. */
export declare const USAGE_CLOCK_MS = 30000;
/** The `cursor.usage` RPC client as both hosts' `client.rpc(definition)` returns it. */
export interface UsageClient {
    readonly get: (input: {
        readonly refresh?: boolean;
    }) => Promise<unknown>;
    readonly events: {
        readonly on: (name: "changed", handler: (event: {
            readonly data?: unknown;
        }) => void) => () => void;
    };
}
export interface UsageFeed {
    readonly state: Accessor<UsageState>;
    /** The server answered once: a host without the server plugin shows nothing. */
    readonly reached: Accessor<boolean>;
    /** The clock the relative times read, ticking every `USAGE_CLOCK_MS`. */
    readonly now: Accessor<number>;
    /** Reads the state; `refresh` asks the server to refetch unless its data is under 30 s old. */
    readonly load: (refresh?: boolean) => void;
    /** Restarts the clock after the display was turned back on, and reads. */
    readonly resume: () => void;
    readonly dispose: () => void;
}
/**
 * Reads now, then every `USAGE_POLL_MS` while `enabled`, and follows the
 * `changed` event once the RPC answered (before the server registers it, the
 * client's event stream can end for good). `client` is read on every call: a
 * new client object (the desktop app's server restarted) is subscribed again.
 */
export declare function createUsageFeed(client: () => UsageClient, enabled: Accessor<boolean>): UsageFeed;
