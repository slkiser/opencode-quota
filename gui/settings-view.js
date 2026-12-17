"use strict";

const ui = require("@opencode/ui");
const fmt = require("./format");
const data = require("./settings-data");
const { t, has } = require("./i18n");

const RPC_ID = "slkiser.opencode-quota";
const SECTION_LABEL_KEYS = {
  places: "section.places",
  sidebar: "section.sidebar",
  collapsed: "section.collapsed",
  statusLine: "section.statusLine",
  toast: "section.toast",
  colors: "section.colors",
  layout: "section.layout",
  words: "section.words",
  providers: "section.providers",
  checking: "section.checking",
  plugin: "section.plugin",
  file: "section.file",
  opencode: "section.opencode",
};

function unwrap(res) {
  return fmt.wrapRpc(res);
}

function clone(value) {
  return JSON.parse(JSON.stringify(value === undefined ? null : value));
}

function same(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function settingTitle(ruleKey) {
  return has(`setting.${ruleKey}`) ? t(`setting.${ruleKey}`) : ruleKey;
}

function settingDescription(ruleKey) {
  return has(`setting.${ruleKey}.description`) ? t(`setting.${ruleKey}.description`) : undefined;
}

function createSettingsController(ctx, shared) {
  const Server = ctx.GetService("Server");
  const System = ctx.GetService("System");
  const Toast = ctx.GetService("Toast");
  const Layout = ctx.GetService("Layout");

  let schema = null;
  let saved = null;
  let error = "";
  let loadedAt = 0;
  let schemaRequested = false;
  let settingsRequested = false;
  let saving = false;
  let saveError = "";
  let saveMessage = "";
  let section = "places";
  let lastTarget = "";
  let draft = {};
  let fieldErrors = {};
  const editors = new Map();
  // Editors are host-owned and must be created during setup, not while rendering.
  const editorPool = [];
  for (let i = 0; i < 160; i += 1) editorPool.push(ctx.CreateEditor(""));
  let editorPoolIndex = 0;
  let notices = null;
  let noticesLoading = false;
  let statusText = "";
  let statusLoading = false;
  let statusError = "";
  let pricesLoading = false;
  let customSwitching = "";

  function notify() {
    shared.notify();
  }

  async function loadSchema() {
    if (schemaRequested) return;
    schemaRequested = true;
    try {
      const res = unwrap(await Server.RpcAsync(RPC_ID, "settingsSchema", {}));
      schema = { rules: res.rules || {}, path: res.path || "" };
      error = "";
    } catch (err) {
      error = err && err.message ? String(err.message) : String(err);
      schemaRequested = false;
    }
    notify();
  }

  async function loadSettings() {
    if (settingsRequested) return;
    settingsRequested = true;
    try {
      const res = unwrap(await Server.RpcAsync(RPC_ID, "settings", {}));
      saved = res;
      loadedAt = Date.now();
      error = "";
    } catch (err) {
      error = err && err.message ? String(err.message) : String(err);
      settingsRequested = false;
    }
    notify();
  }

  function ensureLoaded() {
    if (!schemaRequested) task.spawn(loadSchema);
    if (!settingsRequested) task.spawn(loadSettings);
    if (saved && Date.now() - loadedAt > 15_000 && !saving && Object.keys(draft).length === 0) {
      settingsRequested = false;
      task.spawn(loadSettings);
    }
  }

  function savedValue(key) {
    if (saved && saved.values && Object.prototype.hasOwnProperty.call(saved.values, key)) {
      return saved.values[key];
    }
    if (schema && schema.rules && schema.rules[key] && schema.rules[key].default !== undefined) {
      return schema.rules[key].default;
    }
    return shared.defaultValue(key);
  }

  function currentValue(key) {
    if (Object.prototype.hasOwnProperty.call(draft, key)) return draft[key];
    return savedValue(key);
  }

  function isChanged(key) {
    return Object.prototype.hasOwnProperty.call(draft, key) && !same(draft[key], savedValue(key));
  }

  function setDraft(key, value) {
    if (same(value, savedValue(key))) {
      delete draft[key];
    } else {
      draft[key] = value;
    }
  }

  function changedKeys() {
    return Object.keys(draft).filter((key) => isChanged(key));
  }

  function discardDraft() {
    draft = {};
    fieldErrors = {};
    saveError = "";
    saveMessage = "";
    notify();
  }

  function recordPatch(key, value) {
    if (!/(^|\.)(names|rowOrder|window)$/u.test(key)) return value;
    if (!value || typeof value !== "object" || Array.isArray(value)) return value;
    const before = savedValue(key);
    const base = before && typeof before === "object" && !Array.isArray(before) ? before : {};
    const out = {};
    for (const [id, item] of Object.entries(value)) {
      if (!same(item, base[id])) out[id] = item;
    }
    for (const id of Object.keys(base)) {
      if (!Object.prototype.hasOwnProperty.call(value, id)) out[id] = null;
    }
    return Object.keys(out).length ? out : undefined;
  }

  function patchFor(keys) {
    const patch = {};
    for (const key of keys) {
      let value = recordPatch(key, draft[key]);
      if (value === undefined) value = null;
      const parts = key.split(".");
      let group = patch;
      for (const part of parts.slice(0, -1)) {
        if (!group[part] || typeof group[part] !== "object") group[part] = {};
        group = group[part];
      }
      group[parts[parts.length - 1]] = value;
    }
    return patch;
  }

  async function saveDraft() {
    if (saving) return;
    const keys = changedKeys();
    if (!keys.length) return;
    saving = true;
    saveError = "";
    saveMessage = "";
    notify();
    try {
      const patch = patchFor(keys);
      const res = unwrap(await Server.RpcAsync(RPC_ID, "saveSettings", { patch }));
      if (!res.ok) {
        const issues = Array.isArray(res.issues) ? res.issues : [];
        saveError =
          issues.map((issue) => `${issue.key || "设置"}: ${issue.message || ""}`).join("；") ||
          "保存失败";
      } else {
        draft = {};
        fieldErrors = {};
        settingsRequested = false;
        await loadSettings();
        saveMessage = t("settings.saved");
        Toast.Success(t("settings.saved"), "");
        await shared.refreshSnapshot();
        setTimeout(() => {
          if (saveMessage === t("settings.saved")) {
            saveMessage = "";
            notify();
          }
        }, 2500);
      }
    } catch (err) {
      saveError = err && err.message ? String(err.message) : String(err);
    } finally {
      saving = false;
      notify();
    }
  }

  async function instantSave(key, value) {
    try {
      const res = unwrap(
        await Server.RpcAsync(RPC_ID, "saveSettings", { patch: { [key]: value } }),
      );
      if (!res.ok) {
        const issues = Array.isArray(res.issues) ? res.issues : [];
        Toast.Error(t("settings.saveFailed", { message: issues[0] ? issues[0].message : "" }), "");
        return;
      }
      settingsRequested = false;
      await loadSettings();
      await shared.refreshSnapshot();
      notify();
    } catch (err) {
      Toast.Error(
        t("settings.saveFailed", { message: err && err.message ? err.message : String(err) }),
        "",
      );
    }
  }

  async function toggleCustom(entry, checked) {
    if (customSwitching) return;
    customSwitching = entry.id;
    notify();
    try {
      const res = unwrap(
        await Server.RpcAsync(RPC_ID, "saveSettings", {
          patch: {},
          customEnabled: {
            [entry.id]: { enabled: checked, fingerprint: entry.fingerprint },
          },
        }),
      );
      if (!res.ok) {
        const issues = Array.isArray(res.issues) ? res.issues : [];
        Toast.Error(
          t("providers.switch", { name: entry.label }),
          issues[0] ? issues[0].message : "",
        );
      } else {
        settingsRequested = false;
        await loadSettings();
        await shared.refreshSnapshot();
      }
    } catch (err) {
      Toast.Error(
        t("providers.switch", { name: entry.label }),
        err && err.message ? err.message : String(err),
      );
    } finally {
      customSwitching = "";
      notify();
    }
  }

  async function downloadPrices() {
    if (pricesLoading) return;
    pricesLoading = true;
    notify();
    try {
      const res = unwrap(await Server.RpcAsync(RPC_ID, "downloadPrices", {}));
      if (res.ok) Toast.Success(t("settings.downloadPrices"), res.message || "");
      else Toast.Error(t("settings.downloadPrices"), res.message || "");
    } catch (err) {
      Toast.Error(t("settings.downloadPrices"), err && err.message ? err.message : String(err));
    } finally {
      pricesLoading = false;
      notify();
    }
  }

  function setEditorText(entry, text) {
    const value = String(text ?? "");
    try {
      if (entry.editor.Text() === value) return;
      entry.programmatic = value;
      entry.editor.SetText(value);
    } catch {
      entry.programmatic = undefined;
    }
  }

  function editorFor(fieldKey, initial, onChange) {
    let entry = editors.get(fieldKey);
    if (!entry) {
      const editor = editorPool[editorPoolIndex] || ctx.CreateEditor("");
      editorPoolIndex += 1;
      entry = { editor, onChange, connected: false, programmatic: undefined };
      editors.set(fieldKey, entry);
      setEditorText(entry, initial);
    }
    if (typeof onChange === "function") entry.onChange = onChange;
    if (!entry.connected) {
      entry.connected = true;
      const own = entry;
      own.editor.Changed.Connect((text) => {
        const value = String(text);
        if (own.programmatic !== undefined) {
          const expected = own.programmatic;
          own.programmatic = undefined;
          if (value === expected) return;
        }
        if (typeof own.onChange === "function") own.onChange(value);
        notify();
      });
    }
    return entry.editor;
  }

  function syncEditor(fieldKey, text) {
    const entry = editors.get(fieldKey);
    if (!entry) return;
    const value = String(text ?? "");
    try {
      if (entry.editor.Text() !== value && !entry.editor.Focused()) setEditorText(entry, value);
    } catch {}
  }

  function setFieldError(fieldKey, message) {
    const current = fieldErrors[fieldKey];
    if (current === message) return;
    if (message) fieldErrors[fieldKey] = message;
    else delete fieldErrors[fieldKey];
    notify();
  }

  function bindNumber(key, rule, text) {
    const trimmed = String(text || "").trim();
    if (rule.word && trimmed === rule.word) {
      setFieldError(key, "");
      setDraft(key, rule.word);
      return;
    }
    const parsed = data.typedNumber(rule, text);
    if (parsed === undefined) {
      if (!trimmed && !rule.nullable && rule.min === undefined) {
        setFieldError(key, "");
        setDraft(key, rule.default);
        return;
      }
      setFieldError(key, t("settings.invalid"));
      return;
    }
    setFieldError(key, "");
    setDraft(key, parsed);
  }

  function bindText(key, maxLength, text) {
    const value = String(text ?? "");
    if (maxLength !== undefined && value.length > maxLength) {
      setFieldError(key, t("settings.invalid"));
      return;
    }
    setFieldError(key, "");
    setDraft(key, value);
  }

  function bindColorText(key, text) {
    const value = String(text ?? "").trim();
    if (!/^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(value)) {
      setFieldError(`${key}#hex`, t("settings.invalid"));
      return;
    }
    setFieldError(`${key}#hex`, "");
    setDraft(key, value.toLowerCase());
  }

  function applyPreset(name, choice) {
    const values = data.PRESET_CHOICES[name] && data.PRESET_CHOICES[name][choice];
    if (!values || !schema) return;
    for (const [key, value] of Object.entries(values)) {
      if (schema.rules && Object.prototype.hasOwnProperty.call(schema.rules, key)) {
        setDraft(key, value);
      }
    }
    notify();
  }

  function resetSection(sectionId) {
    if (!schema) return;
    const def = data.SECTIONS.find((item) => item.id === sectionId);
    if (!def) return;
    const keys = [...def.keys];
    if (def.editor) {
      for (const key of Object.keys(schema.rules)) {
        if (key.startsWith(`${def.editor}.`) && !key.endsWith(".names")) keys.push(key);
      }
    }
    const uniq = [...new Set(keys)];
    for (const key of uniq) {
      if (key === data.PROVIDERS_KEY) continue;
      const rule = schema.rules[key];
      if (!rule) continue;
      setDraft(key, rule.default === undefined ? undefined : clone(rule.default));
    }
    notify();
  }

  function ensurePluginExtras() {
    if (!notices && !noticesLoading) {
      noticesLoading = true;
      task.spawn(async () => {
        try {
          const res = unwrap(await Server.RpcAsync(RPC_ID, "noticeList", {}));
          notices = Array.isArray(res.notices) ? res.notices : [];
        } catch {
          notices = [];
        } finally {
          noticesLoading = false;
          notify();
        }
      });
    }
    if (!statusText && !statusLoading && !statusError) {
      statusLoading = true;
      task.spawn(async () => {
        try {
          const res = unwrap(
            await Server.RpcAsync(
              RPC_ID,
              "status",
              shared.sessionID ? { sessionID: shared.sessionID() } : {},
            ),
          );
          statusText = String(res.text || "");
          statusError = "";
        } catch (err) {
          statusError = err && err.message ? err.message : String(err);
        } finally {
          statusLoading = false;
          notify();
        }
      });
    }
  }

  function copyText(text, label) {
    try {
      System.CopyText(String(text || ""));
      Toast.Success(t("plugin.copied"), label || "");
    } catch {}
  }

  /* ---------------- view builders ---------------- */

  function editorControl(fieldKey, initial, onChange, opts = {}) {
    const editor = editorFor(fieldKey, initial, onChange);
    syncEditor(fieldKey, initial);
    const props = {
      key: fieldKey,
      editor,
      w: opts.w || 120,
      size: "small",
    };
    if (opts.mono) props.mono = true;
    if (opts.placeholder) props.placeholder = opts.placeholder;
    if (opts.invalid) props.invalid = true;
    if (opts.readOnly) props.readOnly = true;
    if (opts.disabled) props.disabled = true;
    return ui.field(props);
  }

  function numberControl(view, key, rule, value) {
    if (Array.isArray(data.SUGGESTED[key])) {
      const list = data.SUGGESTED[key].slice();
      if (typeof value === "number" && !list.includes(value)) list.push(value);
      const options = list.map((item) => ({
        value: item === null ? "__null__" : String(item),
        label: data.optionLabel(key, item),
      }));
      const selected = value === null || value === undefined ? "__null__" : String(value);
      return ui.select({
        key,
        value: options.some((opt) => opt.value === selected) ? selected : options[0].value,
        options,
        w: 180,
        onChange: view.Handler((event) => {
          const next = event.value === "__null__" ? null : Number(event.value);
          setDraft(key, next);
          notify();
        }),
      });
    }
    const invalid = fieldErrors[key];
    const text = value === null || value === undefined ? "" : String(value);
    const range = data.rangeWords(rule);
    const control = editorControl(
      key,
      text,
      (next) => bindNumber(key, rule, next),
      {
        w: 110,
        invalid: Boolean(invalid),
      },
      view,
    );
    if (!invalid && !range) return control;
    return ui.col({ key: `${key}-wrap`, gap: 2, align: "end" }, [
      control,
      ui.text(invalid ? t("settings.invalid") : range, {
        key: "hint",
        size: 10,
        color: invalid ? "status-danger" : "text-weaker",
      }),
    ]);
  }

  function colorControl(view, key, value) {
    const options = data.colorOptions(key);
    const current = value === undefined || value === null ? "__theme__" : value;
    const isHex = typeof current === "string" && current.startsWith("#");
    const selected = isHex
      ? "__custom__"
      : options.some((o) => o.value === current)
        ? current
        : "__theme__";
    const children = [
      ui.select({
        key: "mode",
        value: selected,
        options,
        w: 150,
        onChange: view.Handler((event) => {
          if (event.value === "__theme__") setDraft(key, undefined);
          else if (event.value === "__custom__") setDraft(key, "#89b4fa");
          else setDraft(key, event.value);
          notify();
        }),
      }),
    ];
    if (isHex) {
      const hexKey = `${key}#hex`;
      const invalid = fieldErrors[hexKey];
      children.push(
        editorControl(
          hexKey,
          current,
          (next) => bindColorText(key, next),
          { w: 105, mono: true, placeholder: "#RRGGBB", invalid: Boolean(invalid) },
          view,
        ),
      );
    }
    return ui.row({ key: `${key}-ctrl`, align: "center", gap: 6 }, children);
  }

  function separatorControl(view, key, rule, value) {
    const invalid = fieldErrors[key];
    return editorControl(
      key,
      value === undefined ? "" : String(value),
      (next) => bindText(key, rule.maxLength, next),
      {
        w: 100,
        invalid: Boolean(invalid),
        placeholder: rule.default !== undefined ? String(rule.default) : "",
      },
      view,
    );
  }

  function settingRow(view, key, rule, extra) {
    const title = settingTitle(key);
    const desc = settingDescription(key);
    let control;
    if (extra && extra.control) {
      control = extra.control;
    } else if (rule.kind === "boolean") {
      const value = currentValue(key);
      control = ui.switch({
        key: `${key}-switch`,
        label: title,
        checked: value === true,
        onChange: view.Handler((event) => {
          if (extra && extra.instant) {
            task.spawn(() => instantSave(key, Boolean(event.checked)));
          } else {
            setDraft(key, Boolean(event.checked));
            notify();
          }
        }),
      });
    } else if (rule.kind === "choice") {
      const value = currentValue(key);
      const options = (rule.values || []).map((item) => ({
        value: item,
        label: data.optionLabel(key, item),
      }));
      control = ui.select({
        key: `${key}-select`,
        value: options.some((o) => o.value === value) ? value : options[0] && options[0].value,
        options,
        w: 230,
        onChange: view.Handler((event) => {
          setDraft(key, event.value);
          notify();
        }),
      });
    } else if (rule.kind === "number") {
      control = numberControl(view, key, rule, currentValue(key));
    } else if (rule.kind === "color") {
      control = colorControl(view, key, currentValue(key));
    } else if (rule.kind === "separator") {
      control = separatorControl(view, key, rule, currentValue(key));
    } else {
      return null;
    }
    return ui.settingsRow(
      {
        key: `row-${key}`,
        id: key,
        title,
        description: desc,
      },
      control,
    );
  }

  function listCard(title, rows, key) {
    if (!rows.length) return null;
    return ui.settingsList({ key: key || `list-${title}`, title }, rows);
  }

  function renderPreset(view, name) {
    const names = data.presetNames(name);
    if (!names.length) return null;
    const current = data.presetChoice(name, (key) => currentValue(key));
    const label = has(`preset.${name}`) ? t(`preset.${name}`) : name;
    const buttons = names.map((choice) =>
      ui.button({
        key: `preset-${name}-${choice}`,
        text: has(`preset.${name}.${choice}`) ? t(`preset.${name}.${choice}`) : choice,
        size: "small",
        variant: current === choice ? "primary" : "ghost",
        pressed: current === choice,
        onPress: view.Handler(() => applyPreset(name, choice)),
      }),
    );
    return ui.settingsRow(
      {
        key: `preset-row-${name}`,
        id: `preset.${name}`,
        title: label,
        description: t("preset.description"),
      },
      ui.row({ key: `${name}-btns`, gap: 4, wrap: true }, buttons),
    );
  }

  function providerState(id) {
    const snapshot = shared.snapshot();
    if (id === "custom") {
      const count = saved && Array.isArray(saved.custom) ? saved.custom.length : 0;
      return t(count === 1 ? "providers.defined.one" : "providers.defined.other", { count });
    }
    const found =
      snapshot && snapshot.providers ? snapshot.providers.find((p) => p.providerId === id) : null;
    if (!found) return t("providers.notFound");
    return t(found.error ? "providers.failing" : "providers.found");
  }

  function providerFailing(id) {
    const snapshot = shared.snapshot();
    return Boolean(
      snapshot &&
      snapshot.providers &&
      snapshot.providers.some((p) => p.providerId === id && p.error),
    );
  }

  function renderProvidersSection(view) {
    const rows = [];
    if (!saved) return rows;
    const off = currentValue(data.PROVIDERS_KEY) || [];
    const providers = (saved.providers || []).filter((p) => p.id !== "custom");
    for (const provider of providers) {
      const on = data.isTicked(off, provider.id);
      const chip = ui.row({ key: `state-${provider.id}`, align: "center", gap: 8 }, [
        ui.text(providerState(provider.id), {
          key: "chip",
          size: 10,
          color: providerFailing(provider.id) ? "status-danger" : "text-weak",
        }),
        ui.switch({
          key: `switch-${provider.id}`,
          label: t("providers.switch", { name: provider.label }),
          checked: on,
          onChange: view.Handler((event) => {
            setDraft(
              data.PROVIDERS_KEY,
              data.withTick(
                currentValue(data.PROVIDERS_KEY) || [],
                provider.id,
                Boolean(event.checked),
              ),
            );
            notify();
          }),
        }),
      ]);
      rows.push(
        ui.settingsRow(
          {
            key: `provider-${provider.id}`,
            id: `provider.${provider.id}`,
            title: provider.label,
            description: undefined,
          },
          chip,
        ),
      );
      if (on) {
        for (const key of data.PROVIDER_KEYS[provider.id] || []) {
          if (schema.rules[key]) {
            const row = settingRow(view, key, schema.rules[key]);
            if (row) rows.push(row);
          }
        }
      }
    }
    const out = [];
    if (rows.length) out.push(listCard(t("providers.builtIn"), rows, "providers-builtin"));
    const custom = Array.isArray(saved.custom) ? saved.custom : [];
    if (custom.length) {
      const customRows = custom.map((entry) => {
        const request = entry.request;
        const descParts = [];
        if (request) {
          descParts.push(
            t("providers.custom.remote", { key: request.key || "", url: request.url || "" }),
          );
          if (request.insecure) descParts.push(t("providers.custom.insecure"));
        } else {
          descParts.push(t("providers.custom.local"));
        }
        return ui.settingsRow(
          {
            key: `custom-${entry.id}`,
            id: `custom.${entry.id}`,
            title: entry.label,
            description: descParts.filter(Boolean).join(" "),
          },
          ui.switch({
            key: `custom-switch-${entry.id}`,
            label: t("providers.switch", { name: entry.label }),
            checked: entry.enabled === true,
            disabled: customSwitching === entry.id,
            onChange: view.Handler((event) => {
              task.spawn(() => toggleCustom(entry, Boolean(event.checked)));
            }),
          }),
        );
      });
      out.push(listCard(t("providers.custom"), customRows, "providers-custom"));
    }
    return out;
  }

  function surfaceSnapshotGroups() {
    const snapshot = shared.snapshot();
    if (!snapshot || !Array.isArray(snapshot.providers)) return [];
    return snapshot.providers.map((provider) => ({
      providerId: provider.providerId,
      label: provider.label,
      rows: Array.isArray(provider.rows) ? provider.rows : [],
    }));
  }

  function renderTreeEditor(view, surface) {
    const groups = surfaceSnapshotGroups();
    if (!groups.length) {
      return ui.text(t("editor.empty"), {
        key: `tree-empty-${surface}`,
        size: 11,
        color: "text-weaker",
        pad: 4,
      });
    }
    const hidden = currentValue(`${surface}.hidden`) || [];
    const names = currentValue(`${surface}.names`) || {};
    const windows = currentValue(`${surface}.window`) || {};
    const hasNames = surface === "sidebar" || surface === "toast";
    const hasWindow = surface === "collapsed" || surface === "statusLine";
    const cards = [];

    if (hasWindow) {
      const choices = [
        { value: "__lowest__", label: t("settings.window.lowest") },
        ...Object.entries(fmt.WINDOWS).map(([windowId, info]) => ({
          value: windowId,
          label: `${info.label}（${info.short}）`,
        })),
      ];
      const allValue = windows["*"] || "__lowest__";
      cards.push(
        ui.settingsRow(
          {
            key: `tree-all-window-${surface}`,
            id: `${surface}.window.all`,
            title: t("editor.allProviders"),
            description: t("editor.allProvidersNote"),
          },
          ui.select({
            key: `tree-all-window-select-${surface}`,
            value: choices.some((o) => o.value === allValue) ? allValue : "__lowest__",
            options: choices,
            w: 180,
            onChange: view.Handler((event) => {
              const next = { ...currentValue(`${surface}.window`) };
              if (event.value === "__lowest__") delete next["*"];
              else next["*"] = event.value;
              setDraft(`${surface}.window`, next);
              notify();
            }),
          }),
        ),
      );
    }

    const orderedProviderIds = () => {
      const explicit = currentValue(`${surface}.providerOrder`) || [];
      const ids = groups.map((g) => g.providerId);
      return ids
        .map((id, index) => ({
          id,
          index,
          rank: explicit.includes(id) ? explicit.indexOf(id) : explicit.length + index,
        }))
        .sort((a, b) => a.rank - b.rank || a.index - b.index)
        .map((item) => item.id);
    };
    for (const group of groups) {
      const providerHidden = hidden.includes(group.providerId);
      const moveProvider = (delta) => {
        const ids = orderedProviderIds();
        const index = ids.indexOf(group.providerId);
        const target = Math.max(0, Math.min(ids.length - 1, index + delta));
        if (index < 0 || target === index) return;
        const [item] = ids.splice(index, 1);
        ids.splice(target, 0, item);
        setDraft(`${surface}.providerOrder`, ids);
        notify();
      };
      const orderNow = orderedProviderIds();
      const rowChildren = [];
      rowChildren.push(
        ui.row(
          {
            key: `p-head-${group.providerId}`,
            w: "full",
            align: "center",
            justify: "between",
            gap: 8,
          },
          [
            ui.text(group.label, {
              key: "name",
              size: 12,
              weight: "semibold",
              color: "text-strong",
              grow: 1,
              truncate: true,
            }),
            ui.row({ key: "actions", align: "center", gap: 4 }, [
              ui.button({
                key: `p-up-${group.providerId}`,
                text: "↑",
                label: "上移",
                size: "small",
                variant: "ghost",
                disabled: orderNow.indexOf(group.providerId) <= 0,
                onPress: view.Handler(() => moveProvider(-1)),
              }),
              ui.button({
                key: `p-down-${group.providerId}`,
                text: "↓",
                label: "下移",
                size: "small",
                variant: "ghost",
                disabled: orderNow.indexOf(group.providerId) >= orderNow.length - 1,
                onPress: view.Handler(() => moveProvider(1)),
              }),
              ui.switch({
                key: `p-show-${group.providerId}`,
                label: group.label,
                checked: !providerHidden,
                onChange: view.Handler((event) => {
                  const next = data.withTick(
                    currentValue(`${surface}.hidden`) || [],
                    group.providerId,
                    Boolean(event.checked),
                  );
                  setDraft(`${surface}.hidden`, next);
                  notify();
                }),
              }),
            ]),
          ],
        ),
      );
      if (hasWindow) {
        const choices = [
          { value: "__lowest__", label: t("settings.window.lowest") },
          ...Object.entries(fmt.WINDOWS).map(([windowId, info]) => ({
            value: windowId,
            label: `${info.label}（${info.short}）`,
          })),
        ];
        const picked = windows[group.providerId] || "__lowest__";
        rowChildren.push(
          ui.row({ key: `p-window-${group.providerId}`, w: "full", align: "center", gap: 8 }, [
            ui.text("时间窗口", { key: "label", size: 11, color: "text-weak" }),
            ui.select({
              key: `p-window-select-${group.providerId}`,
              value: choices.some((o) => o.value === picked) ? picked : "__lowest__",
              options: choices,
              w: 170,
              onChange: view.Handler((event) => {
                const next = { ...currentValue(`${surface}.window`) };
                if (event.value === "__lowest__") delete next[group.providerId];
                else next[group.providerId] = event.value;
                setDraft(`${surface}.window`, next);
                notify();
              }),
            }),
          ]),
        );
      }
      for (const row of group.rows) {
        const rowHidden = hidden.includes(row.id);
        const nameKey = `tree-name:${surface}:${row.id}`;
        const nameValue = hasNames ? (names[row.id] !== undefined ? names[row.id] : "") : "";
        const rowChildrenLine = [
          ui.switch({
            key: `r-show-${surface}-${row.id}`,
            label: row.label || row.id,
            checked: !rowHidden,
            onChange: view.Handler((event) => {
              const next = data.withTick(
                currentValue(`${surface}.hidden`) || [],
                row.id,
                Boolean(event.checked),
              );
              setDraft(`${surface}.hidden`, next);
              notify();
            }),
          }),
        ];
        if (hasNames) {
          rowChildren.push(
            ui.row(
              {
                key: `r-${surface}-${row.id}`,
                w: "full",
                align: "center",
                gap: 8,
                pad: 4,
                wrap: true,
              },
              [
                ...rowChildrenLine,
                ui.text(row.label || row.id, {
                  key: "orig",
                  size: 11,
                  color: "text-weak",
                  grow: 1,
                  truncate: true,
                  help: row.id,
                }),
                editorControl(
                  nameKey,
                  nameValue,
                  (next) => {
                    const map = { ...currentValue(`${surface}.names`) };
                    const trimmed = String(next || "").trim();
                    if (trimmed) map[row.id] = trimmed.slice(0, 40);
                    else delete map[row.id];
                    setDraft(`${surface}.names`, map);
                  },
                  { w: 140, placeholder: row.label || row.id },
                  view,
                ),
              ],
            ),
          );
        } else {
          rowChildren.push(
            ui.row(
              {
                key: `r-${surface}-${row.id}`,
                w: "full",
                align: "center",
                gap: 8,
                pad: 4,
                wrap: true,
              },
              [
                ...rowChildrenLine,
                ui.text(row.label || row.id, {
                  key: "orig",
                  size: 11,
                  color: "text-weak",
                  grow: 1,
                  truncate: true,
                  help: row.id,
                }),
              ],
            ),
          );
        }
      }
      cards.push(
        ui.col(
          {
            key: `tree-provider-${surface}-${group.providerId}`,
            w: "full",
            gap: 4,
            pad: 10,
            fill: "surface-1",
            border: "border-weak",
            radius: 8,
          },
          rowChildren,
        ),
      );
    }
    return ui.col({ key: `tree-${surface}`, w: "full", gap: 8 }, cards);
  }

  function renderPluginExtras(view) {
    const rows = [];
    rows.push(
      ui.settingsRow(
        {
          key: "plugin-notices",
          id: "plugin.notices",
          title: t("settings.plugin.notices"),
          description: notices === null ? t("settings.plugin.checking") : undefined,
        },
        ui.button({
          key: "reload-notices",
          text: "刷新",
          size: "small",
          variant: "ghost",
          onPress: view.Handler(() => {
            notices = null;
            notify();
            ensurePluginExtras();
          }),
        }),
      ),
    );
    if (notices && notices.length === 0) {
      rows.push(
        ui.settingsRow(
          {
            key: "plugin-no-notices",
            id: "plugin.no-notices",
            title: t("settings.plugin.noNotices"),
          },
          ui.spacer({ key: "sp" }),
        ),
      );
    }
    if (notices && notices.length > 0) {
      for (const notice of notices) {
        rows.push(
          ui.settingsRow(
            {
              key: `notice-${notice.id}`,
              id: `notice.${notice.id}`,
              title: notice.message || notice.id,
              description: notice.url || undefined,
            },
            notice.url
              ? ui.button({
                  key: `open-notice-${notice.id}`,
                  text: "打开链接",
                  size: "small",
                  variant: "ghost",
                  onPress: view.Handler(() => System.OpenExternal(notice.url)),
                })
              : ui.spacer({ key: "sp" }),
          ),
        );
      }
    }
    const out = [
      ui.settingsList({ key: "plugin-notices-list", title: t("settings.plugin.notices") }, rows),
    ];
    out.push(
      ui.col({ key: "plugin-status", w: "full", gap: 8 }, [
        ui.row({ key: "status-head", w: "full", align: "center", justify: "between", gap: 8 }, [
          ui.text(t("settings.plugin.setup"), {
            key: "title",
            size: 12,
            weight: "semibold",
            color: "text-strong",
          }),
          ui.row({ key: "status-actions", gap: 6 }, [
            ui.button({
              key: "refresh-status",
              text: "刷新",
              size: "small",
              variant: "outline",
              loading: statusLoading,
              onPress: view.Handler(() => {
                statusText = "";
                statusError = "";
                notify();
                ensurePluginExtras();
              }),
            }),
            ui.button({
              key: "copy-status",
              text: t("plugin.copy"),
              size: "small",
              variant: "ghost",
              disabled: !statusText,
              onPress: view.Handler(() => copyText(statusText, t("settings.plugin.setup"))),
            }),
          ]),
        ]),
        statusError
          ? ui.text(statusError, {
              key: "status-err",
              size: 11,
              color: "status-danger",
              wrap: true,
            })
          : statusText
            ? ui.code({
                key: "status-code",
                content: statusText,
                language: "text",
                wrap: true,
                maxLines: 20,
              })
            : ui.row({ key: "status-loading", align: "center", gap: 6 }, [
                ui.loader({ key: "loader", size: 12 }),
                ui.text(t("settings.plugin.checking"), {
                  key: "txt",
                  size: 11,
                  color: "text-weak",
                }),
              ]),
      ]),
    );
    return out;
  }

  function renderFileSection(view) {
    const rows = [];
    if (!schema) return rows;
    for (const key of data.fileOnlyKeys(schema.rules)) {
      if (key === "providers.custom") {
        const count = saved && Array.isArray(saved.custom) ? saved.custom.length : 0;
        rows.push(
          ui.settingsRow(
            {
              key: "file-providers-custom",
              id: "file.providers.custom",
              title: has("setting.providers.custom") ? t("setting.providers.custom") : key,
              description: has("setting.providers.custom.description")
                ? t("setting.providers.custom.description")
                : undefined,
            },
            ui.text(
              t(count === 1 ? "providers.defined.one" : "providers.defined.other", { count }),
              {
                key: "value",
                size: 11,
                color: "text-weak",
              },
            ),
          ),
        );
        continue;
      }
      const rule = schema.rules[key];
      const title = has(`setting.${key}`) ? t(`setting.${key}`) : key;
      const desc = has(`setting.${key}.description`) ? t(`setting.${key}.description`) : undefined;
      rows.push(
        ui.settingsRow(
          {
            key: `file-row-${key}`,
            id: `file.${key}`,
            title,
            description: desc,
          },
          ui.text(JSON.stringify(rule.default !== undefined ? rule.default : null), {
            key: "value",
            size: 11,
            color: "text-weak",
            mono: true,
          }),
        ),
      );
    }
    const out = [];
    if (rows.length)
      out.push(ui.settingsList({ key: "file-list", title: t("section.file") }, rows));
    const path = schema.path || (saved && saved.path) || "settings.jsonc";
    out.push(
      ui.settingsList({ key: "file-path-list", title: t("section.file") }, [
        ui.settingsRow(
          {
            key: "settings-path",
            id: "file.path",
            title: "settings.jsonc",
            description: path,
          },
          ui.row({ key: "path-actions", gap: 6 }, [
            ui.button({
              key: "reveal-settings",
              text: t("file.reveal"),
              size: "small",
              variant: "outline",
              onPress: view.Handler(() => {
                try {
                  System.Reveal(path);
                } catch {}
              }),
            }),
            ui.button({
              key: "copy-settings-path",
              text: t("file.copyPath"),
              size: "small",
              variant: "ghost",
              onPress: view.Handler(() => copyText(path, t("file.copyPath"))),
            }),
          ]),
        ),
      ]),
    );
    return out;
  }

  function renderOpenCodeSection(view) {
    return [
      ui.settingsList({ key: "opencode-list", title: t("section.opencode") }, [
        ui.settingsRow(
          {
            key: "opencode-panel",
            id: "opencode.panel",
            title: t("opencode.panel"),
            description: t("opencode.panel.description"),
          },
          ui.switch({
            key: "opencode-panel-switch",
            label: t("opencode.panel"),
            checked: shared.isPanelOpen(),
            onChange: view.Handler((event) => shared.setPanelOpen(Boolean(event.checked))),
          }),
        ),
        ui.settingsRow(
          {
            key: "opencode-theme",
            id: "opencode.theme",
            title: t("opencode.theme"),
            description: t("opencode.theme.description"),
          },
          ui.button({
            key: "opencode-theme-btn",
            text: t("opencode.openSettings"),
            size: "small",
            variant: "outline",
            onPress: view.Handler(() => {
              try {
                Layout.OpenSettings("appearance");
              } catch {
                try {
                  Layout.OpenSettings();
                } catch {}
              }
            }),
          }),
        ),
      ]),
    ];
  }

  function renderBody(view) {
    if (!schema || !saved) {
      if (error) {
        return ui.col({ key: "settings-error", gap: 8, pad: 16 }, [
          ui.text(t("settings.error", { message: error }), {
            key: "err",
            size: 12,
            color: "status-danger",
          }),
          ui.button({
            key: "retry",
            text: "重试",
            size: "small",
            variant: "outline",
            onPress: view.Handler(() => {
              schemaRequested = false;
              settingsRequested = false;
              notify();
            }),
          }),
        ]);
      }
      return ui.row({ key: "settings-loading", align: "center", gap: 8, pad: 24 }, [
        ui.loader({ key: "loader", size: 16 }),
        ui.text(t("settings.loading"), { key: "txt", size: 12, color: "text-weak" }),
      ]);
    }
    const def = data.SECTIONS.find((item) => item.id === section) || data.SECTIONS[0];
    const rules = schema.rules || {};
    const blocks = [];

    const cards = [];
    let card = [];
    let cardTitle;
    const pushCard = () => {
      if (!card.length) return;
      cards.push({ title: cardTitle, rows: card, key: `card-${cards.length}` });
      card = [];
      cardTitle = undefined;
    };

    const nestedProviderKeys = new Set(Object.values(data.PROVIDER_KEYS).flat());
    for (const key of def.keys) {
      const rule = rules[key];
      if (!rule) continue;
      if (key === data.PROVIDERS_KEY) continue;
      if (def.id === "providers" && nestedProviderKeys.has(key)) continue;
      const headingKey = data.SUBHEADINGS[key];
      if (headingKey) {
        pushCard();
        cardTitle = t(headingKey);
      }
      const row = settingRow(view, key, rule, { instant: def.instant === true });
      if (row) card.push(row);
    }
    pushCard();

    if (def.preset) {
      const presetRow = renderPreset(view, def.preset);
      if (presetRow) {
        if (!cards.length) cards.push({ title: undefined, rows: [], key: "card-preset" });
        cards[0].rows.unshift(presetRow);
      }
    }
    for (const item of cards) {
      blocks.push(ui.settingsList({ key: item.key, title: item.title }, item.rows));
    }

    if (def.id === "providers") {
      blocks.push(...renderProvidersSection(view));
    }
    if (def.editor) {
      blocks.push(
        ui.col({ key: `editor-${def.editor}`, w: "full", gap: 8, pad: 4 }, [
          ui.text(
            has("editor.summaryNames")
              ? t("editor.summaryNames")
              : has("editor.summary")
                ? t("editor.summary")
                : "",
            {
              key: "tree-title",
              size: 12,
              weight: "semibold",
              color: "text-strong",
            },
          ),
          renderTreeEditor(view, def.editor),
        ]),
      );
    }
    if (def.id === "checking") {
      blocks.push(
        ui.settingsList({ key: "prices-list", title: t("section.checking") }, [
          ui.settingsRow(
            {
              key: "download-prices",
              id: "checking.downloadPrices",
              title: t("settings.downloadPrices"),
              description: t("setting.providers.pricing.source.description"),
            },
            ui.button({
              key: "download-prices-btn",
              text: t("settings.downloadPrices"),
              size: "small",
              variant: "outline",
              loading: pricesLoading,
              onPress: view.Handler(() => task.spawn(downloadPrices)),
            }),
          ),
        ]),
      );
    }
    if (def.id === "plugin") {
      ensurePluginExtras();
      blocks.push(...renderPluginExtras(view));
    }
    if (def.id === "file") {
      blocks.push(...renderFileSection(view));
    }
    if (def.id === "opencode") {
      blocks.push(...renderOpenCodeSection(view));
    }
    const header = ui.col({ key: "sec-head", w: "full", gap: 6 }, [
      ui.row({ key: "sec-head-row", w: "full", align: "center", justify: "between", gap: 8 }, [
        ui.col(
          { key: "sec-title", gap: 2, grow: 1 },
          [
            ui.text(has(SECTION_LABEL_KEYS[def.id]) ? t(SECTION_LABEL_KEYS[def.id]) : def.id, {
              key: "title",
              size: 16,
              weight: "semibold",
              color: "text-strong",
            }),
            has(`section.${def.id}.description`)
              ? ui.text(t(`section.${def.id}.description`), {
                  key: "desc",
                  size: 11,
                  color: "text-weak",
                })
              : null,
          ].filter(Boolean),
        ),
        ui.button({
          key: `reset-${def.id}`,
          text: t("settings.resetSection"),
          size: "small",
          variant: "ghost",
          onPress: view.Handler(() => resetSection(def.id)),
        }),
      ]),
    ]);
    return ui.col({ key: "section-body", w: "full", gap: 12 }, [header, ...blocks.filter(Boolean)]);
  }

  function renderNav(view) {
    const buttons = data.SECTIONS.map((item) =>
      ui.button({
        key: `nav-${item.id}`,
        text: has(SECTION_LABEL_KEYS[item.id]) ? t(SECTION_LABEL_KEYS[item.id]) : item.id,
        size: "small",
        variant: section === item.id ? "primary" : "ghost",
        pressed: section === item.id,
        onPress: view.Handler(() => {
          section = item.id;
          if (section === "plugin") ensurePluginExtras();
          notify();
        }),
      }),
    );
    const changedCount = changedKeys().length;
    return ui.col(
      { key: "settings-root", w: "full", h: "full", gap: 10, pad: 16, scrollY: true },
      [
        ui.row({ key: "nav", w: "full", gap: 4, wrap: true }, buttons),
        saveError
          ? ui.text(t("settings.saveFailed", { message: saveError }), {
              key: "save-error",
              size: 11,
              color: "status-danger",
              wrap: true,
            })
          : null,
        changedCount > 0
          ? ui.row({ key: "unsaved", w: "full", align: "center", justify: "between", gap: 8 }, [
              ui.text(
                changedCount === 1
                  ? t("settings.unsaved.one", { count: changedCount })
                  : t("settings.unsaved.other", { count: changedCount }),
                { key: "txt", size: 11, color: "status-warning" },
              ),
              ui.row({ key: "draft-actions", gap: 6 }, [
                ui.button({
                  key: "discard-inline",
                  text: t("settings.discard"),
                  size: "small",
                  variant: "ghost",
                  disabled: saving,
                  onPress: view.Handler(() => discardDraft()),
                }),
                ui.button({
                  key: "save-inline",
                  text: saving ? "保存中…" : t("settings.save"),
                  size: "small",
                  variant: "primary",
                  loading: saving,
                  onPress: view.Handler(() => task.spawn(saveDraft)),
                }),
              ]),
            ])
          : null,
        renderBody(view),
      ].filter(Boolean),
    );
  }

  function renderActions(view) {
    const count = changedKeys().length;
    return ui.row({ key: "settings-actions", align: "center", gap: 8 }, [
      ui.text(
        count === 0
          ? t("settings.unsaved.none")
          : count === 1
            ? t("settings.unsaved.one", { count })
            : t("settings.unsaved.other", { count }),
        { key: "unsaved-count", size: 11, color: "text-weak" },
      ),
      ui.button({
        key: "discard",
        text: t("settings.discard"),
        size: "small",
        variant: "ghost",
        disabled: count === 0 || saving,
        onPress: view.Handler(() => discardDraft()),
      }),
      ui.button({
        key: "save",
        text: saving ? "保存中…" : t("settings.save"),
        size: "small",
        variant: "primary",
        disabled: count === 0 || saving,
        loading: saving,
        onPress: view.Handler(() => task.spawn(saveDraft)),
      }),
    ]);
  }

  function buildEntries() {
    const entries = [];
    const seen = new Set();
    const add = (id, title, description, keywords) => {
      if (seen.has(id)) return;
      seen.add(id);
      entries.push({ id, title, description, keywords });
    };
    for (const def of data.SECTIONS) {
      add(
        def.id,
        has(SECTION_LABEL_KEYS[def.id]) ? t(SECTION_LABEL_KEYS[def.id]) : def.id,
        has(`section.${def.id}.description`) ? t(`section.${def.id}.description`) : undefined,
        `${def.id} ${has(`section.${def.id}`) ? t(`section.${def.id}`) : ""}`,
      );
      for (const key of def.keys) {
        if (key === data.PROVIDERS_KEY) continue;
        if (has(`setting.${key}`)) {
          add(
            key,
            t(`setting.${key}`),
            has(`setting.${key}.description`) ? t(`setting.${key}.description`) : undefined,
            `${key} ${t(`setting.${key}`)} ${t(SECTION_LABEL_KEYS[def.id])}`,
          );
        }
      }
    }
    for (const key of [
      "providers.custom",
      "providers.anthropic.binaryPath",
      "system.exportPath",
      "version",
    ]) {
      if (has(`setting.${key}`))
        add(
          `file.${key}`,
          t(`setting.${key}`),
          has(`setting.${key}.description`) ? t(`setting.${key}.description`) : undefined,
          key,
        );
    }
    add("plugin.notices", t("settings.plugin.notices"), undefined, "通知 公告");
    add("plugin.status", t("settings.plugin.setup"), undefined, "状态 自检 quota_status");
    add("opencode.panel", t("opencode.panel"), t("opencode.panel.description"), "opencode 面板");
    add(
      "opencode.theme",
      t("opencode.theme"),
      t("opencode.theme.description"),
      "opencode 主题 外观",
    );
    return entries;
  }

  function spec() {
    ensureLoaded();
    return {
      id: "quota",
      title: t("settings.title"),
      description: t("settings.intro"),
      icon: "status",
      entries: buildEntries(),
      renderActions: (view) =>
        view.Memo(
          "quota-settings-actions",
          `${shared.version()}|${saving}|${changedKeys().length}`,
          () => renderActions(view),
        ),
      render: (view, props) => {
        if (props && props.target && props.target !== lastTarget) {
          lastTarget = props.target;
          for (const def of data.SECTIONS) {
            if (
              props.target === def.id ||
              props.target.startsWith(`${def.id}.`) ||
              (def.keys || []).includes(props.target)
            ) {
              section = def.id;
              break;
            }
          }
        }
        return renderNav(view);
      },
    };
  }

  return {
    spec,
    ensurePluginExtras,
    invalidate() {
      settingsRequested = false;
      notices = notices ? [] : null;
      statusText = "";
      statusError = "";
      notify();
    },
    resetTransient() {
      notices = null;
      statusText = "";
      statusError = "";
    },
  };
}

module.exports = { createSettingsController };
