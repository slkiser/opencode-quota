import { t } from "../gui/i18n.js";
import { resetKeys, SECTIONS } from "../gui/settings-model.js";
import type { SettingRule } from "../settings/display.js";
import { inspector, type Part } from "../tui/window/studio-model.js";
import { COLOR_ROLES, PRESET_CHOICES, presetChoice, type PresetName } from "../view/presets.js";
import type { Editors } from "./controls.js";
import type { RuneNode, RuneView } from "./host-types.js";
import { selectedItem, windowControl } from "./settings-tree.js";
import { preview } from "./studio-preview.js";
import { createStudio, studioFor, type Studio } from "./studio-state.js";
import type { Screen } from "./surfaces.js";
import { ui } from "./theme.js";

const titles = {
  sidebar: "Sidebar",
  collapsed: "Collapsed",
  statusLine: "Status line",
  toast: "Toast",
};
const parts: Record<Part, string> = {
  title: "Panel title",
  bar: "Progress bar",
  empty: "Empty bar",
  provider: "Provider",
  account: "Account",
  label: "Row label",
  percent: "Percent",
  reset: "Reset time",
  value: "Balance",
  error: "Error",
  separator: "Separator",
  arrows: "Scroll arrows",
  statusName: "Provider",
  runsOut: "Runs out",
  gap: "Provider gap",
  session: "Session tokens",
  good: "Plenty left",
  warning: "Warning",
  low: "Low",
};
const button = (text: string, onPress: () => void, key?: string) =>
  ui.button({ text, onPress, key, variant: "ghost", size: "small" });

function preset(s: Studio, name: PresetName, rules: Record<string, SettingRule>, anchor?: string) {
  const key = "preset." + name;
  const draft = s.state.draft()!;
  const choices = PRESET_CHOICES[name];
  return ui.settingsRow(
    {
      id: anchor ?? key,
      title: name === "layout" ? "Layout preset" : name === "words" ? "Wording preset" : t(key),
    },
    ui.select({
      key,
      label: t(key),
      value: presetChoice(name, draft.value),
      placeholder: t("settings.custom"),
      maxW: 150,
      options: Object.keys(choices).map((value) => ({ value, label: t(key + "." + value) })),
      onChange: ({ value }) =>
        s.state.edit(() => {
          if (!Object.hasOwn(choices, value)) return;
          for (const [path, next] of Object.entries(choices[value])) {
            if (!rules[path]) continue;
            s.state.invalid.delete(path);
            draft.set(path, next);
          }
        }),
    }),
  );
}

function overview(s: Studio) {
  const { surface, placement } = s;
  const nodes: RuneNode[] = [];
  if (surface !== "sidebar" && placement.providers.length) {
    const title = "Edit provider";
    nodes.push(
      ui.settingsRow(
        { id: "choose.provider", title },
        ui.select({
          key: "choose.provider",
          label: title,
          placeholder: "Choose…",
          maxW: 150,
          options: placement.providers.map((value) => ({
            value,
            label: s.lines.find((line) => line.id === value)?.label ?? value,
          })),
          onChange: ({ value }) =>
            s.select({
              part: surface === "statusLine" ? "statusName" : "provider",
              item: { kind: "provider", id: value },
            }),
        }),
      ),
    );
  }
  return nodes;
}

export function customize(
  screen: Screen,
  editors: Editors,
  view: RuneView,
  rules: Record<string, SettingRule>,
  actions: RuneNode,
  field: (key: string, anchor?: string) => RuneNode,
  target?: string,
) {
  const s = createStudio(screen, rules, target);
  const { studio, surface, state } = s;
  const { selection } = studio;
  const section = SECTIONS.find((section) => section.editor === surface)!;
  function reset(keys: readonly string[]) {
    state.edit(() => {
      for (const key of keys) {
        if (!rules[key]) continue;
        state.invalid.delete(key);
        state.draft()!.reset(key);
      }
    });
  }
  const toolbar = ui.row({ gap: 6, align: "center", justify: "between", w: "full", wrap: true }, [
    ui.row(
      { gap: 4 },
      (["sidebar", "statusLine", "toast"] as const).map((key) =>
        ui.pill({
          key: "surface." + key,
          text: titles[key],
          pressed: key === (surface === "collapsed" ? "sidebar" : surface),
          onPress: () => state.navigate(studioFor(key, studio.preview)),
        }),
      ),
    ),
    ui.row({ gap: 4, align: "center" }, [
      button("All colors", () => s.navigate({ selection: { state: "colors" } })),
      button(
        "Reset " + titles[surface],
        () => {
          reset([...resetKeys(section, rules), surface + ".show"]);
          s.overview();
        },
        "reset." + surface,
      ),
      actions,
    ]),
  ]);
  // Search scrolls to settingsRow ids. Reuse the first real control so
  // section hits need no empty settings row above the toolbar.
  const anchor =
    target === "studio" ||
    target === "editor." + surface ||
    (target?.startsWith("section.") &&
      SECTIONS.some(
        (section) =>
          "section." + section.id === target &&
          (section.editor || section.preset || section.id === "places"),
      ))
      ? target
      : undefined;
  let title: string = titles[surface];
  const rows: RuneNode[] = [];
  function fields(keys: readonly string[]) {
    for (const key of keys) if (rules[key]) rows.push(field(key));
  }
  if (selection.state === "overview") {
    if (rules[surface + ".show"]) rows.push(field(surface + ".show", anchor));
    if (section.preset) rows.push(preset(s, section.preset, rules));
    rows.push(...windowControl(s), ...overview(s));
    fields(section.keys);
    if (surface === "sidebar") {
      fields([
        "layout.providerGap",
        "words.detail",
        "words.onlyCurrentModel",
        "words.customProviderPrefix",
      ]);
      rows.push(preset(s, "layout", rules), preset(s, "words", rules));
    } else if (surface === "statusLine")
      fields(["layout.separator", "words.onlyCurrentModel", "words.customProviderPrefix"]);
  } else {
    title =
      selection.state === "colors"
        ? "All colors"
        : selection.target.item?.kind === "divider"
          ? "Divider"
          : parts[selection.target.part];
    if (selection.state === "colors") {
      const keys = COLOR_ROLES.map((role) => "colors." + role);
      rows.push(
        preset(s, "colors", rules, anchor),
        ui.settingsRow(
          { id: "reset.colors", title: "Colors" },
          button("Reset to OpenCode theme", () => reset(keys)),
        ),
      );
      fields(keys);
    } else {
      const { part, item } = selection.target;
      if (
        item &&
        (item.kind === "divider" ||
          part === "label" ||
          part === "provider" ||
          part === "statusName")
      )
        rows.push(...selectedItem(s, item, editors));
      if (surface !== "toast") fields(inspector(part, surface));
    }
  }
  const heading = ui.row({ align: "center", gap: 8 }, [
    ui.text(title, { size: 13, lineHeight: 16, weight: "medium" }),
    ...(selection.state === "overview" ? [] : [button("← Overview", s.overview)]),
  ]);
  return ui.col({ w: "full", gap: 10, key: "studio" }, [
    toolbar,
    ui.row({ w: "full", align: "start", gap: 16, wrap: true }, [
      preview(s, editors, view),
      ui.col({ key: "inspector", w: 288, minW: 288, grow: 1, shrink: true, gap: 12 }, [
        heading,
        ui.settingsList({ key: "inspector.rows", w: "full" }, rows),
      ]),
    ]),
  ]);
}
