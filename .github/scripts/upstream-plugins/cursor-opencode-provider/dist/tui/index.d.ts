/**
 * OpenCode 2.x TUI plugin: the Cursor account's usage in the session sidebar
 * and, for a session on a Cursor model, one line in the prompt footer. Data
 * comes from the server plugin's `cursor.usage` RPC; its shared cache keeps
 * every session, TUI and process on one fetch.
 *
 * Plain TypeScript over the host-provided `@opentui/solid` and `solid-js`
 * modules, so `tsc` builds it without a JSX transform. Exported as plain
 * `{ id, setup }`, importing no host plugin SDK.
 *
 * The `/cursor-usage` command (also in the palette) turns the display on and
 * off through the server's switch (`usage-ui.ts`), which every TUI and desktop
 * window follows. While off, the TUI renders nothing.
 */
import { cursorUsageRpc } from "../opencode2/usage-rpc.js";
import { type UsageClient } from "../usage-feed.js";
declare const CHANGED_EVENT: "rpc.cursor.usage.changed";
type Color = unknown;
interface TuiTheme {
    readonly text: {
        readonly base: Color;
        readonly muted: Color;
        readonly action: {
            readonly primary: {
                readonly base: Color;
            };
        };
        readonly feedback: {
            readonly warning: {
                readonly base: Color;
            };
            readonly error: {
                readonly base: Color;
            };
        };
    };
}
type SlotClaim = {
    readonly append: "sidebar.content";
    readonly render: (input: {
        readonly sessionID: string;
    }) => unknown;
} | {
    readonly append: "prompt.footer.status";
    readonly render: (input: {
        readonly sessionID?: string;
    }) => unknown;
};
interface KeymapCommand {
    readonly id: string;
    readonly title: string;
    readonly group?: string;
    readonly enabled?: boolean | (() => boolean);
    readonly palette?: true;
    readonly slash?: {
        readonly name: string;
    };
    readonly run: () => void;
}
/** The TUI plugin context this plugin uses (opencode `packages/plugin/src/tui/context.ts`). */
export interface TuiContext {
    readonly client: {
        readonly rpc: (definition: typeof cursorUsageRpc) => UsageClient;
    };
    readonly data: {
        /**
         * Every server event, across reconnects, each of which opens with
         * `server.connected`. An RPC client's own `events.on` ends with the connection.
         */
        readonly on: (type: "server.connected" | typeof CHANGED_EVENT, handler: (event: {
            readonly data?: unknown;
        }) => void) => () => void;
        readonly session: {
            readonly get: (sessionID: string) => {
                readonly model?: {
                    readonly providerID: string;
                };
            } | undefined;
        };
    };
    readonly theme: TuiTheme;
    readonly keymap: {
        readonly layer: (factory: () => {
            readonly mode: "global";
            readonly commands: readonly KeymapCommand[];
        }) => void;
    };
    readonly storage: {
        readonly store: <Value extends object>(key: string, options: {
            readonly initial: Value;
        }) => readonly [Value, (mutation: (draft: Value) => void) => Promise<void>];
    };
    readonly ui: {
        readonly slot: (claim: SlotClaim) => () => void;
    };
}
export interface UsageSettings {
    /** `false`: hidden by a version that kept the switch here; counts until the server took it over. */
    enabled?: boolean;
    /** The sidebar section is expanded; absent (older settings) means expanded. */
    open?: boolean;
}
export declare const USAGE_SETTINGS_KEY = "cursor.usage";
declare const plugin: {
    id: string;
    setup(ctx: TuiContext): () => void;
};
export default plugin;
