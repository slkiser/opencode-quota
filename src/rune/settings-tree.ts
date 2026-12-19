import type { QuotaWindow } from "../core/types.js";
import { ALL_PROVIDERS, WINDOWS } from "../core/windows.js";
import { t } from "../gui/i18n.js";
import { type Item } from "../tui/window/studio-model.js";
import { ordered, type WindowChoice } from "../view/select.js";
import { setIn } from "../view/settings-edit.js";
import type { Editors } from "./controls.js";
import type { RuneNode } from "./host-types.js";
import type { Studio } from "./studio-state.js";
import { ui } from "./theme.js";

export function windowControl(s: Studio, id = ALL_PROVIDERS) {
  const { surface, settings, tree } = s;
  if (surface !== "collapsed" && surface !== "statusLine") return [];
  const all = id === ALL_PROVIDERS;
  const line = s.lines.find((item) => item.id === id);
  const key = "editor." + surface + "." + (all ? "all" : id + ".window");
  const current = all ? (settings[surface].window[ALL_PROVIDERS] ?? "lowest") : line?.window;
  if (!current) return [];
  const found = new Set(
    s.snapshot?.providers.flatMap((provider) =>
      provider.rows.flatMap((row) =>
        row.window && row.percentRemaining !== undefined ? [row.window] : [],
      ),
    ),
  );
  const choices: WindowChoice[] = all
    ? [
        "lowest",
        ...(Object.keys(WINDOWS) as QuotaWindow[]).filter(
          (window) => found.has(window) || window === current,
        ),
      ]
    : tree.windowChoices(id, settings);
  const label = all ? "Default window" : "Quota window";
  return [
    ui.settingsRow(
      { id: key, title: label },
      ui.select({
        key,
        label,
        value: current,
        options: choices.map((value) => ({
          value,
          label: value === "lowest" ? t("settings.window.lowest") : WINDOWS[value].short,
        })),
        onChange: ({ value }) => {
          const choice = choices.find((item) => item === value);
          if (choice)
            s.apply(
              all
                ? (before) =>
                    setIn(
                      before,
                      [surface, "window", ALL_PROVIDERS],
                      choice === "lowest" ? undefined : choice,
                    )
                : tree.pickWindow(id, choice),
            );
        },
      }),
    ),
  ];
}

function moveButtons(s: Studio, item: Item, label: string) {
  const horizontal = s.surface === "statusLine" && item.kind === "provider";
  const key =
    "editor." + s.surface + "." + (item.kind === "divider" ? "divider." + item.slot : item.id);
  return ui.row({ align: "center", gap: 4 }, [
    ...[-1, 1].map((delta) =>
      ui.button({
        key: key + (delta < 0 ? ".up" : ".down"),
        size: "small",
        variant: "ghost",
        label:
          "Move " +
          label +
          " " +
          (horizontal ? (delta < 0 ? "left" : "right") : delta < 0 ? "up" : "down"),
        text: horizontal ? (delta < 0 ? "‹" : "›") : delta < 0 ? "↑" : "↓",
        onPress: () => s.move(item, delta),
      }),
    ),
    item.kind === "row"
      ? ui.switch({
          key,
          checked: true,
          label: "Show " + label,
          onChange: ({ checked }) => {
            if (!checked) s.hide(item);
          },
        })
      : ui.button({
          key: key + ".hide",
          text: item.kind === "divider" ? "Remove divider" : "Hide",
          size: "small",
          variant: "ghost",
          onPress: () => s.hide(item),
        }),
  ]);
}

export function selectedItem(s: Studio, item: Item, editors: Editors) {
  const label =
    item.kind === "divider"
      ? "Divider"
      : (s.lines.find((line) => line.id === item.id)?.label ?? item.id);
  const nodes: RuneNode[] = [
    ui.settingsRow({ id: "selected", title: label }, moveButtons(s, item, label)),
  ];
  if (item.kind !== "provider") return nodes;
  nodes.push(...windowControl(s, item.id));
  const { surface, settings } = s;
  if (surface === "sidebar") return nodes;
  const provider = s.snapshot?.providers.find((p) => p.providerId === item.id);
  const rows = ordered(
    provider?.rows ?? [],
    (row) => row.id,
    settings[surface].rowOrder[item.id] ?? [],
  );
  const seen = new Set<string>();
  for (const row of rows) {
    if (seen.has(row.id) || !s.placement.rows.get(item.id)?.includes(row.id)) continue;
    seen.add(row.id);
    const key = "editor." + surface + "." + row.id;
    const title = row.account ? row.label + " (" + row.account + ")" : row.label;
    nodes.push(
      ui.settingsRow(
        { id: key, title },
        moveButtons(s, { kind: "row", id: row.id, owner: item.id }, title),
      ),
    );
    const rename = s.tree.rename(row.id);
    if (surface === "toast" && rename)
      nodes.push(
        ui.settingsRow(
          { id: key + ".name", title: "Custom name" },
          editors.field(
            key + ".name",
            "Rename " + title,
            settings.toast.names[row.id] ?? "",
            (text) => s.apply(rename.apply(text)),
            false,
            title,
          ),
        ),
      );
  }
  return nodes;
}
