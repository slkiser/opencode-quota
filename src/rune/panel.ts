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
import { details, grid, points, quotaRow, track } from "./rows.js";
import type { Desktop, Screen } from "./surfaces.js";
import { body, ink, ui } from "./theme.js";

function expanded(screen: Screen, width: number) {
  const { snapshot, settings } = screen;
  const message = screen.message ? [ui.text(screen.message, { color: "text-weak" })] : [];
  if (!snapshot) return message;
  const panel = panelView(snapshot, settings, Date.now());
  const sizes = grid(
    panel.groups.flatMap((group) => group.rows),
    width,
  );
  function provider(group: SurfaceGroup) {
    const heading = [
      ui.text(group.name, { ...body, weight: "semibold", color: ink(settings, "provider") }),
    ];
    if (group.account)
      heading.push(ui.text(group.account, { ...body, color: ink(settings, "account") }));
    const state = group.error ?? (group.unchecked ? en["panel.notChecked"] : undefined);
    const extra: RuneNode[] = [];
    if (state) {
      const line = group.error && points(group.error) > width / 2 ? extra : heading;
      line.push(
        ui.text(state, {
          ...body,
          wrap: true,
          color: ink(settings, group.error ? "error" : "value"),
        }),
      );
    }
    return ui.col({ w: "full" }, [
      ui.row({ w: "full", align: "center", wrap: true, gap: 6, pb: 2 }, heading),
      ...extra,
      ...group.rows.map((row) => quotaRow(settings, row, sizes)),
    ]);
  }
  const items = sidebarItems(
    panel.groups,
    settings.sidebar.providerOrder,
    (group) => group.providerId,
  );
  const nodes = items.map((item) => {
    if (item.kind === "providers")
      return ui.col(
        { gap: 10 * settings.layout.providerGap, w: "full" },
        item.groups.map(provider),
      );
    const color = ink(settings, "separator");
    return ui.divider?.({ w: "full", color }) ?? ui.box({ w: "full", h: 1, fill: color });
  });
  if (!nodes.length) nodes.push(ui.text(en["limits.none"], { color: "text-weak" }));
  if (items[0]?.kind === "divider") nodes.push(...message);
  else nodes.unshift(...message);
  if (panel.session)
    nodes.push(
      ui.row({ gap: 6, wrap: true }, [
        ui.text(en["panel.session"], {
          ...body,
          weight: "semibold",
          color: ink(settings, "label"),
        }),
        ui.text(panel.session, { ...body, color: ink(settings, "value") }),
      ]),
    );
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

function rail(screen: Screen, toggle: () => void) {
  const { snapshot, settings } = screen;
  const groups =
    snapshot && settings.collapsed.show
      ? pickedGroups(snapshot, settings, "collapsed", Date.now(), { percent: "number" })
      : [];
  const names = railNames(groups);
  return ui.col({ gap: 10, px: 4, py: 4, w: "full", align: "center", scrollY: true, h: "full" }, [
    ui.button({
      text: "›",
      label: "Expand quota",
      size: "small",
      variant: "ghost",
      onPress: toggle,
    }),
    ...groups.map((group, index) => {
      const { row, error } = group;
      const help = details(group);
      const bar = row && track(settings, row, 40);
      return ui.col({ w: 44, align: "center", gap: 3, label: help, help }, [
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
      ]);
    }),
    ...(screen.message
      ? [ui.text("…", { size: 11, help: screen.message, label: screen.message })]
      : []),
  ]);
}

export function addPanel(desktop: Desktop) {
  const { ctx, layout, current } = desktop;
  return ctx.AddPanel({
    id: "quota",
    title: en["panel.tab"],
    icon: "window-analytics",
    enabled: (sessionId) => current({ sessionId })?.settings.sidebar.show === true,
    render(view, props) {
      const screen = current(props);
      if (!screen?.sessionID || !screen.settings.sidebar.show) return null;
      const { settings } = screen;
      const mode = props.compact ? "compact" : "expanded";
      const width = props.width && props.width > 0 ? Math.floor(props.width) : 320;
      return view.Memo("quota-panel", screen.version + mode + width, () => {
        const toggle = view.Handler(() => {
          if (current(props)?.key === screen.key)
            layout.SetPanelCompact("quota", mode !== "compact");
        });
        if (mode === "compact") return rail(screen, toggle);
        return ui.col({ gap: 8, px: 12, py: 10, h: "full", w: "full", scrollY: true }, [
          ui.row({ align: "center", justify: "between", w: "full" }, [
            ui.row({ align: "center", onPress: toggle, label: "Collapse quota" }, [
              ui.text(sidebarTitle(settings.words).replace("▼", "▾"), {
                ...body,
                weight: "semibold",
                color: ink(settings, "title"),
              }),
            ]),
            ui.button({
              text: en["view.limits"],
              size: "small",
              variant: "ghost",
              onPress: view.Handler(() => screen.open()),
            }),
          ]),
          ...expanded(screen, width - 24),
        ]);
      });
    },
  });
}
