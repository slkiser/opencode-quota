"use strict";

const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");
const fmt = require("./format");
const { t } = require("./i18n");
const { createSettingsController } = require("./settings-view");
const usageView = require("./usage-view");

const RPC_ID = "slkiser.opencode-quota";
const PLUGIN_VERSION = "6.4.1";

const DEFAULT_VALUES = {
  "sidebar.show": true,
  "sidebar.sessionTokens": true,
  "sidebar.runsOut": true,
  "sidebar.hidden": [],
  "sidebar.providerOrder": [],
  "sidebar.rowOrder": {},
  "sidebar.names": {},
  "collapsed.show": true,
  "collapsed.runsOut": false,
  "collapsed.hidden": [],
  "collapsed.providerOrder": [],
  "collapsed.rowOrder": {},
  "collapsed.window": {},
  "statusLine.show": true,
  "statusLine.withSidePanel": true,
  "statusLine.composerPill": true,
  "statusLine.runsOut": false,
  "statusLine.hidden": [],
  "statusLine.providerOrder": [],
  "statusLine.rowOrder": {},
  "statusLine.window": {},
  "statusLine.detail": "auto",
  "statusLine.home": false,
  "toast.show": true,
  "toast.runsOut": true,
  "toast.afterReply": "low",
  "toast.afterQuestion": false,
  "toast.afterCompaction": true,
  "toast.whenAllFail": true,
  "toast.resetNotice": "off",
  "toast.layout": "grouped",
  "toast.seconds": 9,
  "toast.sessionTokens": true,
  "colors.levelBy": "left",
  "colors.warningBelow": 50,
  "colors.lowBelow": 20,
  "layout.bar": "blocks",
  "layout.barWidth": "fill",
  "layout.evenUse": true,
  "layout.indent": 1,
  "layout.labelWidth": 8,
  "layout.providerGap": 1,
  "layout.separator": " · ",
  "words.percent": "left",
  "words.reset": "smart",
  "words.resetDecimals": 1,
  "words.rowNames": "short",
  "words.detail": "summary",
  "words.onlyCurrentModel": false,
  "words.sessionTokens": "current",
  "providers.off": [],
};

function localDate(date) {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

module.exports = plugin.defineWindow((ctx) => {
  const Server = ctx.GetService("Server");
  const Sessions = ctx.GetService("Sessions");
  const Layout = ctx.GetService("Layout");
  const I18n = ctx.GetService("I18n");
  const Dialog = ctx.GetService("Dialog");
  const Toast = ctx.GetService("Toast");
  const Store = ctx.GetService("Store");

  const changed = ctx.CreateSignal();
  const today = new Date();
  const startedAtMs = Date.now();
  let nowMs = startedAtMs;
  let stopped = false;

  let snapshot = null;
  let snapshotLoading = false;
  let snapshotRefreshing = false;
  let snapshotError = "";
  let snapshotSessionID;

  const usageState = {
    report: null,
    loading: false,
    error: "",
    answeredKey: "",
    inflightKey: "",
  };
  let usageSeq = 0;

  const dialogState = {
    view: "limits",
    scope: "all",
    range: "7d",
    providerId: undefined,
    breakdown: "model",
    modelKey: undefined,
    from: localDate(new Date(today.getFullYear(), today.getMonth(), 1)),
    to: localDate(today),
  };

  const panelStore = Store.Value("panel", { open: true });
  const seenNotices = new Set();
  let firstSnapshot = true;
  const lastBusy = new Map();
  let lowToastShownForSession = new Set();

  function currentSessionId() {
    try {
      const session = Sessions.Routed();
      return session && session.id ? session.id : undefined;
    } catch {
      return undefined;
    }
  }

  function valuesFromDefaults() {
    const values = {};
    for (const [key, value] of Object.entries(DEFAULT_VALUES)) {
      values[key] = Array.isArray(value)
        ? value.slice()
        : value && typeof value === "object"
          ? JSON.parse(JSON.stringify(value))
          : value;
    }
    return values;
  }

  function getValues() {
    const values = valuesFromDefaults();
    const snapValues = snapshot && snapshot.settings && snapshot.settings.values;
    if (snapValues && typeof snapValues === "object") {
      for (const [key, value] of Object.entries(snapValues)) values[key] = value;
    }
    return values;
  }

  function wordsFrom(values) {
    if (snapshot && snapshot.words && typeof snapshot.words === "object") return snapshot.words;
    return {
      percent: values["words.percent"] || "left",
      reset: values["words.reset"] || "smart",
      resetDecimals: values["words.resetDecimals"] ?? 1,
      rowNames: values["words.rowNames"] || "short",
      detail: values["words.detail"] || "summary",
      onlyCurrentModel: Boolean(values["words.onlyCurrentModel"]),
      sessionTokens: values["words.sessionTokens"] || "current",
    };
  }

  function currentWords() {
    return wordsFrom(getValues());
  }

  function notify() {
    changed.Fire();
  }

  function unwrapRpc(res) {
    return fmt.wrapRpc(res);
  }

  async function rpc(method, input) {
    return unwrapRpc(await Server.RpcAsync(RPC_ID, method, input || {}));
  }

  function queryKeyFor(state, sessionID) {
    if (state.view === "limits") return "";
    const query = usageView.queryForChoice(state, sessionID);
    return query ? `${JSON.stringify(query)}|${sessionID || ""}` : "";
  }

  function handleResetNotices(nextSnapshot) {
    const notices = Array.isArray(nextSnapshot.resetNotices) ? nextSnapshot.resetNotices : [];
    if (firstSnapshot) {
      for (const notice of notices) seenNotices.add(notice.id);
      firstSnapshot = false;
      return;
    }
    const values = getValues();
    const words = currentWords();
    const setting = values["toast.resetNotice"] || "off";
    const showToast = values["toast.show"] !== false && setting !== "off";
    for (const notice of notices) {
      if (seenNotices.has(notice.id)) continue;
      seenNotices.add(notice.id);
      if (!showToast) continue;
      if (setting === "weekly" && notice.window !== "week") continue;
      if (notice.atMs !== undefined && notice.atMs < startedAtMs) continue;
      const provider = (nextSnapshot.providers || []).find(
        (item) => item.providerId === notice.providerId,
      );
      const providerLabel = provider ? provider.label : notice.providerId;
      const title = notice.account ? `${providerLabel} (${notice.account})` : providerLabel;
      const windowInfo = fmt.WINDOWS[notice.window];
      const windowLabel = windowInfo ? windowInfo.label : notice.window || "";
      const facts = fmt.percentText(words, notice.percentRemaining, true);
      const message = `${windowLabel}额度已重置：${title} ${notice.label || notice.rowId} 已恢复可用（${facts}）。`;
      try {
        Toast.Show({
          title: t("toast.resetTitle"),
          description: message,
          variant: "success",
          icon: "status",
          duration: Math.max(1, Number(values["toast.seconds"]) || 9) * 1000,
        });
      } catch {}
    }
  }

  function allProvidersFailed(snap) {
    if (!snap || !Array.isArray(snap.providers) || snap.providers.length === 0) return false;
    return snap.providers.every((provider) => Boolean(provider.error));
  }

  function handleTurnToasts(session) {
    if (!session || !session.id) return;
    const wasBusy = lastBusy.get(session.id);
    lastBusy.set(session.id, Boolean(session.busy));
    if (!wasBusy || session.busy) return;
    if (session.id !== currentSessionId()) return;
    const values = getValues();
    if (values["toast.show"] === false) return;
    const setting = values["toast.afterReply"] || "off";
    if (setting === "off") return;
    const snap = snapshot;
    if (!snap) return;
    const words = currentWords();
    const warningBelow = Number(values["colors.warningBelow"] ?? 50);
    const threshold = Math.max(Number(values["colors.lowBelow"] ?? 20), warningBelow);
    const high = (snap.providers || []).some((provider) =>
      (provider.rows || []).some(
        (row) => typeof row.percentRemaining === "number" && row.percentRemaining < threshold,
      ),
    );
    if (setting === "low" && !high) return;
    if (lowToastShownForSession.has(session.id) && !high) return;
    const groups = fmt.visibleGroups(snap, values, "toast", words);
    const lines = [];
    for (const group of groups) {
      const error = fmt.errorWords(group, nowMs);
      if (error) {
        lines.push(`${group.title}：${error}`);
        continue;
      }
      const parts = [];
      for (const item of group.rows) {
        const facts = fmt.rowFacts(item, group, {
          words,
          values,
          nowMs,
          names: "words",
          percent: "words",
          evenUse: false,
          pace: values["toast.runsOut"] ? "runsOut" : undefined,
        });
        parts.push(`${facts.name} ${facts.value}${facts.reset ? ` ${facts.reset}` : ""}`);
      }
      if (parts.length) lines.push(`${group.title}：${parts.join(" · ")}`);
    }
    if (lines.length) {
      try {
        Toast.Show({
          title: t("toast.title"),
          description: lines.join("\n"),
          variant: "default",
          icon: "status",
          duration: Math.max(1, Number(values["toast.seconds"]) || 9) * 1000,
        });
      } catch {}
    }
  }

  async function loadSnapshot(mode) {
    if (stopped) return;
    const sessionID = currentSessionId();
    if (mode === "refresh") {
      if (snapshotRefreshing) return;
      snapshotRefreshing = true;
      notify();
    } else if (snapshotLoading && snapshotSessionID === sessionID) {
      return;
    } else {
      snapshotLoading = true;
    }
    try {
      const input = sessionID ? { sessionID } : {};
      const out =
        mode === "refresh"
          ? await rpc("refresh", { reason: "manual", ...input })
          : await rpc("snapshot", input);
      const next = out.snapshot || null;
      if (next) {
        snapshot = next;
        snapshotSessionID = sessionID;
        snapshotError = "";
        handleResetNotices(next);
        if (
          mode === "refresh" &&
          allProvidersFailed(next) &&
          getValues()["toast.whenAllFail"] !== false
        ) {
          const values = getValues();
          if (values["toast.show"] !== false) {
            const text = (next.providers || [])
              .map(
                (provider) => `${provider.label}：${fmt.errorText(provider.error, provider.label)}`,
              )
              .join("；");
            try {
              Toast.Error(t("toast.title"), text);
            } catch {}
          }
        }
      }
    } catch (error) {
      const message = error && error.message ? String(error.message) : String(error);
      snapshotError = message;
      if (mode === "refresh") {
        try {
          Toast.Error(t("toast.title"), message);
        } catch {}
      }
    } finally {
      snapshotLoading = false;
      snapshotRefreshing = false;
      notify();
    }
  }

  async function loadUsage(force) {
    if (stopped) return;
    const sessionID = currentSessionId();
    const query = usageView.queryForChoice(dialogState, sessionID);
    if (!query) {
      usageSeq += 1;
      usageState.report = null;
      usageState.loading = false;
      usageState.error = "";
      usageState.answeredKey = "";
      usageState.inflightKey = "";
      notify();
      return;
    }
    const key = `${JSON.stringify(query)}|${sessionID || ""}`;
    if (!force && usageState.answeredKey === key && usageState.report) return;
    if (!force && usageState.inflightKey === key) return;
    if (!force && usageState.answeredKey !== key) usageState.report = null;
    usageState.inflightKey = key;
    usageState.loading = true;
    usageState.error = "";
    const seq = ++usageSeq;
    notify();
    try {
      const out = await rpc("usage", query);
      if (seq !== usageSeq || stopped) return;
      usageState.report = out.report || null;
      usageState.answeredKey = key;
      usageState.error = "";
    } catch (error) {
      if (seq !== usageSeq || stopped) return;
      usageState.error = error && error.message ? String(error.message) : String(error);
      usageState.report = null;
      usageState.answeredKey = "";
    } finally {
      if (seq === usageSeq) {
        usageState.loading = false;
        usageState.inflightKey = "";
        notify();
      }
    }
  }

  async function refreshAll() {
    if (snapshotRefreshing) return;
    await loadSnapshot("refresh");
    if (dialogState.view !== "limits") await loadUsage(true);
  }

  function setDialogState(patch) {
    const prevKey = queryKeyFor(dialogState, currentSessionId());
    const prevView = dialogState.view;
    Object.assign(dialogState, patch);
    if (patch.modelKey === undefined && patch.view !== undefined) dialogState.modelKey = undefined;
    if (patch.view !== undefined && patch.view !== prevView) {
      if (patch.view === "limits") {
        usageState.error = "";
      }
    }
    const nextKey = queryKeyFor(dialogState, currentSessionId());
    notify();
    if (dialogState.view !== "limits" && nextKey !== prevKey) {
      task.spawn(() => loadUsage(false));
    }
  }

  function openUsageDialog(initial) {
    if (initial && typeof initial === "object") Object.assign(dialogState, initial);
    dialogState.modelKey = undefined;
    try {
      Dialog.Open("usage");
    } catch {}
    notify();
    if (dialogState.view !== "limits") task.spawn(() => loadUsage(false));
    else task.spawn(() => loadSnapshot("snapshot"));
  }

  function setPanelOpen(open) {
    panelStore.Set({ open: Boolean(open) });
    notify();
  }

  function isPanelOpen() {
    const value = panelStore.Get();
    return !value || value.open !== false;
  }

  const shared = {
    version: () => changed.Version(),
    notify,
    snapshot: () => snapshot,
    sessionID: currentSessionId,
    refreshSnapshot: async () => {
      await loadSnapshot("snapshot");
    },
    defaultValue: (key) => DEFAULT_VALUES[key],
    isPanelOpen,
    setPanelOpen,
  };

  const settingsController = createSettingsController(ctx, shared);

  // Date editors for the "between" usage range.
  const dateEditors = {};
  for (const field of ["from", "to"]) {
    const editor = ctx.CreateEditor(dialogState[field]);
    dateEditors[field] = editor;
    editor.Changed.Connect((text) => {
      const value = String(text || "").trim();
      if (dialogState[field] === value) return;
      dialogState[field] = value;
      notify();
      if (dialogState.view !== "limits") task.spawn(() => loadUsage(false));
    });
  }

  const usageEnv = {
    version: () => PLUGIN_VERSION,
    getDialog: () => dialogState,
    setDialog: setDialogState,
    getSnapshot: () => snapshot,
    getValues,
    getWords: currentWords,
    getUsage: () => ({
      report: usageState.report,
      loading: usageState.loading,
      error: usageState.error,
    }),
    nowMs: () => nowMs,
    getSessionID: currentSessionId,
    isRefreshing: () => snapshotRefreshing,
    refresh: refreshAll,
    dateEditor: (field) => dateEditors[field],
    snapshotError: () => snapshotError,
  };

  /* ---------------- panels & pills ---------------- */

  function renderPaceLine(facts) {
    if (!facts || !facts.pace) return null;
    return ui.text(facts.pace.words, {
      key: "pace",
      size: 10,
      color: facts.pace.fast ? "status-warning" : "text-weak",
      truncate: true,
    });
  }

  function renderPanelRow(view, values, words, group, item, nowMs) {
    const facts = fmt.rowFacts(item, group, {
      words,
      values,
      nowMs,
      names: "words",
      percent: "number",
      evenUse: values["layout.evenUse"] !== false,
      pace: values["sidebar.runsOut"] ? "runsOut" : undefined,
    });
    if (typeof facts.percent !== "number") {
      return ui.row(
        {
          key: `row-${item.row.id}`,
          w: "full",
          align: "center",
          justify: "between",
          gap: 8,
          py: 2,
        },
        [
          ui.text(facts.name, {
            key: "label",
            size: 12,
            color: "text-base",
            grow: 1,
            truncate: true,
            help: item.row.id,
          }),
          ui.text(facts.value, {
            key: "value",
            size: 12,
            weight: "medium",
            color:
              item.row.type === "status" && item.row.flag === false ? "status-danger" : "text-base",
            tabular: true,
            noWrap: true,
          }),
        ],
      );
    }
    const resetText = facts.reset
      ? facts.reset.startsWith("/")
        ? facts.reset
        : `${facts.reset}`
      : "";
    return ui.col({ key: `row-${item.row.id}`, w: "full", gap: 2, py: 3 }, [
      ui.row({ key: "top", w: "full", align: "center", gap: 8 }, [
        ui.text(facts.name, {
          key: "label",
          size: 12,
          color: "text-base",
          grow: 1,
          truncate: true,
          help: item.label || item.row.id,
        }),
        ui.text(facts.value, {
          key: "value",
          size: 12,
          weight: "medium",
          color: "text-base",
          tabular: true,
          noWrap: true,
          w: 46,
          textAlign: "end",
        }),
        ui.text(resetText || facts.shortReset || "", {
          key: "reset",
          size: 11,
          color: "text-weak",
          tabular: true,
          noWrap: true,
          w: 86,
          textAlign: "end",
        }),
      ]),
      ui.row({ key: "bar-row", w: "full", align: "center", gap: 8 }, [
        ui.box({ key: "bar-track-wrap", grow: 1, h: 8, justify: "center" }, [
          ui.box(
            {
              key: "track",
              w: "full",
              h: 5,
              fill: "surface-3",
              radius: 3,
              clip: true,
            },
            [
              ui.box({
                key: "fill",
                h: 5,
                w: `${Math.max(0, Math.min(100, Math.round(fmt.shownPercent(words, facts.percent))))}%`,
                fill: fmt.levelFill(facts.level),
                radius: 3,
              }),
            ],
          ),
        ]),
      ]),
      renderPaceLine(facts),
    ]);
  }

  function renderProviderCard(view, values, words, group, nowMs) {
    const provider =
      snapshot && snapshot.providers
        ? snapshot.providers.find((p) => p.providerId === group.providerId)
        : null;
    const current =
      snapshot && Array.isArray(snapshot.currentModelProviderIds)
        ? snapshot.currentModelProviderIds.includes(group.providerId)
        : false;
    const error = fmt.errorWords(group, nowMs);
    const checked = provider ? fmt.checkedAgoText(provider.okAtMs, nowMs) : undefined;
    const rows = [];
    if (group.rows.length) {
      for (const item of group.rows)
        rows.push(renderPanelRow(view, values, words, group, item, nowMs));
    } else if (provider && provider.refreshing) {
      rows.push(
        ui.row({ key: "loading", align: "center", gap: 6 }, [
          ui.loader({ key: "loader", size: 12 }),
          ui.text("正在获取额度…", { key: "txt", size: 11, color: "text-weak" }),
        ]),
      );
    } else {
      rows.push(ui.text("暂无额度数据", { key: "empty", size: 11, color: "text-weaker" }));
    }
    if (error) {
      rows.push(ui.text(error, { key: "error", size: 10, color: "status-danger", wrap: true }));
    }
    return ui.col(
      {
        key: `provider-${group.id}`,
        w: "full",
        gap: 4,
        pad: 8,
        fill: "surface-1",
        border: "border-weak",
        radius: 8,
      },
      [
        ui.row(
          { key: "head", w: "full", align: "center", gap: 6, wrap: true },
          [
            ui.text(group.title, {
              key: "name",
              size: 12,
              weight: "semibold",
              color: "text-strong",
              grow: 1,
              truncate: true,
            }),
            current ? ui.pill({ key: "current", text: t("limits.current"), tone: "accent" }) : null,
            checked && !error
              ? ui.text(checked, { key: "checked", size: 9, color: "text-weaker", noWrap: true })
              : null,
          ].filter(Boolean),
        ),
        ...rows,
      ],
    );
  }

  function renderFoldedPanel(view, values, words, nowMs) {
    const groups = fmt.pickedGroups(snapshot, values, "collapsed", words, nowMs, {
      percent: "words",
      pace: values["collapsed.runsOut"] ? "runsOut" : undefined,
    });
    const providers = fmt.providerCounts(groups);
    const title =
      providers.errors > 0
        ? t("panel.foldedErrors", {
            providers: t("panel.providers.one", { count: providers.providers }),
            errors: t("panel.errors.one", { count: providers.errors }),
          })
        : t("panel.folded", {
            providers: t("panel.providers.one", { count: providers.providers }),
          });
    const rows = groups.map((group) => {
      const line = fmt.pickedText(group, t("panel.notChecked"), false);
      return ui.text(line, {
        key: `folded-${group.id}`,
        size: 11,
        color: group.error ? "status-danger" : "text-base",
        truncate: true,
        help: group.error || line,
      });
    });
    return ui.col({ key: "panel-folded", w: "full", gap: 6, pad: 10 }, [
      ui.button({
        key: "fold-toggle",
        text: `▶ ${title}`,
        size: "small",
        variant: "ghost",
        onPress: view.Handler(() => setPanelOpen(true)),
      }),
      ...rows,
    ]);
  }

  function renderPanel(view) {
    const values = getValues();
    const words = currentWords();
    const now = nowMs;
    const open = isPanelOpen();
    const children = [];
    if (!snapshot) {
      if (snapshotError) {
        children.push(
          ui.col({ key: "error", w: "full", pad: 12, gap: 6 }, [
            ui.text(t("window.error", { message: snapshotError }), {
              key: "txt",
              size: 11,
              color: "status-danger",
              wrap: true,
            }),
            ui.button({
              key: "retry",
              text: "重试",
              size: "small",
              variant: "outline",
              onPress: view.Handler(() => task.spawn(() => loadSnapshot("snapshot"))),
            }),
          ]),
        );
      } else {
        children.push(
          ui.row(
            { key: "loading", w: "full", align: "center", justify: "center", gap: 8, pad: 24 },
            [
              ui.loader({ key: "loader", size: 16 }),
              ui.text(t("window.loading"), { key: "txt", size: 12, color: "text-weak" }),
            ],
          ),
        );
      }
      return ui.col(
        { key: "panel", w: "full", h: "full", scrollY: true, pad: 12, gap: 8, fill: "bg-base" },
        children,
      );
    }
    if (!open) {
      return ui.col({ key: "panel", w: "full", h: "full", scrollY: true, fill: "bg-base" }, [
        renderFoldedPanel(view, values, words, now),
      ]);
    }
    const word = fmt.percentWord(words);
    const title = word ? t("panel.titleWord", { word }) : t("panel.title");
    children.push(
      ui.row({ key: "head", w: "full", align: "center", gap: 6 }, [
        ui.button({
          key: "fold-toggle",
          text: `▾ ${title}`,
          size: "small",
          variant: "ghost",
          grow: 1,
          onPress: view.Handler(() => setPanelOpen(false)),
        }),
        ui.button({
          key: "open-details",
          text: t("panel.details"),
          size: "small",
          variant: "ghost",
          onPress: view.Handler(() => openUsageDialog()),
        }),
        ui.button({
          key: "refresh",
          icon: "refresh",
          label: t("window.refresh"),
          size: "small",
          variant: "ghost",
          loading: snapshotRefreshing,
          onPress: view.Handler(() => task.spawn(refreshAll)),
        }),
      ]),
    );
    const tokens = snapshot.sessionTokens;
    if (tokens && values["sidebar.sessionTokens"] !== false) {
      const tree = values["words.sessionTokens"] === "tree";
      children.push(
        ui.row(
          {
            key: "session-tokens",
            w: "full",
            align: "center",
            gap: 8,
            pad: 6,
            fill: "surface-1",
            border: "border-weak",
            radius: 6,
          },
          [
            ui.text(tree ? t("limits.sessionTree") : t("panel.session"), {
              key: "l",
              size: 10,
              color: "text-weak",
              noWrap: true,
            }),
            ui.text(
              `${t("limits.input")} ${fmt.formatTokens(tokens.input || 0)}${tokens.cachedInput ? ` (${fmt.formatTokens(tokens.cachedInput)})` : ""} · ${t("limits.output")} ${fmt.formatTokens(tokens.output || 0)}`,
              { key: "v", size: 10, color: "text-base", tabular: true, truncate: true, grow: 1 },
            ),
          ],
        ),
      );
      const lowCache = fmt.lowCacheText(tokens);
      if (lowCache) {
        children.push(
          ui.text(lowCache, { key: "low-cache", size: 10, color: "status-warning", wrap: true }),
        );
      }
    }
    const groups = fmt.visibleGroups(snapshot, values, "sidebar", words);
    const gap = Math.max(0, Math.min(2, Number(values["layout.providerGap"] ?? 1)));
    if (!groups.length) {
      children.push(
        ui.col({ key: "empty", w: "full", pad: 12, gap: 4 }, [
          ui.text("没有已启用的额度提供商", { key: "t", size: 12, color: "text-base" }),
          ui.text("可在 设置 → 额度 或 settings.jsonc 中启用提供商。", {
            key: "d",
            size: 11,
            color: "text-weak",
            wrap: true,
          }),
        ]),
      );
    } else {
      groups.forEach((group, index) => {
        if (index > 0 && gap > 0) children.push(ui.spacer({ key: `gap-${index}`, h: gap * 4 }));
        children.push(renderProviderCard(view, values, words, group, now));
      });
    }
    return ui.col(
      {
        key: "panel",
        w: "full",
        h: "full",
        scrollY: true,
        pad: 10,
        gap: 8,
        fill: "bg-base",
      },
      children,
    );
  }

  /* ---------------- contributions ---------------- */

  const contributions = [];

  const panel = ctx.AddPanel({
    id: "main",
    title: t("panel.tab"),
    description: t("panel.details"),
    icon: "status",
    order: 10,
    enabled: () => getValues()["sidebar.show"] !== false,
    onFocus: () => {
      task.spawn(() => loadSnapshot("snapshot"));
    },
    render: (view, props) =>
      view.Memo(
        "quota-panel",
        `${changed.Version()}|${props.sessionId || ""}|${props.width}|${props.height}|${props.active}|${panelStore.Version()}`,
        () => renderPanel(view),
      ),
  });
  contributions.push(panel);

  const command = ctx.AddCommand({
    id: "quota",
    title: t("command.quota"),
    description: t("command.quota.description"),
    keywords: "quota usage limits tokens cost 额度 用量 限额 成本 费用",
    featured: true,
    run: () => {
      openUsageDialog();
    },
  });
  contributions.push(command);

  const titlebar = ctx.AddTitlebarItem({
    id: "quota",
    show: () => {
      const values = getValues();
      if (!snapshot) return null;
      if (values["collapsed.show"] === false) return null;
      const words = currentWords();
      const groups = fmt.pickedGroups(snapshot, values, "collapsed", words, nowMs, {
        percent: "usedWord",
        pace: values["collapsed.runsOut"] ? "runsOut" : undefined,
      });
      if (!groups.length) return null;
      const shown = groups
        .slice(0, 2)
        .map((group) => fmt.pickedText(group, t("panel.notChecked"), false));
      const more = Math.max(0, groups.length - 2);
      const text = shown.join(" · ") + (more > 0 ? ` +${more}` : "");
      return {
        label: text,
        title: t("titlebar.title", { text }),
        icon: "status",
        busy: snapshotRefreshing,
      };
    },
    run: () => {
      openUsageDialog();
    },
  });
  contributions.push(titlebar);

  const composer = ctx.AddComposerPill({
    id: "quota",
    order: 10,
    show: () => {
      const values = getValues();
      if (!snapshot) return null;
      if (values["statusLine.show"] === false || values["statusLine.composerPill"] === false)
        return null;
      const words = currentWords();
      let pick = fmt.currentModelPick(snapshot, values, words, nowMs);
      if (!pick) {
        const groups = fmt.pickedGroups(snapshot, values, "statusLine", words, nowMs, {
          percent: "words",
          pace: "all",
        });
        pick = groups.find((group) => group.row && typeof group.row.percent === "number");
      }
      if (!pick) return null;
      const label = fmt.pickedText(pick, t("panel.notChecked"), true);
      return {
        label,
        title: `${t("composer.title")} ${label}`,
        icon: "status",
        tone: fmt.toneForLevel(pick.row && pick.row.level),
      };
    },
    run: () => {
      openUsageDialog();
    },
  });
  contributions.push(composer);

  const statusStrip = ctx.AddSlot({
    id: "quota-strip",
    at: "window.bottom",
    order: 10,
    render: (view, props) => {
      const values = getValues();
      if (!snapshot) return null;
      const inSession = Boolean(props && props.sessionId);
      if (!inSession && values["statusLine.home"] !== true) return null;
      if (!values["statusLine.show"]) return null;
      if (inSession) {
        let panelOnScreen = false;
        try {
          const state = Layout.PanelState("main", props.sessionId);
          panelOnScreen = state === "visible" || state === "selected";
        } catch {}
        if (
          !values["statusLine.withSidePanel"] &&
          panelOnScreen &&
          values["sidebar.show"] !== false
        )
          return null;
      }
      const words = currentWords();
      const groups = fmt.pickedGroups(snapshot, values, "statusLine", words, nowMs, {
        percent: "usedWord",
        pace: values["statusLine.runsOut"] ? "runsOut" : undefined,
      });
      if (!groups.length) return null;
      const pieces = [];
      for (const group of groups) {
        if (!group.row || typeof group.row.percent !== "number") {
          const state =
            group.error || (group.unchecked ? t("panel.notChecked") : group.row && group.row.value);
          pieces.push(state ? `${group.title} ${state}` : group.title);
          continue;
        }
        const reset =
          group.row.reset && !group.row.reset.startsWith("/") ? ` ${group.row.reset}` : "";
        const pace = group.row.pace ? `（${group.row.pace.words}）` : "";
        pieces.push(`${group.title} ${group.row.value}${reset}${pace}`);
      }
      const sep =
        values["layout.separator"] !== undefined ? String(values["layout.separator"]) : " · ";
      const text = pieces.join(sep);
      return ui.box(
        {
          key: "quota-strip-root",
          w: "full",
          px: 10,
          py: 4,
          fill: "bg-weak",
          align: "center",
          justify: "center",
          onPress: view.Handler(() => openUsageDialog()),
          cursor: "pointer",
        },
        [
          ui.text(text, {
            key: "text",
            size: 11,
            color: "text-weak",
            tabular: true,
            noWrap: true,
            truncate: true,
            textAlign: "center",
          }),
        ],
      );
    },
  });
  contributions.push(statusStrip);

  const dialogContribution = ctx.AddDialog({
    id: "usage",
    title: t("window.title"),
    size: "x-large",
    render: (view, props) =>
      view.Memo(
        "quota-usage",
        `${changed.Version()}|${dialogState.view}|${dialogState.scope}|${dialogState.range}|${dialogState.providerId || ""}|${dialogState.breakdown}|${dialogState.modelKey || ""}|${usageState.loading ? 1 : 0}|${usageState.error}|${snapshotRefreshing ? 1 : 0}`,
        () => usageView.renderUsageDialog(view, props, usageEnv),
      ),
  });
  contributions.push(dialogContribution);

  const settingsPage = ctx.AddSettingsPage(settingsController.spec());
  contributions.push(settingsPage);

  function refreshContribs() {
    for (const contribution of contributions) {
      try {
        if (contribution && typeof contribution.Refresh === "function") contribution.Refresh();
      } catch {}
    }
  }

  changed.Connect(() => {
    refreshContribs();
  });

  try {
    panelStore.Changed.Connect(() => {
      notify();
    });
  } catch {}

  try {
    ctx.GetService("Theme").Changed.Connect(() => notify());
  } catch {}

  try {
    I18n.Changed.Connect(() => notify());
  } catch {}

  try {
    Sessions.RoutedChanged.Connect(() => {
      task.spawn(() => loadSnapshot("snapshot"));
      if (dialogState.view !== "limits") task.spawn(() => loadUsage(false));
      notify();
    });
  } catch {}

  try {
    Sessions.Changed.Connect((session) => {
      handleTurnToasts(session);
    });
  } catch {}

  const clock = setInterval(() => {
    nowMs = Date.now();
    notify();
  }, 30_000);

  ctx.Disposing.Connect(() => {
    stopped = true;
    clearInterval(clock);
    usageSeq += 1;
  });

  task.spawn(async () => {
    await loadSnapshot("snapshot");
    while (!stopped) {
      await task.wait(8);
      if (stopped) break;
      const sessionID = currentSessionId();
      if (sessionID !== snapshotSessionID || !snapshot) {
        await loadSnapshot("snapshot");
      }
    }
  });
});
