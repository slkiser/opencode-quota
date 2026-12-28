/**
 * OpenCode 2.6+ desktop app entry (`./gui-experimental`, Psychoscript
 * `plugin.toml` + `init.js`, contract 1.22): the Cursor account's usage as a
 * composer pill on a session using a Cursor model, the pill text the TUI
 * footer's lanes, and CodexBar's cards and cost grid in the pill's popover.
 * Data comes from the server plugin's `cursor.usage` RPC (`server-rpc`
 * capability) and live `rpc.cursor.usage.changed` events.
 *
 * The desktop app evaluates one CommonJS bundle (`dist/gui-experimental/init.js`)
 * that requires only the host's virtual `@opencode/plugin` and `@opencode/ui`
 * modules. `/cursor-usage` flips the server's display switch (`usage-ui.ts`),
 * which the TUI follows too; the app's own switch in Settings › Extensions ›
 * Plugins unloads this plugin.
 */
import { type DesktopWindowContext } from "@opencode/plugin";
import { type DesktopUiNode } from "@opencode/ui";
import type { UsageState } from "../usage-cache.js";
import { type UsageView } from "../usage-format.js";
/** The server refreshes a watched snapshot after five minutes (`USAGE_REFRESH_MS`). */
export declare const DESKTOP_USAGE_POLL_MS: number;
/** Relative reset times and the pace move with the clock. */
export declare const DESKTOP_USAGE_CLOCK_MS = 30000;
/** Desktop waits ten minutes by default, and one hung call would hold back every poll. */
export declare const DESKTOP_USAGE_TIMEOUT_S = 60;
/**
 * Unwraps the JSON body returned by `Server.RpcAsync("cursor.usage", "get", ...)`:
 * OpenCode's HTTP RPC endpoint wraps the method return value under `{ output }`,
 * and intermediate envelopes may nest it under `{ data: { output } }`.
 */
export declare function unwrapRpcUsageState(value: unknown): UsageState | undefined;
/** Unwraps `event.data` from `Server.OnEvent("rpc.cursor.usage.changed")`. */
export declare function unwrapEventUsageState(value: unknown): UsageState | undefined;
/** The composer pill popover's content: header, lane cards, cost grid, and extra/status lines. */
export declare function renderUsagePopover(view: UsageView, dir: "ltr" | "rtl", onRefresh: () => void): DesktopUiNode;
export declare function setupDesktopUsage(ctx: DesktopWindowContext): void;
declare const _default: {
    readonly __half?: "window" | "app";
    readonly __setup?: (ctx: DesktopWindowContext) => void;
};
export default _default;
