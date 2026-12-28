/**
 * The usage state the OpenCode 2.x TUI shows, read from the server plugin's
 * `cursor.usage` RPC. Reactive through the host's own `solid-js`; the server's
 * shared cache keeps every client on one fetch.
 */
import { type Accessor } from "solid-js";
import type { UsageState } from "./usage-cache.js";
/** The server refreshes a watched snapshot after five minutes (`USAGE_REFRESH_MS`). */
export declare const USAGE_POLL_MS: number;
/** Relative reset times and the pace move with the clock. */
export declare const USAGE_CLOCK_MS = 30000;
/** The `cursor.usage` RPC client as the host's `client.rpc(definition)` returns it. */
export interface UsageClient {
    readonly get: (input: {
        readonly refresh?: boolean;
    }) => Promise<unknown>;
    readonly setEnabled: (input: {
        readonly enabled: boolean;
        readonly ifUnset?: boolean;
    }) => Promise<unknown>;
}
export interface UsageFeed {
    readonly state: Accessor<UsageState>;
    /** The server answered once: a host without the server plugin shows nothing. */
    readonly reached: Accessor<boolean>;
    /** The clock the relative times read, ticking every `USAGE_CLOCK_MS`. */
    readonly now: Accessor<number>;
    /** Reads the state; `refresh` asks the server to refetch unless its data is under 30 s old. */
    readonly load: (refresh?: boolean) => void;
    /** Reads anew after the event stream opened: a restarted server may have other settings. */
    readonly reconnected: () => void;
    /** Takes the state a `changed` event carries. */
    readonly changed: (data: unknown) => void;
    /** Turns the display on or off for every client of the server; `ifUnset` leaves an existing saved choice alone. */
    readonly setEnabled: (enabled: boolean, options?: {
        readonly ifUnset?: boolean;
    }) => void;
    readonly dispose: () => void;
}
/**
 * Reads now, then every `USAGE_POLL_MS`; the caller passes on the `changed`
 * event and reconnects. While the display is off the server answers without
 * fetching, and the event or a poll reports when it is on again. `onAnswer`
 * runs for every state the server reports, never for a failed call.
 */
export declare function createUsageFeed(client: UsageClient, onAnswer: (state: UsageState, fromSwitch: boolean) => void): UsageFeed;
