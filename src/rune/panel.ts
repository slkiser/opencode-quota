import { en } from "../gui/i18n.js";
import {
  panelView,
  pickedGroups,
  type PickedGroup,
  type SurfaceGroup,
} from "../gui/surfaces-model.js";
import { sliceColumns } from "../view/columns.js";
import { sidebarItems } from "../view/select.js";
import { sidebarTitle } from "../view/text.js";
import type { RuneNode } from "./host-types.js";
import { details, grid, points, quotaRow, track, type Decorate } from "./rows.js";
import type { createSideWidth } from "./side-width.js";
import type { Desktop, Screen } from "./surfaces.js";
import { body, ink, ui } from "./theme.js";

export type PanelEditing = {
  heading(
    group: SurfaceGroup,
    part: "account" | "provider" | "error" | "value",
    node: RuneNode,
  ): RuneNode;
  block(group: SurfaceGroup, node: RuneNode): RuneNode;
  provider(group: SurfaceGroup | PickedGroup, node: RuneNode): RuneNode;
  row(group: SurfaceGroup, id: string, render: (decorate: Decorate) => RuneNode): RuneNode;
  divider(next: SurfaceGroup, node: RuneNode): RuneNode;
  session(node: RuneNode): RuneNode;
};

export function expanded(screen: Screen, width: number, edit?: PanelEditing) {
  const { snapshot, settings } = screen;
  const message = screen.message ? [ui.text(screen.message, { color: "text-weak" })] : [];
  if (!snapshot) return message;
  const panel = panelView(snapshot, settings, Date.now());
  const sizes = grid(
    panel.groups.flatMap((group) => group.rows),
    width,
  );
  function provider(group: SurfaceGroup) {
    const field = (part: "account" | "provider" | "error" | "value", node: RuneNode) =>
      edit ? edit.heading(group, part, node) : node;
    const heading = [
      field(
        "provider",
        ui.text(group.name, { ...body, weight: "semibold", color: ink(settings, "provider") }),
      ),
    ];
    if (group.account)
      heading.push(
        field("account", ui.text(group.account, { ...body, color: ink(settings, "account") })),
      );
    const state = group.error ?? (group.unchecked ? en["panel.notChecked"] : undefined);
    const extra: RuneNode[] = [];
    if (state) {
      const line = group.error && points(group.error) > width / 2 ? extra : heading;
      line.push(
        field(
          group.error ? "error" : "value",
          ui.text(state, {
            ...body,
            wrap: true,
            color: ink(settings, group.error ? "error" : "value"),
          }),
        ),
      );
    }
    const header = ui.col({ w: "full" }, [
      ui.row({ w: "full", align: "center", wrap: true, gap: 6, pb: 2 }, heading),
      ...extra,
    ]);
    const block = ui.col({ w: "full" }, [
      edit ? edit.provider(group, header) : header,
      ...group.rows.map((row) =>
        edit
          ? edit.row(group, row.id, (decorate) =>
              quotaRow(settings, row, sizes, undefined, decorate),
            )
          : quotaRow(settings, row, sizes),
      ),
    ]);
    return edit ? edit.block(group, block) : block;
  }
  const items = sidebarItems(
    panel.groups,
    settings.sidebar.providerOrder,
    (group) => group.providerId,
  );
  const nodes = items.map((item, index) => {
    if (item.kind === "providers")
      return ui.col(
        { gap: 10 * settings.layout.providerGap, w: "full" },
        item.groups.map(provider),
      );
    const color = ink(settings, "separator");
    const line = ui.divider?.({ w: "full", color }) ?? ui.box({ w: "full", h: 1, fill: color });
    const next = items[index + 1];
    return edit && next?.kind === "providers" && next.groups[0]
      ? edit.divider(next.groups[0], line)
      : line;
  });
  if (!nodes.length) nodes.push(ui.text(en["limits.none"], { color: "text-weak" }));
  if (items[0]?.kind === "divider") nodes.push(...message);
  else nodes.unshift(...message);
  if (panel.session) {
    const line = ui.row({ gap: 6, wrap: true }, [
      ui.text(en["panel.session"], {
        ...body,
        weight: "semibold",
        color: ink(settings, "label"),
      }),
      ui.text(panel.session, { ...body, color: ink(settings, "value") }),
    ]);
    nodes.push(edit ? edit.session(line) : line);
  }
  if (panel.lowCache)
    nodes.push(ui.text(panel.lowCache, { ...body, color: ink(settings, "warning") }));
  return nodes;
}

const railLabels: Record<string, string> = {
  copilot: "GH",
  "github copilot": "GH",
  openai: "OAI",
  codex: "OAI",
  "openai/codex": "OAI",
  claude: "ANT",
  gemini: "Gem",
  anthropic: "ANT",
  "anthropic-api": "API",
  openrouter: "OR",
  cursor: "CUR",
  commandcode: "CMD",
  "alibaba-coding-plan": "Ali C",
  "alibaba-token-plan": "Ali T",
  "google-gemini-cli": "Gem",
  "google-agy": "AGY",
  "google-agy-acp": "ACP",
  "google-ai-plan": "GAI",
  "minimax-coding-plan": "MM",
  "minimax-china-coding-plan": "MM CN",
  "kimi-code-plan-global": "Kimi",
  "kimi-code-plan-cn": "K CN",
  deepseek: "DS",
  xiaomi: "MiMo",
  "opencode-go": "Go",
  opencode: "Zen",
  "ollama-cloud": "Oll",
  "quota-providers": "Ext",
};
function railNames(groups: PickedGroup[]) {
  function fit(base: string, suffix = "") {
    let length = Math.max(0, 5 - suffix.length);
    while (length > 0 && points(sliceColumns(base, length) + suffix) > 44) length--;
    return sliceColumns(base, length) + suffix;
  }
  const names = groups.map(({ providerId, name }) => {
    const id = providerId.toLowerCase();
    const suffix = id.startsWith("ext-") ? id.slice(id.lastIndexOf("-") + 1) : id;
    const alias = [id, suffix, name.trim().toLowerCase()].find((key) =>
      Object.hasOwn(railLabels, key),
    );
    return fit(alias ? railLabels[alias] : name);
  });
  const taken = new Set(names);
  return names.map((name) => {
    if (names.indexOf(name) === names.lastIndexOf(name)) return name;
    let number = 1;
    while (taken.has(fit(name, String(number)))) number++;
    const label = fit(name, String(number));
    taken.add(label);
    return label;
  });
}

export function rail(screen: Screen, toggle: () => void, edit?: PanelEditing) {
  const { snapshot, settings } = screen;
  const groups =
    snapshot && (edit || settings.collapsed.show)
      ? pickedGroups(snapshot, settings, "collapsed", Date.now(), { percent: "number" })
      : [];
  const names = railNames(groups);
  return ui.col(
    {
      gap: 10,
      px: 4,
      py: 4,
      w: "full",
      align: "center",
      maxW: edit ? undefined : 52,
      scrollY: !edit,
      h: edit ? undefined : "full",
    },
    [
      ...(edit
        ? []
        : [
            ui.button({
              text: "›",
              label: "Expand quota",
              size: "small",
              variant: "ghost",
              onPress: toggle,
            }),
          ]),
      ...groups.map((group, index) => {
        const { row, error } = group;
        const help = details(group);
        const bar = row && track(settings, row, 40);
        const entry = ui.col(
          {
            w: 44,
            align: "center",
            gap: 3,
            label: help,
            help,
            ...(edit
              ? {}
              : { onPress: toggle, hover: "surface-hover", radius: 4, cursor: "pointer" as const }),
          },
          [
            ui.text(names[index], { size: 11, noWrap: true, color: ink(settings, "provider") }),
            ui.text(error ? "⚠" : (row?.value ?? "—"), {
              size: 11,
              tabular: true,
              noWrap: true,
              maxW: 44,
              truncate: row?.percent === undefined,
              color: ink(
                settings,
                error ? "error" : row?.percent === undefined ? "value" : "percent",
                row,
              ),
            }),
            ...(bar ? [bar] : []),
          ],
        );
        return edit ? edit.provider(group, entry) : entry;
      }),
      ...(screen.message
        ? [ui.text("…", { size: 11, help: screen.message, label: screen.message })]
        : []),
    ],
  );
}

export function addPanel(desktop: Desktop, side: ReturnType<typeof createSideWidth>) {
  const { ctx, layout, current, quotaSurface } = desktop;
  // Rune silently declines compact mode for a split or shared side pane.
  // Keep a local rail until Rune confirms it, then follow native divider drags.
  let localRail: Screen["preferences"] | undefined;
  const panel = ctx.AddPanel({
    id: "quota",
    title: en["panel.tab"],
    icon: "window-analytics",
    enabled: (sessionId) => quotaSurface({ sessionId })?.settings.sidebar.show === true,
    // The same tab can return with identical render props after another tab held the pane.
    onFocus: () => panel.Refresh(),
    render(view, props) {
      const screen = quotaSurface(props);
      if (!screen?.sessionID || !screen.settings.sidebar.show) return null;
      const { settings, preferences, sessionID } = screen;
      if (props.compact || localRail !== preferences) localRail = undefined;
      const compact = props.compact || localRail === preferences;
      side.panel(sessionID, props, compact);
      const width = props.width && props.width > 0 ? Math.floor(props.width) : 320;
      return view.Memo(
        "quota-panel",
        screen.version + (compact ? ":rail:" : ":full:") + width,
        () => {
          const toggle = view.Handler(() => {
            if (current(props)?.preferences !== preferences) return;
            localRail = compact ? undefined : preferences;
            side.toggle(sessionID, !compact);
            layout.SetPanelCompact("quota", !compact);
            panel.Refresh();
          });
          if (compact) return rail(screen, toggle);
          const title = sidebarTitle(settings.words).replace("▼", "▾");
          // A frame button keeps the configured title ink, which ui.button fixes to the theme.
          const collapse = { key: "collapse", label: "Collapse quota", onPress: toggle };
          const heading = ui.frame
            ? ui.frame(
                {
                  ...collapse,
                  role: "button",
                  focusable: true,
                  cursor: "pointer",
                  hover: "surface-hover",
                  radius: 4,
                  px: 6,
                  py: 3,
                  keys: ["Enter"],
                  onKey: toggle,
                },
                [ui.text(title, { ...body, weight: "semibold", color: ink(settings, "title") })],
              )
            : ui.button({ ...collapse, text: title, size: "small", variant: "ghost" });
          const content = ui.col({ gap: 8, px: 12, py: 10, w: "full", shrink: false }, [
            ui.row({ align: "center", justify: "between", w: "full" }, [
              heading,
              ui.button({
                text: en["view.limits"],
                size: "small",
                variant: "ghost",
                onPress: view.Handler(() => screen.open()),
              }),
            ]),
            ...expanded(screen, width - 24),
          ]);
          return ui.col({ w: "full", h: "full", scrollY: true }, [content]);
        },
      );
    },
  });
  return panel;
}
