/**
 * OpenCode Quota — Desktop window half (PsychoScript).
 *
 * OpenCode 2.6+ reads this plugin's Desktop GUI from `plugin.toml` and this zero-build CommonJS
 * entry. The surfaces mirror the legacy Electron GUI (`src/gui/*`):
 *   - `/quota` palette command and the usage window (Limits, Cost and Tokens reports),
 *   - the Quota tab in the session's side region (open or folded),
 *   - the titlebar pill (the collapsed sidebar),
 *   - the pill above the composer (the current model's limit),
 *   - the status strip at the window's bottom,
 *   - the Quota page in OpenCode's Settings,
 *   - reset notices as toasts.
 *
 * The server half is unchanged: `src/plugin.ts` registers the server commands, tools and the
 * `slkiser.opencode-quota` RPC. Every surface re-reads the quota snapshot over that RPC on the
 * app's own server (`Server.RpcAsync(..., { server: "local" })`).
 */
"use strict";

const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");
const model = require("./gui-model");

const QUOTA_RPC_ID = "slkiser.opencode-quota";
const POLL_SECONDS = 60;
const CLOCK_MS = 30000;
const AUTO_TICK_MS = 1000;
const TITLEBAR_PROVIDERS = 2;
const PANEL_STORE = "panel-open";
const PANEL_ID = "quota";
const USAGE_WINDOW_ID = "usage";

const VIEWS = ["cost", "tokens", "limits"];
const SCOPES = ["all", "session", "tree"];
const RANGES = ["today", "24h", "7d", "30d", "90d", "all", "between"];
const BREAKDOWNS = ["model", "provider", "day"];
const VIEW_KEYS = { cost: "view.cost", tokens: "view.tokens", limits: "view.limits" };
const SCOPE_KEYS = { all: "scope.all", session: "scope.session", tree: "scope.tree" };
const RANGE_KEYS = {
  today: "range.today",
  "24h": "range.24h",
  "7d": "range.7d",
  "30d": "range.30d",
  "90d": "range.90d",
  all: "range.all",
  between: "range.between",
};
const USAGE_SERIES_TOKENS = [
  "accent",
  "status-info",
  "status-success",
  "status-warning",
  "status-danger",
  "text-weak",
];
const SETTINGS_SECTIONS = [
  {
    title: "section.places",
    description: "section.places.description",
    keys: ["sidebar.show", "collapsed.show", "statusLine.show", "toast.show"],
  },
  {
    title: "section.sidebar",
    description: "section.sidebar.description",
    keys: ["sidebar.sessionTokens", "sidebar.runsOut"],
  },
  {
    title: "section.collapsed",
    description: "section.collapsed.description",
    keys: ["collapsed.runsOut"],
  },
  {
    title: "section.statusLine",
    description: "section.statusLine.description",
    keys: [
      "statusLine.withSidePanel",
      "statusLine.composerPill",
      "statusLine.home",
      "statusLine.detail",
      "statusLine.runsOut",
      "statusLine.autoScrollSeconds",
    ],
  },
  {
    title: "section.toast",
    description: "section.toast.description",
    keys: [
      "toast.afterReply",
      "toast.afterQuestion",
      "toast.afterCompaction",
      "toast.whenAllFail",
      "toast.resetNotice",
      "toast.layout",
      "toast.seconds",
      "toast.sessionTokens",
      "toast.runsOut",
    ],
  },
  {
    title: "section.colors",
    description: "section.colors.description",
    keys: [
      "colors.good",
      "colors.warning",
      "colors.low",
      "colors.empty",
      "colors.levelBy",
      "colors.warningBelow",
      "colors.lowBelow",
      "colors.title",
      "colors.provider",
      "colors.account",
      "colors.label",
      "colors.percent",
      "colors.reset",
      "colors.value",
      "colors.error",
      "colors.statusName",
      "colors.separator",
      "colors.arrows",
    ],
  },
  {
    title: "section.layout",
    description: "section.layout.description",
    keys: ["layout.evenUse", "layout.providerGap", "layout.separator"],
  },
  {
    title: "section.words",
    description: "section.words.description",
    keys: [
      "words.percent",
      "words.reset",
      "words.resetDecimals",
      "words.rowNames",
      "words.detail",
      "words.onlyCurrentModel",
      "words.sessionTokens",
    ],
  },
];
const COLOR_CHOICES = ["text", "muted", "accent", "green", "yellow", "red", "blue", "bar"];

function errorMessage(error) {
  if (!error) return "Unknown error";
  if (typeof error === "string") return error;
  if (error.message) return String(error.message);
  return String(error);
}

function scopeKey(directory, sessionID) {
  return (directory || "") + "\u0000" + (sessionID || "");
}

function dateString(date) {
  var month = date.getMonth() + 1;
  var day = date.getDate();
  return (
    String(date.getFullYear()) +
    "-" +
    (month < 10 ? "0" + month : String(month)) +
    "-" +
    (day < 10 ? "0" + day : String(day))
  );
}

function firstOfMonthString() {
  var today = new Date();
  var date = new Date(today.getFullYear(), today.getMonth(), 1);
  return dateString(date);
}

function todayString() {
  return dateString(new Date());
}

function hasOwn(object, key) {
  return !!object && Object.prototype.hasOwnProperty.call(object, key);
}

function isFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function tokenMap(choice, role) {
  if (choice === "text") {
    return role === "title" || role === "provider" ? "text-strong" : "text-base";
  }
  if (choice === "muted") return "text-weak";
  if (choice === "accent") return "accent";
  if (choice === "green") return "status-success";
  if (choice === "yellow") return "status-warning";
  if (choice === "red") return "status-danger";
  if (choice === "blue") return "status-info";
  return undefined;
}

function mappedColor(choice, role) {
  if (typeof choice === "string" && choice.indexOf("#") === 0) {
    if (/^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(choice)) return ui.hex(choice);
  }
  var token = tokenMap(choice, role);
  if (token) return token;
  var fallback = model.ROLE_THEME[role] || "text";
  return tokenMap(fallback, role) || "text-base";
}

function levelColor(settings, role) {
  var choice = settings.colors[role];
  if (choice === undefined || choice === null || choice === "" || choice === "bar") {
    choice = model.ROLE_THEME[role] || "text";
  }
  return mappedColor(choice, role);
}

function barTone(settings, percent, paceLevel) {
  var level = model.barLevel(settings.colors, percent, paceLevel);
  return levelColor(settings, level);
}

function roleColor(settings, role, percent, paceLevel) {
  var choice = settings.colors[role];
  if (choice === undefined || choice === null || choice === "" || choice === "bar") {
    if (choice === "bar" || model.ROLE_THEME[role] === "bar") {
      return barTone(settings, percent === undefined ? 100 : percent, paceLevel);
    }
    choice = model.ROLE_THEME[role] || "text";
  }
  return mappedColor(choice, role);
}

function choiceLabel(t, key, value) {
  var full = "choice." + key + "." + value;
  if (t.has(full)) return t.text(full);
  return String(value);
}

function humanizeKey(key) {
  return key
    .split(".")
    .slice(-1)[0]
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/(^|\s)([a-z])/g, function (match, before, letter) {
      return before + letter.toUpperCase();
    });
}

module.exports = plugin.defineWindow(function (ctx) {
  const Server = ctx.GetService("Server");
  const Sessions = ctx.GetService("Sessions");
  const Windows = ctx.GetService("Windows");
  const Toast = ctx.GetService("Toast");
  const Layout = ctx.GetService("Layout");
  const Store = ctx.GetService("Store");
  const I18n = ctx.GetService("I18n");

  function t(key, args) {
    return I18n.T(key, args);
  }
  t.has = function (key) {
    return I18n.Has(key);
  };
  t.text = function (key) {
    return I18n.T(key);
  };

  const changed = ctx.CreateSignal();
  const startedAtMs = Date.now();
  let nowMs = startedAtMs;
  let stripStart = 0;
  let stripLastAdvanceMs = startedAtMs;
  const seenNotices = new Set();
  const entries = new Map();
  let panelContrib;
  const panelOpen = Store.Value(PANEL_STORE, true);
  panelOpen.Changed.Connect(function () {
    bump();
  });

  function bump() {
    changed.Fire();
  }

  // --- sessions and scope --------------------------------------------------------------------

  function sessionOnOwnServer(session) {
    return !!session && session.serverId === "local";
  }

  function scopeOfSession(session) {
    if (!sessionOnOwnServer(session)) return { directory: undefined, sessionID: undefined };
    return { directory: session.directory, sessionID: session.id };
  }

  function routedScope() {
    return scopeOfSession(Sessions.Routed());
  }

  function scopeFromProps(props) {
    var session = props && props.sessionId ? Sessions.Get(props.sessionId) : undefined;
    if (session && !sessionOnOwnServer(session)) {
      return { directory: undefined, sessionID: undefined, local: false };
    }
    if (props && props.sessionId) {
      var directory = props.directory || (session ? session.directory : undefined);
      return { directory: directory, sessionID: props.sessionId, local: true };
    }
    var routed = Sessions.Routed();
    if (routed && sessionOnOwnServer(routed)) {
      return { directory: routed.directory, sessionID: routed.id, local: true };
    }
    return { directory: undefined, sessionID: undefined, local: !routed };
  }

  // --- quota snapshot cache ------------------------------------------------------------------

  function entryFor(directory, sessionID) {
    var key = scopeKey(directory, sessionID);
    var entry = entries.get(key);
    if (!entry) {
      entry = {
        key: key,
        directory: directory,
        sessionID: sessionID,
        snapshot: undefined,
        failure: undefined,
        failureTag: undefined,
        failureType: undefined,
        loading: false,
        loaded: false,
        seq: 0,
        retries: 0,
        touchedAt: Date.now(),
      };
      entries.set(key, entry);
    }
    entry.touchedAt = Date.now();
    return entry;
  }

  function shouldUseSnapshot(previous, next) {
    if (!previous) return true;
    if (!next) return false;
    if (
      previous.serverId &&
      next.serverId &&
      previous.serverId === next.serverId &&
      typeof previous.revision === "number" &&
      typeof next.revision === "number" &&
      next.revision < previous.revision
    ) {
      return false;
    }
    return true;
  }

  function announceResets(snapshot) {
    if (!snapshot || !Array.isArray(snapshot.resetNotices) || snapshot.resetNotices.length === 0)
      return;
    var display = model.settingsOf(snapshot);
    var now = Date.now();
    for (var i = 0; i < snapshot.resetNotices.length; i++) {
      var notice = snapshot.resetNotices[i];
      if (!notice || !notice.id || seenNotices.has(notice.id)) continue;
      seenNotices.add(notice.id);
      if (typeof notice.atMs === "number" && notice.atMs < startedAtMs) continue;
      if (!model.wantsResetNotice(display, notice)) continue;
      var message = model.resetMessage(notice, snapshot, display, now);
      if (!message) continue;
      Toast.Show({
        title: t("toast.resetTitle"),
        description: message,
        variant: "success",
        duration: display.toast.seconds,
      });
    }
  }

  function applySnapshot(entry, snapshot) {
    if (!shouldUseSnapshot(entry.snapshot, snapshot)) return false;
    entry.snapshot = snapshot;
    entry.loaded = true;
    entry.failure = undefined;
    entry.failureTag = undefined;
    entry.failureType = undefined;
    entry.retries = 0;
    announceResets(snapshot);
    if (panelContrib && typeof panelContrib.Refresh === "function") panelContrib.Refresh();
    return true;
  }

  async function callRpc(method, input, directory) {
    var options = { server: "local" };
    if (directory) options.directory = directory;
    var resp = await Server.RpcAsync(QUOTA_RPC_ID, method, input || {}, options);
    if (!resp.ok) {
      var message = resp.error || "HTTP " + resp.status;
      if (resp.json && typeof resp.json === "object") {
        if (typeof resp.json.message === "string") message = resp.json.message;
        else if (typeof resp.json._tag === "string") message = resp.json._tag;
      }
      var error = new Error(message);
      error.status = resp.status;
      error.tag = resp.json && resp.json._tag ? resp.json._tag : "";
      error.type = resp.json && typeof resp.json.type === "string" ? resp.json.type : "";
      throw error;
    }
    var payload = resp.json;
    if (payload && typeof payload === "object" && hasOwn(payload, "output"))
      payload = payload.output;
    return payload;
  }

  async function loadEntry(entry, mode, reason) {
    entry.seq += 1;
    var seq = entry.seq;
    entry.loading = true;
    bump();
    var input;
    if (mode === "refresh") {
      input = { reason: reason || "manual" };
      if (entry.sessionID) input.sessionID = entry.sessionID;
    } else {
      input = {};
      if (entry.sessionID) input.sessionID = entry.sessionID;
    }
    try {
      var out = await callRpc(mode === "refresh" ? "refresh" : "snapshot", input, entry.directory);
      if (seq !== entry.seq) return;
      entry.loading = false;
      entry.loaded = true;
      entry.failure = undefined;
      entry.failureTag = undefined;
      entry.failureType = undefined;
      entry.retries = 0;
      if (out && out.snapshot) applySnapshot(entry, out.snapshot);
      bump();
    } catch (error) {
      if (seq !== entry.seq) return;
      entry.loading = false;
      entry.failure = errorMessage(error);
      entry.failureTag = error && error.tag ? error.tag : "";
      entry.failureType = error && error.type ? error.type : "";
      var status = error && error.status;
      var retryable =
        !entry.snapshot &&
        !entry.loaded &&
        (status === 400 || status === 0 || entry.failureType === "rpc.unavailable");
      if (retryable && entry.retries < 6) {
        entry.retries += 1;
        task.delay(Math.min(8, entry.retries * 1.5), function () {
          if (seq === entry.seq && !entry.loading && !entry.snapshot && !entry.loaded) {
            entry.failure = undefined;
            entry.failureType = undefined;
            loadEntry(entry, "snapshot");
          }
        });
      }
      bump();
    }
  }

  function ensureLoaded(entry) {
    if (entry.loading || entry.loaded || entry.failure) return;
    task.defer(function () {
      if (entry.loading || entry.loaded || entry.failure) return;
      loadEntry(entry, "snapshot");
    });
  }

  function retryEntry(entry) {
    entry.failure = undefined;
    entry.failureTag = undefined;
    entry.failureType = undefined;
    entry.retries = 0;
    loadEntry(entry, "snapshot");
  }

  function reloadAfterSettingsChange() {
    entries.forEach(function (entry) {
      if (entry.snapshot) loadEntry(entry, "snapshot");
    });
  }

  // --- usage window state --------------------------------------------------------------------

  var fromEditor = ctx.CreateEditor(firstOfMonthString());
  var toEditor = ctx.CreateEditor(todayString());
  var win = {
    open: false,
    followRouted: true,
    scope: { directory: undefined, sessionID: undefined },
    view: "limits",
    range: "7d",
    scopeMode: "all",
    from: firstOfMonthString(),
    to: todayString(),
    providerId: undefined,
    breakdown: "model",
    answered: undefined,
    loading: false,
    error: undefined,
    askedSeq: 0,
    refreshing: false,
    usageRetries: 0,
  };

  function usageQuestion() {
    var scope = win.scope || { directory: undefined, sessionID: undefined };
    var entry = entryFor(scope.directory, scope.sessionID);
    var snapshot = entry.snapshot;
    var sessionID = scope.sessionID || (snapshot ? snapshot.sessionID : undefined);
    return model.usageQueryFor({
      range: win.range,
      scope: win.scopeMode,
      sessionID: sessionID,
      from: win.from,
      to: win.to,
    });
  }

  function requestUsage() {
    win.askedSeq += 1;
    var seq = win.askedSeq;
    var query = usageQuestion();
    if (!query) {
      win.loading = false;
      win.error = undefined;
      bump();
      return;
    }
    win.loading = true;
    win.error = undefined;
    bump();
    callRpc("usage", query, win.scope.directory).then(
      function (out) {
        if (seq !== win.askedSeq) return;
        win.loading = false;
        win.usageRetries = 0;
        win.answered = {
          report: out && out.report ? out.report : undefined,
          range: win.range,
          scopeMode: win.scopeMode,
          from: win.from,
          to: win.to,
          providerId: win.providerId,
        };
        bump();
      },
      function (error) {
        if (seq !== win.askedSeq) return;
        win.loading = false;
        win.error = errorMessage(error);
        var status = error && error.status;
        var unavailable =
          (error && error.type === "rpc.unavailable") ||
          status === 400 ||
          win.error.indexOf("RPC is unavailable") >= 0;
        if (unavailable && win.usageRetries < 5) {
          win.usageRetries += 1;
          task.delay(Math.min(6, win.usageRetries * 1.5), function () {
            if (seq === win.askedSeq && win.open && win.view !== "limits") {
              win.error = undefined;
              requestUsage();
            }
          });
        }
        bump();
      },
    );
  }

  function openUsageFor(scope, options) {
    var opts = options || {};
    var wasOpen = Windows.IsOpen(USAGE_WINDOW_ID);
    if (!wasOpen) {
      win.view = opts.view || "limits";
      win.scopeMode = opts.scopeMode || "all";
      win.range = "7d";
      win.providerId = undefined;
      win.breakdown = "model";
      win.answered = undefined;
      win.error = undefined;
      win.loading = false;
      win.askedSeq += 1;
      win.refreshing = false;
      win.usageRetries = 0;
      win.from = firstOfMonthString();
      win.to = todayString();
      fromEditor.SetText(win.from);
      toEditor.SetText(win.to);
    } else {
      if (opts.view) win.view = opts.view;
      if (opts.scopeMode) win.scopeMode = opts.scopeMode;
    }
    win.scope = {
      directory: scope ? scope.directory : undefined,
      sessionID: scope ? scope.sessionID : undefined,
    };
    win.followRouted = !opts.scoped;
    win.open = true;
    var entry = entryFor(win.scope.directory, win.scope.sessionID);
    if (!entry.loading && !entry.loaded && !entry.snapshot) loadEntry(entry, "snapshot");
    Windows.Open(USAGE_WINDOW_ID, { title: t("window.title") });
    if (win.view !== "limits") requestUsage();
    bump();
  }

  function openUsage() {
    openUsageFor(routedScope(), {});
  }

  function refreshUsageWindow() {
    var entry = entryFor(win.scope.directory, win.scope.sessionID);
    win.refreshing = true;
    entry.failure = undefined;
    bump();
    loadEntry(entry, "refresh", "manual").then(function () {
      win.refreshing = false;
      bump();
    });
    if (win.view !== "limits") requestUsage();
  }

  function pickView(viewId) {
    win.view = viewId;
    if (viewId !== "limits") requestUsage();
    else bump();
  }

  function pickRange(range) {
    win.range = range;
    if (win.view === "limits") win.view = "cost";
    if (win.view !== "limits") requestUsage();
    else bump();
  }

  function pickScope(scopeMode) {
    win.scopeMode = scopeMode;
    if (win.view === "limits") win.view = "cost";
    if (win.view !== "limits") requestUsage();
    else bump();
  }

  function pickProvider(value) {
    win.providerId = value ? value : undefined;
    bump();
  }

  // --- settings page state -------------------------------------------------------------------

  var settingsState = {
    loaded: false,
    loading: false,
    error: undefined,
    errorKind: undefined,
    retries: 0,
    rules: {},
    path: "",
    values: {},
    fromFile: [],
    providers: [],
    custom: [],
    draft: {},
    saving: false,
    saveError: undefined,
    savedAt: 0,
    loadSeq: 0,
  };

  async function loadSettings(force) {
    if (settingsState.loading) return;
    if (settingsState.loaded && !force) return;
    if (force) settingsState.retries = 0;
    settingsState.loading = true;
    settingsState.error = undefined;
    settingsState.errorKind = undefined;
    settingsState.loadSeq += 1;
    var seq = settingsState.loadSeq;
    var directory = routedScope().directory;
    bump();
    try {
      var client = await callRpc("settings", {}, directory);
      var schema = await callRpc("settingsSchema", {}, directory);
      if (seq !== settingsState.loadSeq) return;
      settingsState.values = client && client.values ? client.values : {};
      settingsState.fromFile = client && client.fromFile ? client.fromFile : [];
      settingsState.providers = client && client.providers ? client.providers : [];
      settingsState.custom = client && client.custom ? client.custom : [];
      settingsState.rules = schema && schema.rules ? schema.rules : {};
      settingsState.path = schema && schema.path ? schema.path : "";
      settingsState.loaded = true;
      settingsState.loading = false;
      settingsState.error = undefined;
      settingsState.errorKind = undefined;
      settingsState.retries = 0;
      bump();
    } catch (error) {
      if (seq !== settingsState.loadSeq) return;
      settingsState.loading = false;
      settingsState.error = errorMessage(error);
      var status = error && error.status;
      var unavailable =
        (error && error.type === "rpc.unavailable") ||
        status === 400 ||
        settingsState.error.indexOf("RPC is unavailable") >= 0;
      settingsState.errorKind = unavailable ? "unavailable" : "error";
      if (unavailable && settingsState.retries < 6) {
        settingsState.retries += 1;
        task.delay(Math.min(8, settingsState.retries * 1.5), function () {
          if (!settingsState.loaded && seq === settingsState.loadSeq) {
            settingsState.error = undefined;
            settingsState.errorKind = undefined;
            loadSettings(false);
          }
        });
      }
      bump();
    }
  }

  function ruleDefault(key) {
    var rule = settingsState.rules[key];
    if (rule && rule.default !== undefined) return rule.default;
    return model.settingsDefaults[key];
  }

  function serverSetting(key) {
    if (hasOwn(settingsState.values, key) && settingsState.values[key] !== undefined) {
      return settingsState.values[key];
    }
    return ruleDefault(key);
  }

  function currentSetting(key) {
    if (hasOwn(settingsState.draft, key)) {
      var draftValue = settingsState.draft[key];
      return draftValue === null ? ruleDefault(key) : draftValue;
    }
    return serverSetting(key);
  }

  function setDraft(key, value) {
    var current = serverSetting(key);
    if (value === current) {
      delete settingsState.draft[key];
    } else {
      settingsState.draft[key] = value;
    }
    bump();
  }

  function resetDraftKey(key) {
    settingsState.draft[key] = null;
    bump();
  }

  function resetDraftSection(keys) {
    for (var i = 0; i < keys.length; i++) settingsState.draft[keys[i]] = null;
    bump();
  }

  function discardDraft() {
    settingsState.draft = {};
    settingsState.saveError = undefined;
    bump();
  }

  function nestedSettingsPatch(draft) {
    var patch = {};
    var keys = Object.keys(draft);
    for (var i = 0; i < keys.length; i++) {
      var key = keys[i];
      var parts = key.split(".");
      var target = patch;
      for (var p = 0; p < parts.length - 1; p++) {
        var part = parts[p];
        if (!target[part] || typeof target[part] !== "object" || Array.isArray(target[part])) {
          target[part] = {};
        }
        target = target[part];
      }
      target[parts[parts.length - 1]] = draft[key];
    }
    return patch;
  }

  async function saveSettingsPage() {
    if (settingsState.saving) return;
    var keys = Object.keys(settingsState.draft);
    if (keys.length === 0) return;
    settingsState.saving = true;
    settingsState.saveError = undefined;
    bump();
    try {
      var directory = routedScope().directory;
      var out = await callRpc(
        "saveSettings",
        { patch: nestedSettingsPatch(settingsState.draft) },
        directory,
      );
      if (!out || !out.ok) {
        var text = "";
        var issues = out && out.issues ? out.issues : [];
        for (var i = 0; i < issues.length; i++) {
          var issue = issues[i];
          var key = issue.key && issue.key.charAt(0) !== "$" ? issue.key + ": " : "";
          if (text) text += "; ";
          text += key + (issue.message || "");
        }
        settingsState.saving = false;
        settingsState.saveError = t("settings.saveFailed", { message: text || "Unknown error" });
        bump();
        return;
      }
      settingsState.draft = {};
      settingsState.saving = false;
      settingsState.savedAt = Date.now();
      await loadSettings(true);
      reloadAfterSettingsChange();
      bump();
    } catch (error) {
      settingsState.saving = false;
      settingsState.saveError = t("settings.saveFailed", { message: errorMessage(error) });
      bump();
    }
  }

  // --- UI building blocks --------------------------------------------------------------------

  function progressBar(settings, percent, paceLevel, grow, width) {
    var pct = model.clampPercent(percent === undefined ? 0 : percent);
    var fill = barTone(settings, pct, paceLevel);
    var track = {
      h: 6,
      fill: "surface-3",
      radius: 3,
    };
    if (grow) {
      track.grow = 1;
      track.minW = 40;
    } else {
      track.w = width || 96;
    }
    return ui.box(track, [ui.box({ h: 6, w: pct + "%", fill: fill, radius: 3 })]);
  }

  function stateLine(settings, text, isError) {
    return ui.text(text, {
      size: 11,
      color: isError ? roleColor(settings, "error") : roleColor(settings, "value"),
      wrap: false,
      truncate: true,
    });
  }

  function loadingBlock(text) {
    return ui.col({ pad: 12, gap: 8, align: "center" }, [ui.shimmer(text, { size: 12 })]);
  }

  function failureBlock(view, text, onRetry, compact) {
    var children = [
      ui.text(text, { size: 12, color: "status-danger", truncate: true, wrap: true }),
    ];
    if (onRetry) {
      children.push(
        ui.button({
          text: t("panel.retry"),
          size: "small",
          variant: "ghost",
          onPress: onRetry,
        }),
      );
    }
    return ui.col({ pad: compact ? 8 : 16, gap: 6 }, children);
  }

  function failureTextFor(entry) {
    if (!entry.failure) return undefined;
    if (
      entry.failureType === "rpc.unavailable" ||
      entry.failureTag === "rpc.unavailable" ||
      entry.failure.indexOf("rpc.unavailable") >= 0 ||
      entry.failure.indexOf("RPC is unavailable") >= 0
    ) {
      return t("window.unavailable");
    }
    return entry.failure;
  }

  function rowLine(view, settings, row, options) {
    var opts = options || {};
    var reset = row.reset || "";
    var value = row.value || "";
    if (reset.charAt(0) === "/") {
      value = value + reset;
      reset = "";
    }
    var children = [];
    if (opts.showName !== false) {
      children.push(
        ui.text(row.name, {
          size: opts.size || 12,
          color: roleColor(settings, "label", row.percent, row.paceLevel),
          w: opts.nameWidth || 76,
          truncate: true,
          noWrap: true,
        }),
      );
    }
    if (row.percent !== undefined && settings.layout.bar !== "none") {
      children.push(progressBar(settings, row.percent, row.paceLevel, true));
    } else {
      children.push(ui.spacer());
    }
    children.push(
      ui.text(value, {
        size: opts.size || 12,
        color: roleColor(settings, "percent", row.percent, row.paceLevel),
        w: opts.valueWidth || 76,
        textAlign: "end",
        noWrap: true,
      }),
    );
    if (opts.showReset !== false) {
      children.push(
        ui.text(reset, {
          size: 11,
          color: roleColor(settings, "reset", row.percent, row.paceLevel),
          w: opts.resetWidth || 64,
          textAlign: "end",
          truncate: true,
          noWrap: true,
        }),
      );
    }
    var nodes = [ui.row({ gap: 6, align: "center", py: 2 }, children)];
    if (row.pace) {
      nodes.push(
        ui.text(row.pace.words, {
          size: 10,
          color: roleColor(settings, "warning"),
          pl: 2,
          wrap: false,
          truncate: true,
        }),
      );
    }
    return ui.col({ gap: 0 }, nodes);
  }

  function plainRow(settings, row, showName) {
    var children = [];
    if (showName) {
      children.push(
        ui.text(row.name, {
          size: 12,
          color: roleColor(settings, "label"),
          grow: 1,
          truncate: true,
          noWrap: true,
        }),
      );
    } else {
      children.push(ui.spacer());
    }
    children.push(
      ui.text(row.value || "", {
        size: 12,
        color: roleColor(settings, "value"),
        noWrap: true,
      }),
    );
    return ui.row({ gap: 8, align: "center", py: 2 }, children);
  }

  function groupHeader(settings, group, stateText, stateIsError) {
    var children = [
      ui.text(group.name, {
        size: 12,
        weight: "semibold",
        color: roleColor(settings, "provider"),
        noWrap: true,
      }),
    ];
    if (group.account) {
      children.push(
        ui.text(group.account, {
          size: 11,
          color: roleColor(settings, "account"),
          noWrap: true,
          truncate: true,
        }),
      );
    }
    if (stateText) {
      children.push(ui.spacer());
      children.push(stateLine(settings, stateText, stateIsError));
    }
    return ui.row({ gap: 6, align: "center", pb: 2 }, children);
  }

  function panelBody(view, entry) {
    var snapshot = entry.snapshot;
    if (!snapshot) {
      if (entry.failure) {
        return failureBlock(
          view,
          t("window.error", { message: failureTextFor(entry) }),
          function () {
            retryEntry(entry);
          },
          true,
        );
      }
      return loadingBlock(t("panel.loading"));
    }
    var settings = model.settingsOf(snapshot);
    var open = panelOpen.Get() !== false;
    var openGroups = open ? model.panelView(snapshot, settings, nowMs) : undefined;
    var foldedGroups = open
      ? []
      : settings.collapsed.show
        ? model.pickedGroups(snapshot, settings, "collapsed", nowMs)
        : [];
    var counts = open ? undefined : model.providerCounts(foldedGroups);
    var title;
    if (open) {
      var word = model.percentWord(settings.words);
      title = word ? t("panel.titleWord", { word: word }) : t("panel.title");
    } else {
      var providersText = t("panel.providers", { count: counts.providers });
      title =
        counts.errors > 0
          ? t("panel.foldedErrors", {
              providers: providersText,
              errors: t("panel.errors", { count: counts.errors }),
            })
          : t("panel.folded", { providers: providersText });
    }
    var body = [];
    if (open) {
      var groups = openGroups ? openGroups.groups : [];
      for (var g = 0; g < groups.length; g++) {
        var group = groups[g];
        var stateText = group.error || (group.unchecked ? t("panel.notChecked") : undefined);
        var block = [groupHeader(settings, group, stateText, !!group.error)];
        for (var r = 0; r < group.rows.length; r++) {
          var row = group.rows[r];
          block.push(
            row.percent === undefined
              ? plainRow(settings, row, true)
              : rowLine(view, settings, row, { showName: true }),
          );
        }
        body.push(
          ui.col(
            {
              gap: 1,
              mt: g > 0 ? settings.layout.providerGap * 10 : 0,
            },
            block,
          ),
        );
      }
      if (openGroups && openGroups.session) {
        var sessionChildren = [
          ui.text(t("panel.session"), {
            size: 12,
            weight: "semibold",
            color: roleColor(settings, "label"),
          }),
          ui.text(openGroups.session, {
            size: 12,
            color: roleColor(settings, "value"),
            truncate: true,
          }),
        ];
        var sessionBlock = [ui.row({ gap: 6, align: "center" }, sessionChildren)];
        if (openGroups.lowCache) {
          sessionBlock.push(
            ui.text(openGroups.lowCache, {
              size: 11,
              color: roleColor(settings, "warning"),
              truncate: true,
            }),
          );
        }
        body.push(
          ui.col(
            {
              gap: 1,
              mt: settings.layout.providerGap * 10,
            },
            sessionBlock,
          ),
        );
      }
      if (groups.length === 0 && !(openGroups && openGroups.session)) {
        body.push(ui.text(t("panel.loading"), { size: 12, color: "text-weak" }));
      }
    } else if (foldedGroups.length > 0) {
      for (var f = 0; f < foldedGroups.length; f++) {
        var picked = foldedGroups[f];
        var children = [
          ui.text(picked.title, {
            size: 12,
            color: roleColor(settings, "provider", picked.row ? picked.row.percent : undefined),
            noWrap: true,
          }),
        ];
        if (!picked.row || picked.row.percent === undefined) {
          var state =
            model.retainedStatusBalance(picked.row, picked.error) ||
            picked.error ||
            (picked.unchecked ? t("panel.notChecked") : picked.row ? picked.row.value : "");
          children.push(ui.spacer());
          children.push(stateLine(settings, state || "", !!picked.error));
        } else {
          var pickedRow = picked.row;
          var reset = pickedRow.reset || "";
          var value = pickedRow.value || "";
          if (reset.charAt(0) === "/") {
            value = value + reset;
            reset = "";
          }
          if (settings.layout.bar !== "none") {
            children.push(progressBar(settings, pickedRow.percent, pickedRow.paceLevel, true));
          }
          children.push(
            ui.text(pickedRow.name + " " + value, {
              size: 11,
              color: roleColor(settings, "percent", pickedRow.percent, pickedRow.paceLevel),
              noWrap: true,
            }),
          );
          if (picked.error) {
            children.push(
              ui.text(picked.error, {
                size: 11,
                color: roleColor(settings, "error"),
                truncate: true,
                noWrap: true,
              }),
            );
          } else if (reset) {
            children.push(
              ui.text(reset, {
                size: 11,
                color: roleColor(settings, "reset", pickedRow.percent, pickedRow.paceLevel),
                noWrap: true,
              }),
            );
          }
        }
        var foldBlock = [ui.row({ gap: 6, align: "center", py: 2 }, children)];
        if (picked.row && picked.row.pace) {
          foldBlock.push(
            ui.text(picked.row.pace.words, {
              size: 10,
              color: roleColor(settings, "warning"),
              truncate: true,
            }),
          );
        }
        body.push(
          ui.col(
            {
              gap: 0,
              mt: f > 0 ? settings.layout.providerGap * 10 : 0,
            },
            foldBlock,
          ),
        );
      }
    }
    var titleRow = ui.row(
      {
        role: "button",
        label: title,
        hover: "surface-hover",
        press: "surface-press",
        radius: 4,
        px: 4,
        py: 4,
        gap: 4,
        align: "center",
        onPress: function () {
          panelOpen.Set(panelOpen.Get() === false ? true : false);
        },
      },
      [
        ui.text((open ? "▾ " : "▸ ") + title, {
          size: 12,
          weight: "semibold",
          color: roleColor(settings, "title"),
          truncate: true,
        }),
      ],
    );
    return ui.col({ pad: 10, gap: 6, fill: "bg-base" }, [titleRow, ui.col({ gap: 0 }, body)]);
  }

  // --- titlebar pill -------------------------------------------------------------------------

  function titlebarView() {
    var scope = routedScope();
    var entry = entryFor(scope.directory, scope.sessionID);
    ensureLoaded(entry);
    var snapshot = entry.snapshot;
    if (!snapshot) return null;
    var settings = model.settingsOf(snapshot);
    if (!settings.collapsed.show) return null;
    var groups = model.pickedGroups(snapshot, settings, "collapsed", nowMs);
    if (groups.length === 0) return null;
    var texts = [];
    for (var i = 0; i < groups.length && i < TITLEBAR_PROVIDERS; i++) {
      texts.push(model.pickedText(groups[i], t("panel.notChecked")));
    }
    var text = texts.join(" · ");
    var more = groups.length - TITLEBAR_PROVIDERS;
    var label = more > 0 ? t("titlebar.more", { text: text, count: more }) : text;
    var alert = false;
    for (var g = 0; g < groups.length; g++) {
      if (groups[g].error !== undefined || (groups[g].row && groups[g].row.level === "low")) {
        alert = true;
        break;
      }
    }
    return {
      label: label,
      title: t("titlebar.title", { text: label }),
      icon: alert ? "warning" : "window-analytics",
    };
  }

  // --- composer pill -------------------------------------------------------------------------

  function composerView(props) {
    var session = props && props.sessionId ? Sessions.Get(props.sessionId) : undefined;
    if (session && !sessionOnOwnServer(session)) return null;
    if (!props || !props.sessionId) return null;
    var scope = scopeFromProps(props);
    if (!scope.local) return null;
    var entry = entryFor(scope.directory, scope.sessionID);
    ensureLoaded(entry);
    var snapshot = entry.snapshot;
    if (!snapshot) return null;
    var settings = model.settingsOf(snapshot);
    if (!model.composerPillShows(settings)) return null;
    var pick = model.currentModelPick(snapshot, settings, nowMs);
    if (!pick) return null;
    var tone = model.groupTone(pick);
    var view = {
      label: model.pickedText(pick, t("panel.notChecked"), true),
      icon: "status",
      title: t("composer.title"),
    };
    if (tone) view.tone = tone;
    return view;
  }

  // --- status strip --------------------------------------------------------------------------

  function stripItemText(group, detail) {
    var state;
    if (!group.row || group.row.percent === undefined) {
      state =
        model.retainedStatusBalance(group.row, group.error) ||
        group.error ||
        (group.unchecked ? t("panel.notChecked") : group.row ? group.row.value : "");
      return { text: group.title + (state ? " " + state : ""), kind: "plain" };
    }
    var row = group.row;
    var reset = row.reset || "";
    var value = row.value || "";
    if (reset.charAt(0) === "/") {
      value = value + reset;
      reset = "";
    }
    return {
      title: group.title,
      rowName: row.name,
      value: value,
      reset: reset,
      pace: row.pace ? row.pace.words : "",
      hasBar: detail === "full" || detail === "bar",
      hasReset: detail === "full" || detail === "reset",
      hasPace: detail === "full" && !!row.pace,
      percent: row.percent,
      paceLevel: row.paceLevel,
    };
  }

  function estimateStripWidth(group, detail) {
    var info = stripItemText(group, detail);
    if (info.kind === "plain") return Math.ceil(info.text.length * 6.4) + 12;
    var width = Math.ceil(info.title.length * 6.2);
    if (info.rowName && detail === "full") width += Math.ceil(info.rowName.length * 6) + 4;
    if (info.hasBar) width += 52 + 5;
    width += Math.ceil(info.value.length * 6.2) + 5;
    if (info.hasReset && info.reset) width += Math.ceil(info.reset.length * 5.6) + 5;
    if (info.hasPace && info.pace) width += Math.ceil(info.pace.length * 5.2) + 5;
    return width + 12;
  }

  function stripWidths(groups) {
    var widths = { full: [], bar: [], reset: [], numbers: [] };
    var details = model.STRIP_DETAILS;
    for (var d = 0; d < details.length; d++) {
      for (var i = 0; i < groups.length; i++) {
        widths[details[d]].push(estimateStripWidth(groups[i], details[d]));
      }
    }
    return widths;
  }

  function stripLayoutFor(groups, settings, nowMs, width) {
    var room;
    if (settings.statusLine.width > 0) {
      room = settings.statusLine.width * 7;
    } else if (width && width > 0) {
      room = width - 8;
    } else {
      room = 760;
    }
    return model.stripLayout({
      widths: stripWidths(groups),
      separator: Math.ceil(settings.layout.separator.length * 6.2),
      previous: 28,
      next: 58,
      room: room,
      start: stripStart,
      detail: settings.statusLine.detail,
    });
  }

  function stripItem(view, settings, group, detail, scope) {
    var info = stripItemText(group, detail);
    var children = [];
    if (info.kind === "plain") {
      children.push(
        ui.text(info.text, {
          size: 12,
          color: group.error ? roleColor(settings, "error") : roleColor(settings, "value"),
          noWrap: true,
          truncate: true,
        }),
      );
    } else {
      children.push(
        ui.text(info.title, {
          size: 12,
          color: roleColor(settings, "statusName", info.percent, info.paceLevel),
          noWrap: true,
        }),
      );
      if (info.hasBar) {
        children.push(
          progressBar(settings, info.percent, info.paceLevel, false, detail === "full" ? 52 : 44),
        );
      }
      children.push(
        ui.text(info.value, {
          size: 12,
          color: roleColor(settings, "percent", info.percent, info.paceLevel),
          noWrap: true,
        }),
      );
      if (info.hasReset && info.reset) {
        children.push(
          ui.text(info.reset, {
            size: 11,
            color: roleColor(settings, "reset", info.percent, info.paceLevel),
            noWrap: true,
          }),
        );
      }
      if (info.hasPace && info.pace) {
        children.push(
          ui.text(info.pace, {
            size: 10,
            color: roleColor(settings, "warning"),
            noWrap: true,
          }),
        );
      }
    }
    return ui.row(
      {
        key: "quota-strip-" + group.id,
        role: "button",
        label: group.title,
        hover: "surface-hover",
        press: "surface-press",
        radius: 4,
        px: 4,
        py: 2,
        gap: 5,
        align: "center",
        onPress: function () {
          openUsageFor(scope, { scoped: true });
        },
      },
      children,
    );
  }

  function stripNode(view, props) {
    var routed = Sessions.Routed();
    var scope = scopeOfSession(routed);
    var entry = entryFor(scope.directory, scope.sessionID);
    ensureLoaded(entry);
    var snapshot = entry.snapshot;
    if (!snapshot) return null;
    var settings = model.settingsOf(snapshot);
    var panelOnScreen = false;
    if (routed) {
      panelOnScreen = Layout.PanelState(PANEL_ID, routed.id) === "visible";
    }
    if (
      !model.statusStripShows(settings, {
        home: !routed,
        panelOnScreen: panelOnScreen,
      })
    ) {
      return null;
    }
    var groups = model.pickedGroups(snapshot, settings, "statusLine", nowMs);
    if (groups.length === 0) return null;
    var layout = stripLayoutFor(groups, settings, nowMs, props ? props.width : undefined);
    stripStart = layout.start;
    var children = [];
    if (layout.start > 0) {
      children.push(
        ui.button({
          text: "‹",
          label: t("strip.previous"),
          variant: "ghost",
          size: "small",
          onPress: function () {
            stripStart = Math.max(0, layout.start - Math.max(1, layout.count));
            bump();
          },
        }),
      );
    }
    var end = Math.min(groups.length, layout.start + layout.count);
    for (var i = layout.start; i < end; i++) {
      if (i > layout.start && settings.layout.separator) {
        children.push(
          ui.text(settings.layout.separator, {
            size: 11,
            color: roleColor(settings, "separator"),
            noWrap: true,
          }),
        );
      }
      children.push(stripItem(view, settings, groups[i], layout.detail, scope));
    }
    if (layout.hiddenAfter > 0) {
      children.push(
        ui.button({
          text: "+" + layout.hiddenAfter + " ›",
          label: t("strip.next"),
          variant: "ghost",
          size: "small",
          onPress: function () {
            var next = layout.start + layout.count;
            stripStart = next >= groups.length ? 0 : next;
            stripLastAdvanceMs = Date.now();
            bump();
          },
        }),
      );
    }
    return ui.row(
      {
        w: "full",
        gap: 4,
        px: 8,
        py: 4,
        align: "center",
        fill: "bg-weak",
        border: "border-weak",
      },
      children,
    );
  }

  // --- usage window --------------------------------------------------------------------------

  function usageProviderOptions(viewId, report, snapshot, providerId) {
    var list = [];
    if (viewId === "limits") {
      if (snapshot) list = model.limitProviders(snapshot);
    } else if (report) {
      list = model.usageProviders(report, snapshot);
    }
    var options = [{ value: "", label: t("provider.all") }];
    var exists = false;
    for (var i = 0; i < list.length; i++) {
      options.push({ value: list[i][0], label: list[i][1] });
      if (list[i][0] === providerId) exists = true;
    }
    if (providerId && !exists) options.push({ value: providerId, label: providerId });
    return { options: options, picked: exists || !providerId ? providerId : undefined };
  }

  function headerSelect(key, label, value, options, onChange, disabled, width) {
    return ui.col({ gap: 2, w: width || 130 }, [
      ui.text(label, { size: 10, color: "text-weak", noWrap: true }),
      ui.select({
        key: key,
        value: value,
        options: options,
        disabled: disabled === true,
        onChange: function (event) {
          onChange(event && event.value !== undefined ? event.value : "");
        },
      }),
    ]);
  }

  function headerButton(view, label, pressed, onPress, options) {
    var opts = options || {};
    var props = {
      key: opts.key,
      text: label,
      size: "small",
      variant: pressed ? "primary" : "ghost",
      pressed: pressed === true,
      onPress: onPress,
    };
    if (opts.disabled) props.disabled = true;
    if (opts.loading) props.loading = true;
    return ui.button(props);
  }

  function renderHeader(view, snapshot, report) {
    var providerInfo = usageProviderOptions(win.view, report, snapshot, win.providerId);
    var viewOptions = [];
    var i;
    for (i = 0; i < VIEWS.length; i++) {
      viewOptions.push({ value: VIEWS[i], label: t(VIEW_KEYS[VIEWS[i]]) });
    }
    var scopeOptions = [];
    for (i = 0; i < SCOPES.length; i++) {
      scopeOptions.push({ value: SCOPES[i], label: t(SCOPE_KEYS[SCOPES[i]]) });
    }
    var rangeOptions = [];
    for (i = 0; i < RANGES.length; i++) {
      rangeOptions.push({ value: RANGES[i], label: t(RANGE_KEYS[RANGES[i]]) });
    }
    var viewButtons = [];
    for (i = 0; i < VIEWS.length; i++) {
      viewButtons.push(
        headerButton(
          view,
          t(VIEW_KEYS[VIEWS[i]]),
          win.view === VIEWS[i],
          (function (picked) {
            return function () {
              pickView(picked);
            };
          })(VIEWS[i]),
          { key: "usage-view-" + VIEWS[i] },
        ),
      );
    }
    var titleRow = ui.row({ gap: 8, align: "center", w: "full" }, [
      ui.text(t("window.title"), { size: 15, weight: "bold", color: "text-strong" }),
      ui.spacer(),
      ui.button({
        key: "usage-refresh",
        text: t("window.refresh"),
        icon: "refresh",
        size: "small",
        variant: "ghost",
        loading: win.refreshing || (win.view !== "limits" && win.loading),
        disabled: win.refreshing,
        onPress: function () {
          refreshUsageWindow();
        },
      }),
      ui.button({
        key: "usage-close",
        text: t("model.close"),
        size: "small",
        variant: "ghost",
        onPress: function () {
          Windows.Close(USAGE_WINDOW_ID);
        },
      }),
    ]);
    var controls = ui.row({ gap: 8, align: "end", wrap: true, w: "full" }, [
      headerSelect(
        "usage-provider",
        t("provider.filter"),
        providerInfo.picked || "",
        providerInfo.options,
        function (value) {
          pickProvider(value);
        },
        false,
        160,
      ),
      headerSelect(
        "usage-scope",
        t("scope.label"),
        win.scopeMode,
        scopeOptions,
        function (value) {
          pickScope(value);
        },
        false,
        140,
      ),
      headerSelect(
        "usage-range",
        t("range.label"),
        win.range,
        rangeOptions,
        function (value) {
          pickRange(value);
        },
        win.scopeMode !== "all",
        120,
      ),
    ]);
    var rows = [titleRow, controls];
    var viewRow = ui.row({ gap: 4, align: "center", wrap: true }, viewButtons);
    rows.push(viewRow);
    if (win.view !== "limits" && win.scopeMode === "all" && win.range === "between") {
      rows.push(
        ui.row({ gap: 8, align: "center", wrap: true }, [
          ui.text(t("range.from"), { size: 11, color: "text-weak" }),
          ui.field({
            key: "usage-from",
            editor: fromEditor,
            w: 120,
            placeholder: "YYYY-MM-DD",
            onSubmit: function (event) {
              var value = event && event.text ? String(event.text) : fromEditor.Text();
              win.from = value.trim();
              requestUsage();
            },
          }),
          ui.text(t("range.to"), { size: 11, color: "text-weak" }),
          ui.field({
            key: "usage-to",
            editor: toEditor,
            w: 120,
            placeholder: "YYYY-MM-DD",
            onSubmit: function (event) {
              var value = event && event.text ? String(event.text) : toEditor.Text();
              win.to = value.trim();
              requestUsage();
            },
          }),
        ]),
      );
    }
    return ui.col({ px: 14, pt: 34, pb: 10, gap: 8, w: "full" }, rows);
  }

  function limitRowNode(view, settings, row) {
    var children = [];
    var name = ui.text(row.name, {
      size: 12,
      color: roleColor(settings, "label", row.percent, row.paceLevel),
      w: 92,
      truncate: true,
      noWrap: true,
    });
    children.push(name);
    if (row.percent === undefined) {
      children.push(ui.spacer());
      children.push(
        ui.text(row.value || "", {
          size: 12,
          color: roleColor(settings, "value"),
          noWrap: true,
        }),
      );
      return ui.row({ gap: 8, align: "center", py: 3 }, children);
    }
    children.push(progressBar(settings, row.percent, row.paceLevel, true));
    var value = row.value || "";
    var reset = row.reset || "";
    if (reset.charAt(0) === "/") {
      value = value + reset;
      reset = "";
    }
    children.push(
      ui.text(value, {
        size: 12,
        color: roleColor(settings, "percent", row.percent, row.paceLevel),
        w: 88,
        textAlign: "end",
        noWrap: true,
      }),
    );
    children.push(
      ui.text(reset, {
        size: 11,
        color: roleColor(settings, "reset", row.percent, row.paceLevel),
        w: 64,
        textAlign: "end",
        truncate: true,
        noWrap: true,
      }),
    );
    var out = [ui.row({ gap: 6, align: "center", py: 3 }, children)];
    if (row.pace) {
      out.push(
        ui.text(row.pace.words, {
          size: 10,
          color: roleColor(settings, "warning"),
          pl: 2,
          truncate: true,
        }),
      );
    }
    return ui.col({ gap: 0 }, out);
  }

  function limitCardNode(view, settings, card) {
    var headerChildren = [
      ui.text(card.name, {
        size: 13,
        weight: "semibold",
        color: roleColor(settings, "provider"),
        noWrap: true,
      }),
    ];
    if (card.account) {
      headerChildren.push(
        ui.text(card.account, {
          size: 11,
          color: roleColor(settings, "account"),
          noWrap: true,
          truncate: true,
        }),
      );
    }
    if (card.current) {
      headerChildren.push(
        ui.text("· " + t("limits.current"), {
          size: 10,
          color: "status-success",
          noWrap: true,
        }),
      );
    }
    headerChildren.push(ui.spacer());
    if (card.checked) {
      headerChildren.push(
        ui.text(card.checked, {
          size: 10,
          color: "text-weak",
          noWrap: true,
          truncate: true,
        }),
      );
    }
    var children = [ui.row({ gap: 6, align: "center", w: "full" }, headerChildren)];
    if (card.error) {
      children.push(
        ui.text(card.error, {
          size: 11,
          color: roleColor(settings, "error"),
          truncate: true,
        }),
      );
    }
    if (card.rows.length === 0) {
      children.push(ui.text(t("panel.notChecked"), { size: 11, color: "text-weak" }));
    } else {
      var rows = [];
      for (var i = 0; i < card.rows.length; i++) {
        rows.push(limitRowNode(view, settings, card.rows[i]));
      }
      children.push(ui.col({ gap: 0, w: "full" }, rows));
    }
    return ui.col(
      {
        fill: "surface-1",
        border: "border-weak",
        radius: 8,
        pad: 12,
        gap: 4,
        w: "full",
      },
      children,
    );
  }

  function limitsNode(view, snapshot, providerId) {
    var display = model.displayOf(snapshot);
    var settings = model.settingsOf(snapshot);
    var providerInfo = usageProviderOptions("limits", undefined, snapshot, providerId);
    var effectiveProvider = providerInfo.picked;
    var cards = model.limitCards(snapshot, display, nowMs, effectiveProvider);
    var nodes = [];
    if (cards.length === 0) {
      nodes.push(ui.text(t("limits.none"), { size: 12, color: "text-weak", py: 8 }));
    } else {
      for (var i = 0; i < cards.length; i++) {
        nodes.push(limitCardNode(view, settings, cards[i]));
      }
    }
    var strip = model.sessionStrip(snapshot, display.words);
    if (strip) {
      var parts = [
        ui.text(strip.tree ? t("limits.sessionTree") : t("limits.session"), {
          size: 11,
          weight: "semibold",
          color: roleColor(settings, "label"),
        }),
        ui.text(t("limits.input") + " " + strip.input, { size: 11, color: "text-weak" }),
        ui.text(t("limits.cached") + " " + strip.cached, { size: 11, color: "text-weak" }),
        ui.text(t("limits.output") + " " + strip.output, { size: 11, color: "text-weak" }),
      ];
      nodes.push(
        ui.row(
          {
            fill: "surface-1",
            border: "border-weak",
            radius: 8,
            pad: 10,
            gap: 10,
            wrap: true,
            align: "center",
            w: "full",
          },
          parts,
        ),
      );
    }
    return ui.col({ pad: 14, gap: 10, w: "full" }, nodes);
  }

  function usageMetricRow(label, value) {
    return ui.row({ gap: 8, align: "center", w: "full", py: 2 }, [
      ui.text(label, { size: 12, color: "text-weak", grow: 1 }),
      ui.text(value, { size: 12, color: "text-base", noWrap: true }),
    ]);
  }

  function reportRangeLabel(answered) {
    if (!answered) return "";
    if (answered.scopeMode !== "all") return t("scope." + answered.scopeMode);
    if (answered.range === "between") return answered.from + " – " + answered.to;
    return t(RANGE_KEYS[answered.range] || "range.7d");
  }

  function usageReportNode(view, report, mode, providerId, answered, snapshot) {
    var reportView = model.usageView(report, mode, providerId, snapshot);
    var cost = mode === "cost";
    var formatValue = cost ? model.formatUsd : model.formatTokens;
    var totalText = formatValue(reportView.total);
    var rangeLabel = reportRangeLabel(answered);
    var nodes = [];
    var processed = reportView.tokens.processed;
    if (processed <= 0 && reportView.providers.length === 0) {
      nodes.push(ui.text(t("usage.empty"), { size: 12, color: "text-weak", py: 8 }));
      return ui.col({ pad: 14, gap: 10, w: "full" }, nodes);
    }
    nodes.push(
      ui.col({ fill: "surface-1", border: "border-weak", radius: 8, pad: 12, gap: 2, w: "full" }, [
        ui.text(totalText, { size: 24, weight: "bold", color: "text-strong" }),
        ui.text((cost ? t("usage.apiEstimate") : t("usage.processed")) + " · " + rangeLabel, {
          size: 11,
          color: "text-weak",
        }),
      ]),
    );

    if (reportView.providers.length > 0) {
      var providerRows = [];
      for (var p = 0; p < reportView.providers.length; p++) {
        var line = reportView.providers[p];
        var shareText = model.formatShare(line.share);
        var detail = cost
          ? t("usage.costShare", { share: shareText, tokens: model.formatTokens(line.tokens) })
          : t("usage.tokenShare", { share: shareText, cost: model.formatUsd(line.costUsd) });
        var colorToken = USAGE_SERIES_TOKENS[line.color] || "accent";
        var nameChildren = [
          ui.box({ w: 8, h: 8, radius: 4, fill: colorToken }),
          ui.text(line.name, {
            size: 12,
            weight: "semibold",
            color: "text-base",
            truncate: true,
            grow: 1,
          }),
          ui.text(formatValue(cost ? line.costUsd : line.tokens), {
            size: 12,
            color: "text-base",
            noWrap: true,
          }),
        ];
        providerRows.push(
          ui.col({ gap: 1, py: 3, w: "full" }, [
            ui.row({ gap: 6, align: "center", w: "full" }, nameChildren),
            ui.text(detail + (line.unpricedTokens > 0 ? " · " + t("usage.noPrice") : ""), {
              size: 10,
              color: "text-weak",
              pl: 14,
              truncate: true,
            }),
          ]),
        );
      }
      nodes.push(
        ui.col(
          { fill: "surface-1", border: "border-weak", radius: 8, pad: 12, gap: 2, w: "full" },
          providerRows,
        ),
      );
    }

    var totalsRows = [
      usageMetricRow(t("usage.processedTokens"), model.formatTokens(reportView.tokens.processed)),
      usageMetricRow(t("usage.requests"), model.formatCount(reportView.requests)),
      usageMetricRow(t("usage.cachedInput"), model.formatTokens(reportView.tokens.cachedInput)),
      usageMetricRow(t("usage.uncachedInput"), model.formatTokens(reportView.tokens.uncachedInput)),
      usageMetricRow(t("usage.output"), model.formatTokens(reportView.tokens.output)),
    ];
    if (reportView.cacheSavingsUsd !== undefined) {
      totalsRows.push(
        usageMetricRow(t("usage.cacheSavings"), model.formatUsd(reportView.cacheSavingsUsd)),
      );
    }
    if (reportView.unpricedShare > 0) {
      totalsRows.push(
        ui.text(t("usage.unpriced", { share: model.formatShare(reportView.unpricedShare) }), {
          size: 11,
          color: "text-weak",
          py: 4,
        }),
      );
    }
    nodes.push(
      ui.col({ fill: "surface-1", border: "border-weak", radius: 8, pad: 12, gap: 2, w: "full" }, [
        ui.text(t("usage.totals"), { size: 12, weight: "semibold", color: "text-strong", pb: 4 }),
        ui.col({ gap: 0, w: "full" }, totalsRows),
      ]),
    );

    var shares = model.typeShares(reportView.byType);
    var typeRows = [];
    for (var s = 0; s < shares.length; s++) {
      var part = shares[s];
      typeRows.push(
        ui.row({ gap: 8, align: "center", w: "full", py: 2 }, [
          ui.text(t("usage.type." + part.type), {
            size: 12,
            color: "text-weak",
            w: 90,
          }),
          ui.box({ grow: 1, h: 6, fill: "surface-3", radius: 3 }, [
            ui.box({
              h: 6,
              w: Math.max(0, Math.min(100, Math.round(part.share * 100))) + "%",
              fill: "accent",
              radius: 3,
            }),
          ]),
          ui.text(formatValue(part.value), {
            size: 12,
            color: "text-base",
            w: 90,
            textAlign: "end",
            noWrap: true,
          }),
        ]),
      );
    }
    nodes.push(
      ui.col({ fill: "surface-1", border: "border-weak", radius: 8, pad: 12, gap: 2, w: "full" }, [
        ui.text(cost ? t("usage.costByType") : t("usage.tokensByType"), {
          size: 12,
          weight: "semibold",
          color: "text-strong",
          pb: 4,
        }),
        ui.col({ gap: 0, w: "full" }, typeRows),
      ]),
    );

    var chart = reportView.chart;
    if (chart && chart.dates && chart.dates.length > 1) {
      var chartMax = model.chartMax(chart);
      if (chartMax > 0) {
        var dayRows = [];
        for (var d = 0; d < chart.dates.length; d++) {
          var dayTotal = 0;
          for (var series = 0; series < chart.series.length; series++) {
            dayTotal += chart.series[series].values[d] || 0;
          }
          if (dayTotal <= 0) continue;
          dayRows.push(
            ui.row({ gap: 8, align: "center", w: "full", py: 1 }, [
              ui.text(chart.dates[d], { size: 10, color: "text-weak", w: 78, noWrap: true }),
              ui.box({ grow: 1, h: 6, fill: "surface-3", radius: 3 }, [
                ui.box({
                  h: 6,
                  w: Math.max(1, Math.round((dayTotal / chartMax) * 100)) + "%",
                  fill: "accent",
                  radius: 3,
                }),
              ]),
              ui.text(formatValue(dayTotal), {
                size: 10,
                color: "text-weak",
                w: 80,
                textAlign: "end",
                noWrap: true,
              }),
            ]),
          );
        }
        if (dayRows.length > 0) {
          nodes.push(
            ui.col(
              { fill: "surface-1", border: "border-weak", radius: 8, pad: 12, gap: 2, w: "full" },
              [
                ui.text(cost ? t("usage.dailyCost") : t("usage.dailyTokens"), {
                  size: 12,
                  weight: "semibold",
                  color: "text-strong",
                  pb: 4,
                }),
                ui.col({ gap: 0, w: "full" }, dayRows),
              ],
            ),
          );
        }
      }
    }

    var breakdownButtons = [];
    for (var b = 0; b < BREAKDOWNS.length; b++) {
      breakdownButtons.push(
        headerButton(
          view,
          t("usage.by." + BREAKDOWNS[b]),
          win.breakdown === BREAKDOWNS[b],
          (function (picked) {
            return function () {
              win.breakdown = picked;
              bump();
            };
          })(BREAKDOWNS[b]),
          { key: "usage-breakdown-" + BREAKDOWNS[b] },
        ),
      );
    }
    var breakdownRows = model.breakdownRows(report, mode, win.breakdown, providerId, snapshot);
    var rowNodes = [];
    for (var r = 0; r < breakdownRows.length; r++) {
      var entryRow = breakdownRows[r];
      var rowChildren = [];
      if (entryRow.color !== undefined) {
        rowChildren.push(
          ui.box({
            w: 8,
            h: 8,
            radius: 4,
            fill: USAGE_SERIES_TOKENS[entryRow.color] || "accent",
          }),
        );
      }
      rowChildren.push(
        ui.text(entryRow.name, {
          size: 12,
          color: "text-base",
          grow: 1,
          truncate: true,
          noWrap: true,
        }),
      );
      rowChildren.push(
        ui.text(formatValue(entryRow.value), {
          size: 12,
          color: "text-base",
          w: 86,
          textAlign: "end",
          noWrap: true,
        }),
      );
      rowChildren.push(
        ui.text(model.formatShare(entryRow.share), {
          size: 11,
          color: "text-weak",
          w: 58,
          textAlign: "end",
          noWrap: true,
        }),
      );
      rowChildren.push(
        ui.text(cost ? model.formatTokens(entryRow.tokens) : model.formatUsd(entryRow.costUsd), {
          size: 11,
          color: "text-weak",
          w: 86,
          textAlign: "end",
          noWrap: true,
        }),
      );
      if (win.breakdown === "model") {
        var cacheText =
          entryRow.cache && entryRow.cache.judged
            ? entryRow.cache.text + (entryRow.cache.low ? " ⚠" : "")
            : entryRow.cache
              ? entryRow.cache.text
              : "—";
        rowChildren.push(
          ui.text(cacheText, {
            size: 11,
            color: entryRow.cache && entryRow.cache.low ? "status-warning" : "text-weak",
            w: 50,
            textAlign: "end",
            noWrap: true,
          }),
        );
      }
      rowNodes.push(ui.row({ gap: 6, align: "center", w: "full", py: 2 }, rowChildren));
    }
    if (rowNodes.length === 0) {
      rowNodes.push(ui.text(t("usage.empty"), { size: 12, color: "text-weak", py: 4 }));
    }
    nodes.push(
      ui.col({ fill: "surface-1", border: "border-weak", radius: 8, pad: 12, gap: 4, w: "full" }, [
        ui.row({ gap: 8, align: "center", wrap: true, w: "full" }, [
          ui.text(t("usage.breakdown"), {
            size: 12,
            weight: "semibold",
            color: "text-strong",
            grow: 1,
          }),
          ui.row({ gap: 4, align: "center" }, breakdownButtons),
        ]),
        ui.col({ gap: 0, w: "full" }, rowNodes),
      ]),
    );
    return ui.col({ pad: 14, gap: 10, w: "full" }, nodes);
  }

  function usageWindowBody(view) {
    var scope = win.scope || { directory: undefined, sessionID: undefined };
    var entry = entryFor(scope.directory, scope.sessionID);
    ensureLoaded(entry);
    var snapshot = entry.snapshot;
    var report = win.answered ? win.answered.report : undefined;
    var providerInfo = usageProviderOptions(win.view, report, snapshot, win.providerId);
    var providerId = providerInfo.picked;
    var body = [];
    var failure = failureTextFor(entry);
    if (failure && win.view === "limits" && !snapshot) {
      return failureBlock(
        view,
        t("window.error", { message: failure }),
        function () {
          retryEntry(entry);
        },
        false,
      );
    }
    if (failure && win.view === "limits" && snapshot) {
      body.push(
        ui.text(t("window.error", { message: failure }), {
          size: 11,
          color: "status-danger",
          px: 14,
          pt: 8,
        }),
      );
    }
    if (win.view === "limits") {
      if (!snapshot) {
        body.push(loadingBlock(t("window.loading")));
      } else {
        body.push(limitsNode(view, snapshot, win.providerId));
      }
    } else {
      var query = usageQuestion();
      if (!query) {
        var problem = win.scopeMode !== "all" ? t("scope.needsSession") : t("range.badDates");
        body.push(ui.col({ pad: 16 }, [ui.text(problem, { size: 12, color: "text-weak" })]));
      } else if (win.error && !win.answered) {
        body.push(
          ui.col({ pad: 16, gap: 8 }, [
            ui.text(t("usage.error", { message: win.error }), {
              size: 12,
              color: "status-danger",
            }),
          ]),
        );
      } else if (!win.answered && win.loading) {
        body.push(loadingBlock(t("usage.loading")));
      } else if (report) {
        if (win.loading) {
          body.push(ui.row({ px: 14, pt: 8 }, [ui.shimmer(t("usage.loading"), { size: 11 })]));
        }
        if (win.error) {
          body.push(
            ui.text(t("usage.error", { message: win.error }), {
              size: 11,
              color: "status-danger",
              px: 14,
            }),
          );
        }
        body.push(
          usageReportNode(
            view,
            report,
            win.view === "tokens" ? "tokens" : "cost",
            providerId,
            win.answered,
            snapshot,
          ),
        );
      } else if (win.error) {
        body.push(
          ui.col({ pad: 16 }, [
            ui.text(t("usage.error", { message: win.error }), {
              size: 12,
              color: "status-danger",
            }),
          ]),
        );
      } else {
        body.push(loadingBlock(t("usage.loading")));
      }
    }
    return ui.col({ gap: 0, w: "full" }, body);
  }

  function usageWindowNode(view) {
    var scope = win.scope || { directory: undefined, sessionID: undefined };
    var entry = entryFor(scope.directory, scope.sessionID);
    var snapshot = entry.snapshot;
    var report = win.answered ? win.answered.report : undefined;
    return ui.col({ w: "full", h: "full", fill: "bg-base" }, [
      renderHeader(view, snapshot, report),
      ui.divider(),
      ui.box({ grow: 1, scrollY: true, w: "full" }, [usageWindowBody(view)]),
    ]);
  }

  // --- settings page -------------------------------------------------------------------------

  function settingsDescription(key) {
    var descKey = "setting." + key + ".description";
    if (t.has(descKey)) return t(descKey);
    return undefined;
  }

  function settingTitle(key) {
    var titleKey = "setting." + key;
    if (t.has(titleKey)) return t(titleKey);
    return humanizeKey(key);
  }

  function numberStep(key, rule) {
    if (key === "colors.warningBelow" || key === "colors.lowBelow") return 5;
    if (key === "statusLine.autoScrollSeconds") return 5;
    if (key === "layout.providerGap") return 1;
    if (key === "words.resetDecimals") return 1;
    return rule && rule.integer ? 1 : 1;
  }

  function numberBounds(rule) {
    var min;
    var max;
    if (rule && rule.above !== undefined) min = rule.above + (rule.integer ? 1 : 0.1);
    else if (rule && rule.min !== undefined) min = rule.min;
    else min = undefined;
    if (rule && rule.max !== undefined) max = rule.max;
    return { min: min, max: max };
  }

  function settingControl(view, key, rule) {
    var current = currentSetting(key);
    if (!rule) return ui.text("—", { size: 12, color: "text-weak" });
    if (rule.kind === "boolean") {
      return ui.switch({
        key: "quota-setting-" + key,
        checked: current === true,
        onChange: function (event) {
          setDraft(key, event && event.checked === true);
        },
      });
    }
    if (rule.kind === "choice") {
      var options = [];
      var values = rule.values || [];
      for (var i = 0; i < values.length; i++) {
        options.push({
          value: values[i],
          label: choiceLabel(t, key, values[i]),
        });
      }
      return ui.select({
        key: "quota-setting-" + key,
        value: current === undefined ? "" : String(current),
        options: options,
        onChange: function (event) {
          setDraft(key, event ? event.value : "");
        },
      });
    }
    if (rule.kind === "color") {
      var colorOptions = [{ value: "", label: t("settings.default") }];
      for (var c = 0; c < COLOR_CHOICES.length; c++) {
        colorOptions.push({ value: COLOR_CHOICES[c], label: COLOR_CHOICES[c] });
      }
      if (typeof current === "string" && current && COLOR_CHOICES.indexOf(current) < 0) {
        colorOptions.push({ value: current, label: current });
      }
      return ui.select({
        key: "quota-setting-" + key,
        value: current === undefined ? "" : String(current),
        options: colorOptions,
        onChange: function (event) {
          var value = event ? event.value : "";
          if (value === "") resetDraftKey(key);
          else setDraft(key, value);
        },
      });
    }
    if (rule.kind === "number") {
      var step = numberStep(key, rule);
      var bounds = numberBounds(rule);
      var value = isFiniteNumber(current) ? current : rule.default || 0;
      var decimals = rule.integer ? 0 : 1;
      var display = value.toFixed(decimals);
      return ui.row({ gap: 4, align: "center" }, [
        ui.button({
          key: "quota-setting-" + key + "-minus",
          text: "−",
          size: "small",
          variant: "ghost",
          onPress: function () {
            var next = value - step;
            if (bounds.min !== undefined && next < bounds.min) next = bounds.min;
            if (bounds.max !== undefined && next > bounds.max) next = bounds.max;
            setDraft(key, next);
          },
        }),
        ui.text(display, {
          size: 12,
          color: "text-base",
          w: 48,
          textAlign: "center",
          tabular: true,
        }),
        ui.button({
          key: "quota-setting-" + key + "-plus",
          text: "+",
          size: "small",
          variant: "ghost",
          onPress: function () {
            var next = value + step;
            if (bounds.min !== undefined && next < bounds.min) next = bounds.min;
            if (bounds.max !== undefined && next > bounds.max) next = bounds.max;
            setDraft(key, next);
          },
        }),
      ]);
    }
    if (rule.kind === "separator") {
      var choices = [" · ", " | ", " • ", "  ", ""];
      var sepOptions = [];
      var found = false;
      for (var s = 0; s < choices.length; s++) {
        var choice = choices[s];
        var label = choice === "" ? "(none)" : choice;
        sepOptions.push({ value: choice, label: label });
        if (choice === String(current === undefined ? "" : current)) found = true;
      }
      if (!found) sepOptions.push({ value: String(current), label: String(current) });
      return ui.select({
        key: "quota-setting-" + key,
        value: String(current === undefined ? "" : current),
        options: sepOptions,
        onChange: function (event) {
          setDraft(key, event ? event.value : "");
        },
      });
    }
    return ui.text("—", { size: 12, color: "text-weak" });
  }

  function providerSwitchRow(view, provider) {
    var off = currentSetting("providers.off");
    var disabled = Array.isArray(off) && off.indexOf(provider.id) >= 0;
    return ui.settingsRow(
      {
        id: "quota-provider-" + provider.id,
        title: provider.label,
        description: provider.id,
      },
      ui.switch({
        key: "quota-provider-switch-" + provider.id,
        checked: !disabled,
        onChange: function (event) {
          var list = Array.isArray(off) ? off.slice() : [];
          var enabled = event && event.checked === true;
          var index = list.indexOf(provider.id);
          if (enabled && index >= 0) list.splice(index, 1);
          if (!enabled && index < 0) list.push(provider.id);
          setDraft("providers.off", list);
        },
      }),
    );
  }

  function settingsSectionNode(view, section) {
    var rows = [];
    var keys = section.keys || [];
    for (var i = 0; i < keys.length; i++) {
      var key = keys[i];
      var rule = settingsState.rules[key];
      if (!rule || rule.fileOnly) continue;
      var desc = settingsDescription(key);
      var title = settingTitle(key);
      rows.push(
        ui.settingsRow(
          {
            id: "quota-setting-" + key,
            title: title,
            description: desc,
          },
          settingControl(view, key, rule),
        ),
      );
    }
    var children = [];
    var header = [
      ui.text(t(section.title), { size: 13, weight: "semibold", color: "text-strong" }),
    ];
    if (section.description && t.has(section.description)) {
      header.push(ui.text(t(section.description), { size: 11, color: "text-weak", wrap: true }));
    }
    children.push(ui.col({ gap: 2 }, header));
    if (rows.length > 0) {
      children.push(ui.settingsList({}, rows));
    }
    children.push(
      ui.row({ gap: 6, align: "center" }, [
        ui.spacer(),
        ui.button({
          key: "quota-section-reset-" + section.title,
          text: t("settings.resetSection"),
          size: "small",
          variant: "ghost",
          onPress: function () {
            resetDraftSection(keys);
          },
        }),
      ]),
    );
    return ui.col({ gap: 6, w: "full" }, children);
  }

  function settingsPageNode(view) {
    if (!settingsState.loaded) {
      if (settingsState.error) {
        return ui.col({ pad: 16, gap: 8 }, [
          ui.text(
            settingsState.errorKind === "unavailable"
              ? t("settings.unavailable")
              : t("settings.error", { message: settingsState.error }),
            {
              size: 12,
              color: "status-danger",
            },
          ),
          ui.button({
            text: t("panel.retry"),
            size: "small",
            variant: "ghost",
            onPress: function () {
              loadSettings(true);
            },
          }),
        ]);
      }
      return ui.col({ pad: 16, gap: 8 }, [ui.shimmer(t("settings.loading"), { size: 12 })]);
    }
    var draftKeys = Object.keys(settingsState.draft);
    var dirty = draftKeys.length > 0;
    var headerChildren = [ui.text(t("settings.intro"), { size: 12, color: "text-weak" })];
    if (settingsState.path) {
      headerChildren.push(
        ui.text(t("settings.path", { path: settingsState.path }), {
          size: 11,
          color: "text-weaker",
          truncate: true,
          noWrap: true,
        }),
      );
    }
    var actions = [
      ui.text(
        dirty
          ? t("settings.unsaved", { count: draftKeys.length })
          : settingsState.savedAt
            ? t("settings.saved")
            : t("settings.unsaved.none"),
        { size: 11, color: dirty ? "status-warning" : "text-weak" },
      ),
      ui.button({
        key: "quota-settings-discard",
        text: t("settings.discard"),
        size: "small",
        variant: "ghost",
        disabled: !dirty || settingsState.saving,
        onPress: function () {
          discardDraft();
        },
      }),
      ui.button({
        key: "quota-settings-save",
        text: t("settings.save"),
        size: "small",
        variant: "primary",
        loading: settingsState.saving,
        disabled: !dirty || settingsState.saving,
        onPress: function () {
          saveSettingsPage();
        },
      }),
    ];
    var nodes = [
      ui.col({ gap: 4, w: "full" }, [
        ui.row({ gap: 8, align: "center", w: "full" }, [
          ui.col({ gap: 2, grow: 1 }, headerChildren),
          ui.row({ gap: 6, align: "center" }, actions),
        ]),
        settingsState.saveError
          ? ui.text(settingsState.saveError, {
              size: 11,
              color: "status-danger",
              wrap: true,
            })
          : ui.text("", { size: 1 }),
      ]),
    ];
    for (var i = 0; i < SETTINGS_SECTIONS.length; i++) {
      nodes.push(settingsSectionNode(view, SETTINGS_SECTIONS[i]));
    }
    var providerRows = [];
    for (var p = 0; p < settingsState.providers.length; p++) {
      providerRows.push(providerSwitchRow(view, settingsState.providers[p]));
    }
    if (providerRows.length > 0) {
      nodes.push(
        ui.col({ gap: 6, w: "full" }, [
          ui.col({ gap: 2 }, [
            ui.text(t("section.providers"), {
              size: 13,
              weight: "semibold",
              color: "text-strong",
            }),
            ui.text(t("section.providers.description"), {
              size: 11,
              color: "text-weak",
              wrap: true,
            }),
          ]),
          ui.settingsList({}, providerRows),
        ]),
      );
    }
    return ui.col({ pad: 16, gap: 14, w: "full", scrollY: true }, nodes);
  }

  // --- contributions -------------------------------------------------------------------------

  ctx.AddCommand({
    id: "quota",
    title: t("command.quota"),
    description: t("command.quota.description"),
    keywords: "usage limits tokens cost",
    featured: true,
    run: function () {
      openUsage();
    },
  });

  panelContrib = ctx.AddPanel({
    id: PANEL_ID,
    title: t("panel.tab"),
    description: t("panel.description"),
    icon: "status",
    order: 100,
    list: function (sessionId) {
      var session = sessionId ? Sessions.Get(sessionId) : Sessions.Routed();
      if (session && !sessionOnOwnServer(session)) return [];
      var scope = scopeOfSession(session);
      var entry = entries.get(scopeKey(scope.directory, scope.sessionID));
      var settings = model.settingsOf(entry ? entry.snapshot : undefined);
      if (!settings.sidebar.show) return [];
      return [{ instance: "main", title: t("panel.tab"), pinned: true }];
    },
    render: function (view, props) {
      var scope = scopeFromProps(props);
      if (!scope.local) {
        return view.Memo(
          "quota-panel-foreign",
          changed.Version() + "|" + (props ? props.sessionId : ""),
          function () {
            return ui.col({ pad: 12 }, [
              ui.text(t("panel.onlyLocal"), { size: 12, color: "text-weak", wrap: true }),
            ]);
          },
        );
      }
      var entry = entryFor(scope.directory, scope.sessionID);
      ensureLoaded(entry);
      var version =
        changed.Version() +
        "|" +
        entry.key +
        "|" +
        nowMs +
        "|" +
        (props && props.active ? "1" : "0") +
        "|" +
        (entry.snapshot ? entry.snapshot.revision : "none") +
        "|" +
        panelOpen.Version() +
        "|" +
        (panelOpen.Get() === false ? "0" : "1");
      return view.Memo("quota-panel", version, function () {
        return panelBody(view, entry);
      });
    },
  });

  ctx.AddTitlebarItem({
    id: PANEL_ID,
    show: function () {
      return titlebarView();
    },
    run: function () {
      openUsage();
    },
  });

  ctx.AddComposerPill({
    id: PANEL_ID,
    show: function (props) {
      return composerView(props);
    },
    run: function (props) {
      var scope = scopeFromProps(props);
      if (scope.local && scope.sessionID) openUsageFor(scope, { scoped: true });
    },
  });

  ctx.AddSlot({
    id: "quota-status",
    at: "window.bottom",
    order: 0,
    render: function (view, props) {
      var version =
        changed.Version() +
        "|" +
        nowMs +
        "|" +
        stripStart +
        "|" +
        (props && props.width ? props.width : 0);
      return view.Memo("quota-strip", version, function () {
        return stripNode(view, props);
      });
    },
  });

  ctx.AddSlot({
    id: "quota-session-menu",
    at: "session.location.menu",
    order: 0,
    render: function (view, props) {
      if (!props || !props.sessionId) return null;
      var session = Sessions.Get(props.sessionId);
      if (session && !sessionOnOwnServer(session)) return null;
      var scoped = session || {
        id: props.sessionId,
        directory: props.directory || "",
        serverId: "local",
      };
      if (!sessionOnOwnServer(scoped)) return null;
      return ui.button({
        key: "quota-session-menu-button",
        text: t("menu.sessionUsage"),
        variant: "ghost",
        onPress: function () {
          openUsageFor(scopeOfSession(scoped), {
            scoped: true,
            view: "cost",
            scopeMode: "session",
          });
        },
      });
    },
  });

  ctx.AddWindow({
    id: USAGE_WINDOW_ID,
    title: t("window.title"),
    width: 620,
    height: 720,
    minWidth: 380,
    minHeight: 360,
    render: function (view, props) {
      var version =
        changed.Version() +
        "|" +
        nowMs +
        "|" +
        win.view +
        "|" +
        win.scopeMode +
        "|" +
        win.range +
        "|" +
        (win.providerId || "") +
        "|" +
        win.breakdown +
        "|" +
        win.askedSeq +
        "|" +
        (win.loading ? "1" : "0") +
        "|" +
        (win.refreshing ? "1" : "0") +
        "|" +
        (win.error || "") +
        "|" +
        (win.answered
          ? (win.answered.report ? win.answered.report.generatedAtMs : "none") +
            ":" +
            win.answered.range +
            ":" +
            win.answered.scopeMode
          : "none") +
        "|" +
        (win.scope.directory || "") +
        "|" +
        (win.scope.sessionID || "") +
        "|" +
        fromEditor.Version() +
        "|" +
        toEditor.Version() +
        "|" +
        (props ? props.width : 0) +
        "|" +
        (props ? props.height : 0);
      return view.Memo("quota-usage-window", version, function () {
        return usageWindowNode(view);
      });
    },
    onClose: function () {
      win.open = false;
      win.askedSeq += 1;
      bump();
    },
  });

  ctx.AddSettingsPage({
    id: "quota",
    title: t("settings.title"),
    description: "Quota, usage and cost in OpenCode",
    icon: "status",
    render: function (view) {
      if (!settingsState.loaded && !settingsState.loading && !settingsState.error) {
        task.defer(function () {
          loadSettings(false);
        });
      }
      var version =
        changed.Version() +
        "|" +
        (settingsState.loaded ? "1" : "0") +
        "|" +
        (settingsState.loading ? "1" : "0") +
        "|" +
        (settingsState.error || "") +
        "|" +
        (settingsState.saving ? "1" : "0") +
        "|" +
        (settingsState.saveError || "") +
        "|" +
        Object.keys(settingsState.draft).length +
        "|" +
        settingsState.savedAt;
      return view.Memo("quota-settings-page", version, function () {
        return ui.col({ w: "full", h: "full", fill: "bg-base" }, [settingsPageNode(view)]);
      });
    },
  });

  // --- lifecycle and polling -----------------------------------------------------------------

  Sessions.RoutedChanged.Connect(function () {
    var scope = routedScope();
    var entry = entryFor(scope.directory, scope.sessionID);
    ensureLoaded(entry);
    if (win.open && win.followRouted) {
      win.scope = { directory: scope.directory, sessionID: scope.sessionID };
      if (win.view !== "limits") requestUsage();
    }
    bump();
  });

  Windows.Changed.Connect(function (id) {
    if (id === USAGE_WINDOW_ID) {
      var open = Windows.IsOpen(USAGE_WINDOW_ID);
      if (open !== win.open) {
        win.open = open;
        if (!open) win.askedSeq += 1;
        bump();
      }
    }
  });

  Server.OnEvent("rpc.slkiser.opencode-quota", { server: "local" }).Connect(function (event) {
    var payload = event && event.data ? event.data : undefined;
    var snapshot =
      payload && payload.snapshot
        ? payload.snapshot
        : payload && payload.data && payload.data.snapshot
          ? payload.data.snapshot
          : undefined;
    if (!snapshot || !Array.isArray(snapshot.providers)) return;
    var applied = false;
    entries.forEach(function (entry) {
      var matches = false;
      if (snapshot.sessionID) {
        matches =
          entry.sessionID === snapshot.sessionID &&
          (!event || !event.directory || !entry.directory || entry.directory === event.directory);
      } else {
        matches = !entry.sessionID;
      }
      if (!matches) return;
      if (applySnapshot(entry, snapshot)) {
        entry.loaded = true;
        entry.failure = undefined;
        applied = true;
      }
    });
    if (applied) bump();
  });

  var clock = setInterval(function () {
    nowMs = Date.now();
    bump();
  }, CLOCK_MS);

  var autoTick = setInterval(function () {
    if (!Sessions.Routed()) return;
    var scope = routedScope();
    var entry = entries.get(scopeKey(scope.directory, scope.sessionID));
    if (!entry || !entry.snapshot) return;
    var settings = model.settingsOf(entry.snapshot);
    var seconds = settings.statusLine.autoScrollSeconds;
    if (!(seconds > 0)) return;
    var groups = model.pickedGroups(entry.snapshot, settings, "statusLine", nowMs);
    if (groups.length === 0) return;
    var layout = stripLayoutFor(groups, settings, nowMs, undefined);
    if (layout.hiddenAfter <= 0 && layout.start <= 0) return;
    var elapsed = Date.now() - stripLastAdvanceMs;
    if (elapsed < seconds * 1000) return;
    var next = layout.start + layout.count;
    stripStart = next >= groups.length ? 0 : next;
    stripLastAdvanceMs = Date.now();
    bump();
  }, AUTO_TICK_MS);

  ctx.Disposing.Connect(function () {
    clearInterval(clock);
    clearInterval(autoTick);
  });

  // The first snapshot of the routed session (or the server's own folder on Home).
  task.spawn(function () {
    var scope = routedScope();
    var entry = entryFor(scope.directory, scope.sessionID);
    if (!entry.loading && !entry.loaded && !entry.snapshot) loadEntry(entry, "snapshot");
  });

  // Poll every active snapshot on the same cadence as the TUI.
  task.spawn(async function () {
    while (true) {
      await task.wait(POLL_SECONDS);
      var active = [];
      entries.forEach(function (entry) {
        if (Date.now() - entry.touchedAt < 15 * 60 * 1000) active.push(entry);
      });
      for (var i = 0; i < active.length; i++) {
        var entry = active[i];
        if (entry.loading) continue;
        await loadEntry(entry, "refresh", "poll");
      }
    }
  });
});
