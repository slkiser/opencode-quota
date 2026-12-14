/**
 * The `cursor.usage` RPC an OpenCode 2.x server exposes for the Cursor account
 * of its active connection. Plain JSON Schema, so callers need no SDK:
 *
 *   client.rpc(cursorUsageRpc).get({})              → UsageState
 *   client.rpc(cursorUsageRpc).get({ refresh: true }) refetches unless the
 *     snapshot is under 30 s old
 *   client.rpc(cursorUsageRpc).events.on("changed", (event) => event.data)
 *
 * `UsageState` is `{ snapshot: CursorUsageSnapshot | null, error?, retryAt? }`.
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
                };
                readonly required: readonly ["snapshot"];
            };
        };
    };
};
export default cursorUsageRpc;
export type { CursorUsageSnapshot, UsageLane, UsageExtra, UsagePlan } from "../usage-limits.js";
export type { UsageState } from "../usage-cache.js";
