import { isTicked, PROVIDERS_KEY, withTick, type SettingsDraft } from "../client/settings-draft.js";
import { en, t } from "../gui/i18n.js";
import {
  controlFor,
  desktopSettingsIndex,
  fileOnlyKeys,
  PROVIDER_KEYS,
  rangeWords,
  resetKeys,
  SECTIONS,
  sectionRows,
  TUI_ONLY,
  typedNumber,
} from "../gui/settings-model.js";
import { isSettingsFilePath } from "../rpc.js";
import { SETTINGS_SCHEMA, type ColorRole, type SettingRule } from "../settings/display.js";
import type { Editors } from "./controls.js";
import type { RuneNode, RuneEntry, RuneContribution, RuneView } from "./host-types.js";
import { filterProviderKeys } from "./provider-filter.js";
import type { SettingsState } from "./settings-state.js";
import { customize } from "./studio.js";
import type { Desktop, Screen } from "./surfaces.js";
import { body, ink, ui } from "./theme.js";

const note = (text: string, error = false) =>
  ui.text(text, { ...body, wrap: true, color: error ? "status-danger-strong" : "text-weak" });
const button = (text: string, onPress: () => void, disabled = false) =>
  ui.button({ text, onPress, disabled, variant: "ghost", size: "small" });
const row = (id: string, title: string, description?: string, control?: RuneNode) =>
  ui.settingsRow({ id, title, description }, control);
const toggle = (
  key: string,
  label: string,
  checked: boolean,
  set: (value: boolean) => void,
  disabled = false,
) => ui.switch({ key, label, checked, disabled, onChange: (event) => set(event.checked) });
function title(key: string) {
  return Object.hasOwn(en, "setting." + key) ? t("setting." + key) : key;
}

function actions(state: SettingsState, draft: SettingsDraft) {
  const action = state.action();
  const count = draft.count();
  const invalid = state.invalid.size;
  const saving = action.state === "saving";
  const status = count
    ? t(count === 1 ? "settings.unsaved.one" : "settings.unsaved.other", { count })
    : t("settings.unsaved.none");
  return ui.row(
    { key: "studio.actions", gap: 4, align: "center" },
    action.state === "confirm"
      ? [
          note(t("settings.discard.title")),
          button("Cancel", state.cancel),
          button(t("settings.discard"), state.discard),
        ]
      : [
          ...(invalid || count
            ? [note(invalid ? t("settings.invalid") : status, invalid > 0)]
            : []),
          button(t("settings.discard"), state.discard, saving || (!count && !invalid)),
          ui.button({
            text: t("settings.save"),
            variant: "primary",
            size: "small",
            loading: saving && !action.key,
            disabled: saving || !count || !!invalid,
            onPress: () => void state.save(),
          }),
        ],
  );
}

function setting(
  screen: Screen,
  editors: Editors,
  key: string,
  rule: SettingRule,
  instant = false,
  compact = false,
  anchor = key,
) {
  const state = screen.preferences;
  const draft = state.draft()!;
  const value = draft.unset(key) ? null : draft.value(key);
  const control = controlFor(key, rule, value);
  const label =
    compact && key.endsWith(".show")
      ? "Show"
      : key === "statusLine.detail"
        ? "Detail"
        : key === "toast.seconds"
          ? "Seconds"
          : key === "statusLine.autoScrollSeconds"
            ? "Auto-scroll (seconds)"
            : title(key);
  const description = "setting." + key + ".description";
  const parts = [
    Object.hasOwn(en, description) ? t(description) : "",
    TUI_ONLY.has(key) ? t("settings.tuiOnly") : "",
    key,
  ];
  const invalid = state.invalid.get(key);
  const controls: RuneNode[] = [];
  function set(next: unknown) {
    if (instant) {
      void state.save(key, next);
      return;
    }
    state.edit(() => {
      state.invalid.delete(key);
      if (next == null) draft.reset(key);
      else draft.set(key, next);
    });
  }
  function reject(text: string) {
    state.edit(() => state.invalid.set(key, text));
  }
  if (control.kind === "switch") {
    controls.push(
      toggle(key, label, value === true, set, instant && state.action().state === "saving"),
    );
  } else if (control.kind === "select" || control.kind === "color") {
    const choices = control.options;
    controls.push(
      ui.select({
        key,
        label,
        value: String(value),
        placeholder: t("settings.custom"),
        maxW: compact ? 150 : 230,
        options: choices.map(({ words, value }) => ({
          value: String(value),
          label: Object.hasOwn(en, words.key) ? t(words.key, words.params) : String(value),
        })),
        onChange: (event) => {
          const option = choices.find((item) => String(item.value) === event.value);
          if (option) set(option.value);
        },
      }),
    );
    if (control.kind === "color") {
      const hex = typeof value === "string" && value.startsWith("#") ? value : "";
      const role = key.slice("colors.".length) as ColorRole;
      controls.push(
        ui.row({ gap: 6, align: "center" }, [
          ui.box({ w: 16, h: 16, radius: 4, fill: ink(screen.settings, role) }),
          editors.field(
            key + ".hex",
            label,
            invalid ?? hex,
            (text) => {
              if (/^#[\da-f]{6}$/iu.test(text)) set(text);
              else if (text === "") set(undefined);
              else reject(text);
            },
            invalid !== undefined,
            "#rrggbb",
          ),
        ]),
      );
    }
  } else if (control.kind === "number" || control.kind === "text") {
    if (control.kind === "number") {
      const range = rangeWords(control);
      if (range) parts.push(t(range.key, range.params));
      if (control.word) parts.push(control.word);
    }
    controls.push(
      editors.field(
        key,
        label,
        invalid ?? String(value ?? ""),
        (text) => {
          if (control.kind === "text") {
            if (text.length <= control.maxLength) set(text);
            else reject(text);
            return;
          }
          const number = text === control.word ? text : typedNumber(control, text);
          if (number === undefined) reject(text);
          else set(number);
        },
        invalid !== undefined,
      ),
    );
  }
  if (invalid !== undefined)
    controls.push(note(t("settings.invalid") + (control.kind === "color" ? " #rrggbb" : ""), true));
  return row(
    anchor,
    (draft.changedKeys().includes(key) ? "• " : "") + label,
    compact
      ? TUI_ONLY.has(key) || key === "toast.layout"
        ? t("settings.tuiOnly")
        : undefined
      : parts.filter(Boolean).join(" · "),
    controls.length === 1 ? controls[0] : ui.col({ gap: 4 }, controls),
  );
}

function providerRows(
  screen: Screen,
  editors: Editors,
  rules: Record<string, SettingRule>,
  target?: string,
) {
  const state = screen.preferences;
  const draft = state.draft()!;
  const saved = draft.saved()!;
  const off = () => (draft.value(PROVIDERS_KEY) as string[] | undefined) ?? [];
  function revealKey() {
    if (!target) return undefined;
    for (const provider of saved.providers) {
      if (
        target === "provider." + provider.id ||
        (PROVIDER_KEYS[provider.id] ?? []).includes(target)
      )
        return "provider." + provider.id;
    }
    for (const entry of saved.custom) {
      if (target === "custom." + entry.id) return "custom." + entry.id;
    }
    return undefined;
  }
  const query = state.providerFilter();
  const filtered = filterProviderKeys(saved.providers, saved.custom, query, revealKey());
  const visible = new Set(filtered.keys);
  const rows: RuneNode[] = [
    row(
      "providers.search",
      t("providers.search"),
      query.trim()
        ? t("providers.search.count", { shown: filtered.keys.length, total: filtered.total })
        : t("providers.search.description"),
      editors.field(
        "providers.search",
        t("providers.search"),
        query,
        (text) => state.setProviderFilter(text),
        false,
        t("providers.search.placeholder"),
        { width: 220 },
      ),
    ),
  ];
  if (filtered.keys.length === 0) {
    rows.push(
      row("providers.search.empty", t("providers.search.empty"), t("providers.search.emptyHint")),
    );
    return rows;
  }
  for (const provider of saved.providers) {
    const { id, label } = provider;
    const key = "provider." + id;
    if (!visible.has(key)) continue;
    const found = screen.snapshot?.providers.find((p) => p.providerId === id);
    const enabled = isTicked(off(), id);
    const description =
      id === "custom"
        ? t(saved.custom.length === 1 ? "providers.defined.one" : "providers.defined.other", {
            count: saved.custom.length,
          })
        : t(!found ? "providers.notFound" : found.error ? "providers.failing" : "providers.found");
    rows.push(
      row(
        key,
        label,
        description,
        toggle(key, t("providers.switch", { name: label }), enabled, (on) =>
          state.edit(() => draft.set(PROVIDERS_KEY, withTick(off(), id, on))),
        ),
      ),
    );
    for (const nested of PROVIDER_KEYS[id] ?? []) {
      if (rules[nested] && (enabled || target === nested || state.invalid.has(nested)))
        rows.push(setting(screen, editors, nested, rules[nested]));
    }
  }
  for (const entry of saved.custom) {
    const { id, request, label } = entry;
    const key = "custom." + id;
    if (!visible.has(key)) continue;
    const description = [
      draft.changedSinceReview(id) ? t("providers.custom.changed") : "",
      request
        ? t("providers.custom.remote", { key: request.key, url: request.url })
        : t("providers.custom.local"),
      request?.insecure ? t("providers.custom.insecure") : "",
    ]
      .filter(Boolean)
      .join(" ");
    rows.push(
      row(
        key,
        label,
        description,
        toggle(key, t("providers.switch", { name: label }), draft.customOn(id), (on) =>
          state.edit(() => {
            // A handler from an earlier render may still refer to an older disclosure.
            if (
              draft.saved()?.custom.find((item) => item.id === id)?.fingerprint ===
              entry.fingerprint
            )
              draft.switchCustom(id, on);
          }),
        ),
      ),
    );
  }
  return rows;
}

function renderPage(
  desktop: Desktop,
  screen: Screen,
  editors: Editors,
  view: RuneView,
  target?: string,
) {
  const { ctx, layout } = desktop;
  const state = screen.preferences;
  const page = state.page();
  if (page.state === "idle")
    void Promise.resolve().then(() => {
      if (state.page().state === "idle") void state.load();
    });
  if (page.state === "error")
    return ui.col({ gap: 8 }, [note(page.message, true), button("Retry", () => void state.load())]);
  if (page.state !== "ready") return note(t("settings.loading"));
  const {
    schema: { rules, path },
    draft,
  } = page;
  const copy = (text: string) => ctx.GetService("System").CopyText(text);
  const content: RuneNode[] = [];
  const action = state.action();
  if ("message" in action) content.push(note(action.message, action.state === "error"));
  content.push(
    customize(
      screen,
      editors,
      view,
      rules,
      actions(state, draft),
      (key, anchor) => setting(screen, editors, key, rules[key], false, true, anchor),
      target,
    ),
  );
  for (const section of SECTIONS) {
    const { id } = section;
    if (section.editor || section.preset || id === "places") continue;
    const heading = "section." + id;
    const reset =
      section.instant || id === "file" || id === "opencode"
        ? undefined
        : ui.button({
            key: "reset." + id,
            text: t("settings.resetSection"),
            size: "small",
            variant: "ghost",
            onPress: () =>
              state.edit(() => {
                for (const key of resetKeys(section, rules)) {
                  state.invalid.delete(key);
                  draft.reset(key);
                }
                if (id === "providers") draft.discardSwitches();
              }),
          });
    const rows: RuneNode[] = [row(heading, t(heading), t(heading + ".description"), reset)];
    if (id === "providers") rows.push(...providerRows(screen, editors, rules, target));
    else
      for (const { key, rule } of sectionRows(section, rules))
        rows.push(setting(screen, editors, key, rule, section.instant));
    if (id === "checking") {
      const prices = state.prices();
      rows.push(
        row(
          "prices",
          "models.dev",
          "message" in prices ? prices.message : undefined,
          button("Refresh prices", () => void state.download(), prices.state === "saving"),
        ),
      );
    }
    if (id === "plugin") {
      for (const key of ["notices", "status"] as const) {
        const info = state.info[key];
        rows.push(
          row(
            "plugin." + key,
            t("plugin." + key),
            info.state === "loading"
              ? t("settings.loading")
              : info.state === "error"
                ? info.message
                : info.text,
            key === "status" && info.state === "ready"
              ? button(t("plugin.copy"), () => copy(info.text))
              : undefined,
          ),
        );
      }
      rows.push(
        row(
          "reload",
          "Reload settings and setup report",
          undefined,
          button("Reload", () => void state.load(), action.state === "saving"),
        ),
      );
    }
    if (id === "file") {
      if (isSettingsFilePath(path))
        rows.push(
          row(
            "file.path",
            "settings.jsonc",
            path,
            button(t("file.copyPath"), () => copy(path)),
          ),
        );
      for (const key of fileOnlyKeys(rules))
        rows.push(
          row(
            key,
            title(key),
            key + " · " + t("file.default", { value: JSON.stringify(rules[key].default) ?? "—" }),
          ),
        );
    }
    if (id === "opencode") {
      const visible = layout.PanelState("quota", screen.sessionID) === "visible";
      rows.push(
        row(
          "opencode.panel",
          t("opencode.panel"),
          "Show or hide Quota in this session.",
          toggle(
            "opencode.panel",
            t("opencode.panel"),
            visible,
            () => layout.TogglePanel("quota"),
            !screen.sessionID || !screen.settings.sidebar.show,
          ),
        ),
        row(
          "opencode.theme",
          t("opencode.theme"),
          t("opencode.theme.description") + " Settings → Appearance",
        ),
      );
    }
    content.push(ui.settingsList({ key: heading }, rows));
  }
  // The host owns the scrolling viewport and reveals the row whose id matches target.
  return ui.col({ gap: 16, w: "full", minW: 0 }, content);
}

// Entries are indexed without rendering. Bootstrap from the shared schema and
// replace the contribution only when the server changes searchable metadata.
export function registerSettings(desktop: Desktop, editors: Editors): RuneContribution {
  const { ctx, current } = desktop;
  let contribution: RuneContribution | undefined;
  let signature = "";
  let previousRules: Record<string, SettingRule> | undefined;
  let previousSettings: ReturnType<SettingsDraft["saved"]>;
  // 1.21 has no page-close event, and Dialog.AnyOpen excludes Settings. Request
  // a render only while previewing edits. A missing response suspends the overlay
  // without destroying work when Desktop hides a window or switches pages.
  let check: ReturnType<typeof setInterval> | undefined;
  let probe: "rendered" | "waiting" = "rendered";
  let visible = true;
  const visibility = ctx.GetService("App").VisibilityChanged?.Connect((shown) => {
    visible = shown;
    probe = "rendered";
  });
  function stopChecking() {
    if (check !== undefined) clearInterval(check);
    check = undefined;
    probe = "rendered";
  }
  function watch(state?: SettingsState) {
    if (!state?.draft()?.count() || state.previewMode() === "suspended") {
      stopChecking();
      return;
    }
    if (check !== undefined) return;
    check = setInterval(() => {
      if (!visible) return;
      if (probe === "waiting") {
        stopChecking();
        editors.detach();
        state.setPreview("suspended");
        return;
      }
      probe = "waiting";
      contribution?.Refresh();
    }, 750);
  }
  function register() {
    const screen = current();
    watch(screen?.preferences);
    const page = screen?.preferences.page();
    const saved = screen?.preferences.draft()?.saved() ?? screen?.snapshot?.settings;
    const rules = page?.state === "ready" ? page.schema.rules : SETTINGS_SCHEMA;
    if (contribution && previousRules === rules && previousSettings === saved) {
      contribution.Refresh();
      return;
    }
    previousSettings = saved;
    previousRules = rules;
    const providers = saved?.providers ?? [];
    const custom = saved?.custom ?? [];
    const next = JSON.stringify([rules, providers, custom.map(({ id, label }) => [id, label])]);
    if (contribution && signature === next) {
      contribution.Refresh();
      return;
    }
    signature = next;
    const entries: RuneEntry[] = desktopSettingsIndex(rules, { providers, custom }, t).map(
      ({ id, title, description, key, keywords, section }) => ({
        id,
        title,
        description,
        keywords: [key, section, ...(keywords ?? [])].filter(Boolean).join(" "),
      }),
    );
    entries.unshift({
      id: "studio",
      title: "Customize",
      keywords: "sidebar collapsed toast status line preview drag reorder divider hidden",
    });
    contribution?.Withdraw();
    contribution = ctx.AddSettingsPage({
      id: "quota",
      title: t("settings.title"),
      description: t("settings.intro"),
      icon: "window-analytics",
      entries,
      render(view, props) {
        probe = "rendered";
        const shown = current();
        if (shown?.preferences.previewMode() === "suspended")
          void Promise.resolve().then(() => shown.preferences.setPreview("active"));
        return editors.render(() =>
          shown
            ? renderPage(desktop, shown, editors, view, props.target)
            : note(t("settings.unavailable"), true),
        );
      },
    });
  }
  register();
  return {
    Refresh: register,
    Withdraw() {
      stopChecking();
      visibility?.Disconnect();
      contribution?.Withdraw();
    },
  };
}
