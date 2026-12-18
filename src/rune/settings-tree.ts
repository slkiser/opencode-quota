import type { QuotaSnapshot, QuotaWindow } from "../core/types.js";
import { ALL_PROVIDERS, WINDOWS } from "../core/windows.js";
import { t } from "../gui/i18n.js";
import { changedSettings, editorKeys } from "../gui/settings-model.js";
import { settingsFromValues, type SettingRule } from "../settings/display.js";
import { surfaceEditor, type SettingsEdit } from "../tui/window/surface-editor.js";
import type { Surface, WindowChoice } from "../view/select.js";
import { setIn } from "../view/settings-edit.js";
import type { Editors } from "./controls.js";
import type { RuneNode } from "./host-types.js";
import type { SettingsState } from "./settings-state.js";
import { ui } from "./theme.js";

export function treeRows(
  state: SettingsState,
  editors: Editors,
  surface: Surface,
  snapshot: QuotaSnapshot | undefined,
  rules: Record<string, SettingRule>,
) {
  const draft = state.draft()!;
  const tree = surfaceEditor(surface, snapshot);
  const shown = () => settingsFromValues(state.preview() ?? {});
  const settings = shown();
  const lines = tree.lines(settings, Date.now());
  const keys = editorKeys(surface, rules);
  const apply = (edit: SettingsEdit) =>
    state.edit(() => {
      const before = shown();
      for (const [key, value] of changedSettings(before, edit(before), keys)) draft.set(key, value);
    });
  const base = "editor." + surface;
  const names = surface === "sidebar" || surface === "toast";
  const rows = [
    ui.settingsRow({
      id: base,
      title: t(names ? "editor.summaryNames" : "editor.summaryWindow"),
      description: lines.length ? undefined : t("editor.empty"),
    }),
  ];
  function windowControl(
    key: string,
    label: string,
    current: WindowChoice,
    choices: WindowChoice[],
    pick: (choice: WindowChoice) => SettingsEdit,
  ) {
    return ui.select({
      key,
      label,
      value: current,
      options: choices.map((value) => ({
        value,
        label: value === "lowest" ? t("settings.window.lowest") : WINDOWS[value].short,
      })),
      onChange: ({ value }) => {
        const selected = choices.find((choice) => choice === value);
        if (selected) apply(pick(selected));
      },
    });
  }
  if (!names && lines.length) {
    const found = new Set(
      snapshot?.providers.flatMap((provider) =>
        provider.rows.flatMap((row) =>
          row.window && row.percentRemaining !== undefined ? [row.window] : [],
        ),
      ),
    );
    const current = settings[surface].window[ALL_PROVIDERS] ?? "lowest";
    const choices = (Object.keys(WINDOWS) as QuotaWindow[]).filter(
      (key) => found.has(key) || key === current,
    );
    const id = base + ".all";
    rows.push(
      ui.settingsRow(
        { id, title: t("editor.allProviders"), description: t("editor.allProvidersNote") },
        windowControl(
          id,
          t("editor.allProviders"),
          current,
          ["lowest", ...choices],
          (choice) => (settings) =>
            setIn(
              settings,
              [surface, "window", ALL_PROVIDERS],
              choice === "lowest" ? undefined : choice,
            ),
        ),
      ),
    );
  }
  for (const line of lines) {
    const key = base + "." + line.id;
    const params = { name: line.label };
    const controls: RuneNode[] = [];
    const rename = names && line.row && tree.rename(line.id);
    if (names && rename)
      controls.push(
        editors.field(
          key + ".name",
          t("editor.rename", params),
          settings[surface].names[line.id] ?? "",
          (text) => apply(rename.apply(text)),
          false,
          line.label,
        ),
      );
    if (line.window)
      controls.push(
        windowControl(
          key + ".window",
          t("editor.window", params),
          line.window,
          tree.windowChoices(line.id, settings),
          (choice) => tree.pickWindow(line.id, choice),
        ),
      );
    for (const delta of [-1, 1])
      controls.push(
        ui.button({
          key: key + (delta < 0 ? ".up" : ".down"),
          text: delta < 0 ? "↑" : "↓",
          label: t(delta < 0 ? "editor.up" : "editor.down", params),
          size: "small",
          variant: "ghost",
          onPress: () => apply(tree.move(line.id, delta)),
        }),
      );
    controls.push(
      ui.switch({
        key,
        label: t("editor.show", params),
        checked: !line.hidden,
        onChange: () => apply(tree.toggleHidden(line.id)),
      }),
    );
    rows.push(
      ui.settingsRow(
        { id: key, title: (line.row ? "↳ " : "") + line.label, description: line.detail },
        ui.row({ align: "center", gap: 4, wrap: true }, controls),
      ),
    );
  }
  return rows;
}
