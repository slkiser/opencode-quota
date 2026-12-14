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
import { createRenderEffect } from "solid-js";
import { cursorUsageRpc } from "../opencode2/usage-rpc.js";
import { CURSOR_PROVIDER_ID } from "../shared.js";
import { createUsageFeed } from "../usage-feed.js";
import { usageStatusLine, usageView, } from "../usage-format.js";
/** The window registries this entry contributes to, by the ids the app's `Registry.define` gives them. */
export const GUI_REGISTRY = {
    command: { kind: "registry", id: "command" },
    composerPill: { kind: "registry", id: "composer-pill" },
    style: { kind: "registry", id: "style" },
};
/** The app's theme variables, so the popover follows light, dark and custom themes. */
const STYLE = `
[data-component="cursor-usage"] {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 4px 8px 8px;
  font-size: 13px;
  line-height: var(--line-height-base);
  color: var(--v2-text-text-base);
}
[data-component="cursor-usage"] :is(p, dl, dd) { margin: 0; }
[data-component="cursor-usage"] [data-slot="header"] { font-weight: var(--font-weight-medium); }
[data-component="cursor-usage"] [data-slot="row"] { display: flex; gap: 8px; align-items: baseline; }
[data-component="cursor-usage"] [data-slot="title"] { flex: 1; min-width: 0; font-weight: var(--font-weight-medium); }
[data-component="cursor-usage"] [data-slot="bar"] {
  height: 4px;
  margin: 4px 0;
  border-radius: 2px;
  overflow: hidden;
  background: var(--v2-border-border-base);
}
[data-component="cursor-usage"] [data-slot="fill"] { height: 100%; background: var(--v2-text-text-accent); }
[data-component="cursor-usage"] [data-tone="muted"] { color: var(--v2-text-text-muted); }
[data-component="cursor-usage"] [data-tone="warning"] { color: var(--v2-state-fg-warning); }
[data-component="cursor-usage"] [data-tone="danger"] { color: var(--v2-state-fg-danger); }
[data-component="cursor-usage"] [data-slot="fill"][data-tone="warning"] { background: var(--v2-state-fg-warning); }
[data-component="cursor-usage"] [data-slot="fill"][data-tone="danger"] { background: var(--v2-state-fg-danger); }
[data-component="cursor-usage"] [data-slot="metrics"] { display: grid; grid-template-columns: 1fr 1fr; gap: 8px 16px; }
[data-component="cursor-usage"] dt { color: var(--v2-text-text-muted); }
[data-component="cursor-usage"] dd[data-emphasis] { font-weight: var(--font-weight-medium); }
`;
function element(tag, attributes = {}, children = []) {
    const node = document.createElement(tag);
    for (const [name, value] of Object.entries(attributes))
        node.setAttribute(name, value);
    node.append(...children);
    return node;
}
function lineNode(line) {
    return element("p", { "data-tone": line.tone }, [line.text]);
}
/** CodexBar's card: title and reset on one row, the bar, then pace and daily share. */
function cardNode(card) {
    const fill = element("div", { "data-slot": "fill", "data-tone": card.tone });
    fill.style.width = `${card.leftPercent}%`;
    return element("section", { "data-slot": "card" }, [
        element("div", { "data-slot": "row" }, [
            element("span", { "data-slot": "title", "data-tone": card.tone }, [card.title]),
            ...(card.reset ? [element("span", { "data-tone": "muted" }, [card.reset])] : []),
        ]),
        element("div", { "data-slot": "bar", role: "presentation" }, [fill]),
        ...card.details.map(lineNode),
    ]);
}
/** CodexBar's cost grid: two cells to a row, a muted label over its value. */
function metricsNode(metrics) {
    return element("dl", { "data-slot": "metrics" }, metrics.map((metric) => element("div", {}, [
        element("dt", {}, [metric.label]),
        element("dd", metric.emphasis ? { "data-emphasis": "" } : {}, [metric.value]),
    ])));
}
/** The popover's content: the TUI sidebar section, expanded. */
export function usageNodes(view) {
    return [
        element("p", { "data-slot": "header" }, [
            "Cursor Usage",
            ...(view.plan ? [element("span", { "data-tone": "muted" }, [` · ${view.plan}`])] : []),
        ]),
        ...view.cards.map(cardNode),
        ...(view.metrics.length > 0 ? [metricsNode(view.metrics)] : []),
        ...(view.lines.length > 0 ? [element("div", {}, view.lines.map(lineNode))] : []),
    ];
}
function pillTone(tone) {
    return tone === "warning" || tone === "danger" ? tone : undefined;
}
const plugin = {
    setup(ctx) {
        // `rpc` builds a new client each call; one per server client keeps one subscription.
        const clients = new WeakMap();
        const client = () => {
            const server = ctx.client;
            let usage = clients.get(server);
            if (!usage)
                clients.set(server, usage = server.rpc(cursorUsageRpc));
            return usage;
        };
        const feed = createUsageFeed(client, () => true);
        ctx.add(GUI_REGISTRY.style, STYLE);
        const pill = {
            id: "usage",
            show: (input) => {
                if (!feed.reached() || input.screen.composer.model()?.providerID !== CURSOR_PROVIDER_ID)
                    return undefined;
                const line = usageStatusLine(feed.state());
                const tone = pillTone(line?.tone);
                return {
                    label: line?.text ?? "Cursor usage",
                    icon: "status",
                    title: "Cursor usage",
                    ...(tone ? { tone } : {}),
                };
            },
            menu: () => {
                const root = element("div", { "data-component": "cursor-usage" });
                createRenderEffect(() => { root.replaceChildren(...usageNodes(usageView(feed.state(), feed.now()))); });
                return root;
            },
        };
        ctx.add(GUI_REGISTRY.composerPill, pill);
        const refresh = {
            id: "usage.refresh",
            title: "Refresh Cursor usage",
            group: "Cursor",
            run: () => feed.load(true),
        };
        ctx.add(GUI_REGISTRY.command, refresh);
        return feed.dispose;
    },
};
export default plugin;
