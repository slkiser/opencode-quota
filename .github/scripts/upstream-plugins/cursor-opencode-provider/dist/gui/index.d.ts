/**
 * OpenCode 2.x desktop app entry (`./gui-experimental`): the Cursor account's
 * usage as a composer pill on a session using a Cursor model, the pill text
 * the TUI footer's lanes, and CodexBar's cards and cost grid in the pill's
 * popover. Data comes from the server plugin's `cursor.usage` RPC, like the TUI.
 *
 * The app evaluates one prebuilt CommonJS file that may require only the
 * modules it provides, so `bun build` bundles this entry with the plain
 * formatters and keeps the host's `solid-js` external. It imports no host
 * plugin SDK: the default export is the plain definition `Plugin.define`
 * returns, and registries are named by the ids the app keys them by
 * (opencode `packages/plugin/src/gui/registries.ts`). The app's own switch in
 * Settings › Extensions › Plugins turns the display off.
 */
import { cursorUsageRpc } from "../opencode2/usage-rpc.js";
import { type UsageClient } from "../usage-feed.js";
import { type UsageView } from "../usage-format.js";
interface RegistryToken {
    readonly kind: "registry";
    readonly id: string;
}
/** The window registries this entry contributes to, by the ids the app's `Registry.define` gives them. */
export declare const GUI_REGISTRY: {
    readonly command: {
        readonly kind: "registry";
        readonly id: "command";
    };
    readonly composerPill: {
        readonly kind: "registry";
        readonly id: "composer-pill";
    };
    readonly style: {
        readonly kind: "registry";
        readonly id: "style";
    };
};
type PillTone = "success" | "warning" | "danger";
/** What a composer pill's `show` and `menu` receive: read fields where used, never destructured. */
export interface PillInput {
    readonly screen: {
        readonly composer: {
            readonly model: () => {
                readonly providerID: string;
            } | undefined;
        };
    };
}
export interface PillView {
    readonly label: string;
    readonly icon?: string;
    readonly tone?: PillTone;
    readonly title?: string;
}
export interface ComposerPill {
    readonly id: string;
    readonly show: (input: PillInput) => PillView | undefined;
    readonly menu: (input: PillInput) => Node;
}
export interface GuiCommand {
    readonly id: string;
    readonly title: string;
    readonly group?: string;
    readonly run: () => void;
}
/** The window context this entry uses (opencode `packages/plugin/src/gui/context.ts`). */
export interface GuiContext {
    /** The client of the app's own server; a new object after that server restarts. */
    readonly client: {
        readonly rpc: (definition: typeof cursorUsageRpc) => UsageClient;
    };
    readonly add: (registry: RegistryToken, item: unknown) => () => void;
}
/** The popover's content: the TUI sidebar section, expanded. */
export declare function usageNodes(view: UsageView): Node[];
declare const plugin: {
    setup(ctx: GuiContext): () => void;
};
export default plugin;
