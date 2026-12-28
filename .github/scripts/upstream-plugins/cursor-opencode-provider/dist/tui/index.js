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
import { createElement, spread } from "@opentui/solid";
import { createMemo, createSignal } from "solid-js";
import { cursorUsageRpc } from "../opencode2/usage-rpc.js";
import { CURSOR_PROVIDER_ID } from "../shared.js";
import { createUsageFeed } from "../usage-feed.js";
import { usageStatusLine, usageView } from "../usage-format.js";
/** Bar cells, inside the sidebar's 42 columns and its padding. */
const BAR_WIDTH = 36;
const CHANGED_EVENT = `rpc.${cursorUsageRpc.id}.changed`;
export const USAGE_SETTINGS_KEY = "cursor.usage";
const plugin = {
    id: "cursor.usage",
    setup(ctx) {
        const [settings, updateSettings] = ctx.storage.store(USAGE_SETTINGS_KEY, { initial: { open: true } });
        const open = () => settings.open !== false;
        const client = ctx.client.rpc(cursorUsageRpc);
        /** Dropped here even when the settings file cannot be written. */
        const [oldHideDropped, setOldHideDropped] = createSignal(false);
        const oldHide = () => settings.enabled === false && !oldHideDropped();
        const dropOldHide = () => {
            setOldHideDropped(true);
            void updateSettings((draft) => { draft.enabled = true; })
                .catch((error) => console.error("Failed to persist Cursor usage display state", error));
        };
        let asked = false;
        const { state, reached, now, load, reconnected, changed, setEnabled, dispose } = createUsageFeed(client, (answer, fromSwitch) => {
            if (!oldHide())
                return;
            // Either the server already reports hidden, or our `ifUnset` hand-over settled
            // (preserving any explicit show already saved on the server if settings could
            // not be written). Until then this TUI stays hidden, and the next start asks again.
            if (answer.disabled || fromSwitch)
                return dropOldHide();
            if (asked)
                return;
            asked = true;
            setEnabled(false, { ifUnset: true });
        });
        const disposeConnected = ctx.data.on("server.connected", reconnected);
        const disposeChanged = ctx.data.on(CHANGED_EVENT, (event) => changed(event.data));
        const enabled = () => !oldHide() && state().disabled !== true;
        const toggle = () => {
            const next = !enabled();
            if (oldHide())
                dropOldHide();
            setEnabled(next);
        };
        const isCursorSession = (sessionID) => sessionID !== undefined && ctx.data.session.get(sessionID)?.model?.providerID === CURSOR_PROVIDER_ID;
        const color = (tone) => {
            const text = ctx.theme.text;
            if (tone === "danger")
                return text.feedback.error.base;
            if (tone === "warning")
                return text.feedback.warning.base;
            return tone === "normal" ? text.base : text.muted;
        };
        /** A node with props; `children` may be a value, a node, an array or an accessor. */
        const node = (tag, props) => {
            const element = createElement(tag);
            spread(element, props);
            return element;
        };
        const textNode = (line) => node("text", {
            get fg() { return color(line().tone); },
            children: () => line().text,
        });
        const fillColor = (tone) => tone === "normal" ? ctx.theme.text.action.primary.base : color(tone);
        /** CodexBar's card: title and reset on one row, the bar, then pace and daily share. */
        const cardNode = (card) => {
            const filled = Math.round(card.leftPercent / 100 * BAR_WIDTH);
            return node("box", {
                children: [
                    node("box", {
                        flexDirection: "row",
                        gap: 1,
                        children: [
                            node("text", {
                                get fg() { return color(card.tone === "normal" ? "normal" : card.tone); },
                                flexGrow: 1,
                                flexShrink: 1,
                                minWidth: 0,
                                wrapMode: "none",
                                truncate: true,
                                children: node("b", { children: card.title }),
                            }),
                            ...(card.reset
                                ? [node("text", { get fg() { return ctx.theme.text.muted; }, flexShrink: 0, wrapMode: "none", children: card.reset })]
                                : []),
                        ],
                    }),
                    node("text", {
                        wrapMode: "none",
                        children: [
                            node("span", { get style() { return { fg: fillColor(card.tone) }; }, children: "━".repeat(filled) }),
                            node("span", { get style() { return { fg: ctx.theme.text.muted }; }, children: "─".repeat(BAR_WIDTH - filled) }),
                        ],
                    }),
                    ...card.details.map((line) => textNode(() => line)),
                ],
            });
        };
        /** CodexBar's cost grid: two cells to a row, a muted label over its value. */
        const metricsNode = (metrics) => {
            const cell = (metric) => node("box", {
                flexGrow: 1,
                flexBasis: 0,
                minWidth: 0,
                children: [
                    node("text", { get fg() { return ctx.theme.text.muted; }, wrapMode: "none", truncate: true, children: metric.label }),
                    node("text", {
                        get fg() { return ctx.theme.text.base; },
                        wrapMode: "none",
                        truncate: true,
                        children: metric.emphasis ? node("b", { children: metric.value }) : metric.value,
                    }),
                ],
            });
            const rows = [];
            for (let index = 0; index < metrics.length; index += 2) {
                const pair = metrics.slice(index, index + 2);
                rows.push(node("box", {
                    flexDirection: "row",
                    gap: 2,
                    // An odd last cell keeps the left column's width.
                    children: pair.length === 2 ? pair.map(cell) : [cell(pair[0]), node("box", { flexGrow: 1, flexBasis: 0 })],
                }));
            }
            return node("box", { children: rows });
        };
        /** Collapsible like OpenCode's MCP section: the title toggles, a collapsed title keeps the lanes. */
        const sidebarBlock = () => {
            const view = createMemo(() => usageView(state(), now()));
            const header = node("box", {
                flexDirection: "row",
                gap: 1,
                onMouseDown: () => {
                    void updateSettings((draft) => { draft.open = draft.open === false; })
                        .catch((error) => console.error("Failed to persist Cursor usage sidebar state", error));
                },
                children: [
                    node("text", { get fg() { return ctx.theme.text.base; }, children: () => open() ? "▼" : "▶" }),
                    node("text", {
                        get fg() { return ctx.theme.text.base; },
                        children: [
                            node("b", { children: "Cursor Usage" }),
                            node("span", {
                                get style() { return { fg: ctx.theme.text.muted }; },
                                children: () => {
                                    const current = view();
                                    if (!open())
                                        return current.summary ? ` (${current.summary})` : "";
                                    return current.plan ? ` · ${current.plan}` : "";
                                },
                            }),
                        ],
                    }),
                ],
            });
            // One blank row between the title, each card and the closing lines.
            return node("box", {
                gap: 1,
                children: () => {
                    if (!open())
                        return [header];
                    const current = view();
                    return [
                        header,
                        ...current.cards.map(cardNode),
                        ...(current.metrics.length > 0 ? [metricsNode(current.metrics)] : []),
                        ...(current.lines.length > 0 ? [node("box", { children: current.lines.map((line) => textNode(() => line)) })] : []),
                    ];
                },
            });
        };
        const disposeSidebar = ctx.ui.slot({
            append: "sidebar.content",
            render: (input) => {
                const shown = createMemo(() => enabled() && reached() && (state().snapshot !== null || isCursorSession(input.sessionID)));
                return createMemo(() => shown() ? sidebarBlock() : null);
            },
        });
        const disposeFooter = ctx.ui.slot({
            append: "prompt.footer.status",
            render: (input) => {
                const line = createMemo(() => enabled() && isCursorSession(input.sessionID) ? usageStatusLine(state()) : undefined);
                const shown = createMemo(() => line() !== undefined);
                return createMemo(() => shown() ? textNode(() => line() ?? { text: "", tone: "muted" }) : null);
            },
        });
        ctx.keymap.layer(() => ({
            // The default mode, `base`, ends while the prompt completes a slash command or the palette is open.
            mode: "global",
            commands: [
                {
                    id: "cursor.usage.toggle",
                    title: enabled() ? "Hide Cursor usage" : "Show Cursor usage",
                    group: "Cursor",
                    palette: true,
                    slash: { name: "cursor-usage" },
                    run: toggle,
                },
                {
                    id: "cursor.usage.refresh",
                    title: "Refresh Cursor usage",
                    group: "Cursor",
                    palette: true,
                    enabled: enabled,
                    run: () => load(true),
                },
            ],
        }));
        return () => {
            disposeConnected();
            disposeChanged();
            dispose();
            disposeSidebar();
            disposeFooter();
        };
    },
};
export default plugin;
