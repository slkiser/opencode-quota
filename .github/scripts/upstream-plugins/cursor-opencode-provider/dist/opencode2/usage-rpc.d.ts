/**
 * The `cursor.usage` RPC an OpenCode 2.x server exposes for the Cursor account
 * of its active connection. Plain JSON Schema, so callers need no SDK:
 *
 *   client.rpc(cursorUsageRpc).get({})              → UsageState
 *   client.rpc(cursorUsageRpc).get({ refresh: true }) refetches unless the
 *     snapshot is under 30 s old
 *   client.rpc(cursorUsageRpc).setEnabled({ enabled: false }) hides usage in
 *     every TUI and desktop window, as `/cursor-usage` does; with
 *     `ifUnset: true` only while no choice was ever saved on that server
 *   client.rpc(cursorUsageRpc).events.on("changed", (event) => event.data)
 *     follows changes until the connection ends; the TUI's `ctx.data.on` with
 *     `rpc.cursor.usage.changed` keeps going after a reconnect
 *
 * `UsageState` is `{ snapshot: CursorUsageSnapshot | null, error?, retryAt?, disabled? }`;
 * `disabled: true` while usage is hidden, when nothing is fetched.
 */
export declare const cursorUsageRpc: {
    readonly id: "cursor.usage";
    readonly methods: {
        readonly get: {
            readonly input: {
                readonly type: "object";
                readonly properties: {
                    readonly refresh: {
                        readonly type: "boolean";
                    };
                };
            };
            readonly output: {
                readonly type: "object";
                readonly properties: {
                    readonly snapshot: {};
                    readonly error: {
                        readonly type: "string";
                    };
                    readonly retryAt: {
                        readonly type: "number";
                    };
                    readonly disabled: {
                        readonly type: "boolean";
                    };
                };
                readonly required: readonly ["snapshot"];
            };
        };
        readonly setEnabled: {
            readonly input: {
                readonly type: "object";
                readonly properties: {
                    readonly enabled: {
                        readonly type: "boolean";
                    };
                    readonly ifUnset: {
                        readonly type: "boolean";
                    };
                };
                readonly required: readonly ["enabled"];
            };
            readonly output: {
                readonly type: "object";
                readonly properties: {
                    readonly snapshot: {};
                    readonly error: {
                        readonly type: "string";
                    };
                    readonly retryAt: {
                        readonly type: "number";
                    };
                    readonly disabled: {
                        readonly type: "boolean";
                    };
                };
                readonly required: readonly ["snapshot"];
            };
        };
    };
    readonly events: {
        readonly changed: {
            readonly schema: {
                readonly type: "object";
                readonly properties: {
                    readonly snapshot: {};
                    readonly error: {
                        readonly type: "string";
                    };
                    readonly retryAt: {
                        readonly type: "number";
                    };
                    readonly disabled: {
                        readonly type: "boolean";
                    };
                };
                readonly required: readonly ["snapshot"];
            };
        };
    };
};
export default cursorUsageRpc;
export type { CursorUsageSnapshot, UsageLane, UsageExtra, UsagePlan } from "../usage-limits.js";
export type { UsageState } from "../usage-cache.js";
