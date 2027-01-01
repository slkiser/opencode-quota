var __create = Object.create;
var __getProtoOf = Object.getPrototypeOf;
var __defProp = Object.defineProperty;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __hasOwnProp = Object.prototype.hasOwnProperty;
function __accessProp(key) {
  return this[key];
}
var __toESMCache_node;
var __toESMCache_esm;
var __toESM = (mod, isNodeMode, target) => {
  var canCache = mod != null && typeof mod === "object";
  if (canCache) {
    var cache = isNodeMode ? __toESMCache_node ??= new WeakMap : __toESMCache_esm ??= new WeakMap;
    var cached = cache.get(mod);
    if (cached)
      return cached;
  }
  target = mod != null ? __create(__getProtoOf(mod)) : {};
  const to = isNodeMode || !mod || !mod.__esModule || !__hasOwnProp.call(mod, "default") ? __defProp(target, "default", { value: mod, enumerable: true }) : target;
  if (mod && typeof mod === "object" || typeof mod === "function") {
    for (let key of __getOwnPropNames(mod))
      if (!__hasOwnProp.call(to, key))
        __defProp(to, key, {
          get: __accessProp.bind(mod, key),
          enumerable: true
        });
  }
  if (canCache)
    cache.set(mod, to);
  return to;
};
var __toCommonJS = (from) => {
  var entry = (__moduleCache ??= new WeakMap).get(from), desc;
  if (entry)
    return entry;
  entry = __defProp({}, "__esModule", { value: true });
  if (from && typeof from === "object" || typeof from === "function") {
    for (var key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(entry, key))
        __defProp(entry, key, {
          get: __accessProp.bind(from, key),
          enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable
        });
  }
  __moduleCache.set(from, entry);
  return entry;
};
var __moduleCache;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, {
      get: all[name],
      enumerable: true,
      configurable: true
    });
};

// src/gui/index.ts
var exports_index = {};
__export(exports_index, {
  DESKTOP_USAGE_CLOCK_MS: () => DESKTOP_USAGE_CLOCK_MS,
  DESKTOP_USAGE_POLL_MS: () => DESKTOP_USAGE_POLL_MS,
  DESKTOP_USAGE_TIMEOUT_S: () => DESKTOP_USAGE_TIMEOUT_S,
  default: () => index_default,
  renderUsagePopover: () => renderUsagePopover,
  setupDesktopUsage: () => setupDesktopUsage,
  unwrapEventUsageState: () => unwrapEventUsageState,
  unwrapRpcUsageState: () => unwrapRpcUsageState
});
module.exports = __toCommonJS(exports_index);
var import_plugin = __toESM(require("@opencode/plugin"), 1);
var import_ui = __toESM(require("@opencode/ui"), 1);

// src/shared.ts
var CURSOR_PROVIDER_ID = "cursor";

// src/usage-limits.ts
var WEEK_MS = 7 * 24 * 60 * 60 * 1000;
var ON_PACE_BAND = 2;
function percent(value) {
  return Math.min(100, Math.max(0, value));
}
function localDay(at) {
  const date = new Date(at);
  const pad = (value) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
function usagePace(usedPercent, windowStart, resetsAt, now = Date.now()) {
  if (windowStart === undefined || resetsAt === undefined || resetsAt <= windowStart)
    return;
  if (now < windowStart || now >= resetsAt)
    return;
  const elapsed = now - windowStart;
  const expectedPercent = percent(elapsed / (resetsAt - windowStart) * 100);
  const deltaPercent = usedPercent - expectedPercent;
  const stage = Math.abs(deltaPercent) <= ON_PACE_BAND ? "onPace" : deltaPercent > 0 ? "deficit" : "reserve";
  if (usedPercent >= 100)
    return { expectedPercent, deltaPercent, stage, lastsUntilReset: false, runsOutInMs: 0 };
  if (usedPercent <= 0 || elapsed <= 0)
    return { expectedPercent, deltaPercent, stage, lastsUntilReset: true };
  const runsOutInMs = (100 - usedPercent) / (usedPercent / elapsed);
  return now + runsOutInMs >= resetsAt ? { expectedPercent, deltaPercent, stage, lastsUntilReset: true } : { expectedPercent, deltaPercent, stage, lastsUntilReset: false, runsOutInMs };
}

// src/usage-format.ts
var LOW_LEFT_PERCENT = 10;
var DAY_MS = 24 * 60 * 60 * 1000;
var intlFormat;
function intlNumberFormat() {
  if (!intlFormat) {
    const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
    const compact = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 });
    intlFormat = {
      money: (value) => money.format(value),
      compact: (value) => compact.format(value),
      percent: (value) => value.toLocaleString(undefined, { maximumFractionDigits: 2 })
    };
  }
  return intlFormat;
}
function formatCountdown(ms) {
  const totalMinutes = Math.max(0, Math.floor(ms / 60000));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours >= 24)
    return `${Math.floor(hours / 24)}d ${hours % 24}h`;
  if (hours > 0)
    return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}
function formatResetIn(at, now) {
  return at > now ? `Resets in ${formatCountdown(at - now)}` : "Resetting";
}
function startOfDay(at) {
  const date = new Date(at);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}
function dailyShare(leftPercent, resetsAt, now) {
  if (resetsAt === undefined || resetsAt <= now || leftPercent < 0)
    return;
  const resetDay = startOfDay(resetsAt);
  const days = Math.round((resetDay - startOfDay(now)) / DAY_MS);
  return leftPercent / Math.max(1, days + (resetsAt > resetDay ? 1 : 0));
}
function left(lane) {
  return Math.round(100 - lane.usedPercent);
}
function laneLabel(lane, snapshot) {
  return lane.id === "total" && lane.label === "Total" && snapshot.period === "weekly" ? "Weekly" : lane.label;
}
function laneTone(leftPercent) {
  if (leftPercent <= 0)
    return "danger";
  return leftPercent <= LOW_LEFT_PERCENT ? "warning" : "normal";
}
function paceLine(snapshot, lane, now) {
  const pace = usagePace(lane.usedPercent, snapshot.windowStart, snapshot.resetsAt, now);
  if (!pace)
    return;
  const delta = Math.round(Math.abs(pace.deltaPercent));
  const stage = pace.stage === "onPace" || delta === 0 ? "On pace" : `${delta}% in ${pace.stage === "deficit" ? "deficit" : "reserve"}`;
  const outlook = pace.lastsUntilReset ? "Lasts until reset" : pace.runsOutInMs === undefined || pace.runsOutInMs <= 0 ? "Runs out now" : `Runs out in ${formatCountdown(pace.runsOutInMs)}`;
  return { text: `${stage} · ${outlook}`, tone: pace.lastsUntilReset ? "muted" : "warning" };
}
function card(snapshot, lane, now, format) {
  const leftPercent = left(lane);
  const details = [];
  const pace = paceLine(snapshot, lane, now);
  if (pace)
    details.push(pace);
  const share = snapshot.period === "monthly" ? dailyShare(100 - lane.usedPercent, snapshot.resetsAt, now) : undefined;
  if (share !== undefined && leftPercent > 0) {
    details.push({ text: `≈ ${format.percent(share)}% / day to last until reset`, tone: "muted" });
  }
  return {
    title: `${laneLabel(lane, snapshot)} ${leftPercent}% left`,
    ...snapshot.resetsAt === undefined ? {} : { reset: formatResetIn(snapshot.resetsAt, now) },
    leftPercent: Math.min(100, Math.max(0, 100 - lane.usedPercent)),
    tone: laneTone(leftPercent),
    details
  };
}
var SHORT_LABEL = { cursor: "Cursor", thirdParty: "3P" };
function laneSummary(snapshot) {
  if (snapshot.lanes.length === 0)
    return;
  return snapshot.lanes.map((lane) => `${lane.id === "total" ? laneLabel(lane, snapshot) : SHORT_LABEL[lane.id]} ${left(lane)}%`).join(" · ");
}
function spendMetrics(spend, now, format) {
  if (!spend)
    return [];
  const amount = (usd) => usd === undefined ? "—" : format.money(usd);
  const window = `Last ${spend.days} days`;
  return [
    ...spend.meteredUsd === undefined ? [] : [{ label: "Cursor-metered", value: format.money(spend.meteredUsd), emphasis: true }],
    { label: "Today", value: amount(spend.today.day === localDay(now) ? spend.today.costUsd : undefined), emphasis: true },
    { label: `${window} Cost`, value: amount(spend.costUsd), emphasis: true },
    { label: `${window} tokens`, value: format.compact(spend.tokens), emphasis: false },
    { label: "Requests", value: format.compact(spend.requests), emphasis: false }
  ];
}
function usageView(state, now = Date.now(), format = intlNumberFormat()) {
  const snapshot = state.snapshot;
  if (!snapshot) {
    if (!state.error)
      return { cards: [], metrics: [], lines: [{ text: "Loading usage…", tone: "muted" }] };
    const retry = state.retryAt === undefined || state.retryAt <= now ? "" : ` · retry in ${formatCountdown(state.retryAt - now)}`;
    return { cards: [], metrics: [], lines: [{ text: `Usage unavailable: ${state.error}${retry}`, tone: "warning" }] };
  }
  const lines = [];
  if (snapshot.lanes.length === 0)
    lines.push({ text: "No plan usage reported", tone: "muted" });
  if (snapshot.extra) {
    const limit = snapshot.extra.limitUsd === undefined ? "" : ` / ${format.money(snapshot.extra.limitUsd)}`;
    const reached = snapshot.extra.limitUsd !== undefined && snapshot.extra.usedUsd >= snapshot.extra.limitUsd;
    lines.push({
      text: `Extra usage${snapshot.extra.pooled ? " (team)" : ""}: ${format.money(snapshot.extra.usedUsd)}${limit}`,
      tone: reached ? "danger" : "normal"
    });
  }
  if (state.error) {
    const retry = state.retryAt === undefined || state.retryAt <= now ? "" : `; retrying in ${formatCountdown(state.retryAt - now)}`;
    lines.push({ text: `Last update failed${retry}`, tone: "warning" });
  }
  const ordered = [...snapshot.lanes.filter((lane) => lane.id !== "total"), ...snapshot.lanes.filter((lane) => lane.id === "total")];
  const summary = laneSummary({ ...snapshot, lanes: ordered });
  return {
    cards: ordered.map((lane) => card(snapshot, lane, now, format)),
    metrics: spendMetrics(snapshot.spend, now, format),
    lines,
    ...snapshot.plan ? { plan: snapshot.plan.name } : {},
    ...summary ? { summary } : {}
  };
}
function usageStatusLine(state) {
  const snapshot = state.snapshot;
  if (!snapshot || snapshot.lanes.length === 0)
    return;
  const split = snapshot.lanes.filter((lane) => lane.id !== "total");
  const lanes = split.length > 0 ? split : snapshot.lanes;
  const lowest = Math.min(...lanes.map(left));
  return {
    text: `${laneSummary({ ...snapshot, lanes })} left`,
    tone: laneTone(lowest) === "normal" ? "muted" : laneTone(lowest)
  };
}

// src/gui/index.ts
var CURSOR_USAGE_RPC_ID = "cursor.usage";
var CURSOR_USAGE_CHANGED_EVENT = "rpc.cursor.usage.changed";
var DESKTOP_USAGE_POLL_MS = 5 * 60000;
var DESKTOP_USAGE_CLOCK_MS = 30000;
var DESKTOP_USAGE_TIMEOUT_S = 60;
var FIRST_RETRY_MS = 1000;
var MAX_RETRY_MS = 30000;
var HEADER_TEXT = Object.freeze({ size: 13, weight: "medium", lineHeight: 18, tracking: -0.04, color: "text-chrome" });
var PLAN_TEXT = Object.freeze({ size: 13, weight: "regular", lineHeight: 18, tracking: -0.04, color: "text-muted" });
var CARD_TITLE = Object.freeze({ size: 13, weight: "medium", lineHeight: 18, tracking: -0.04 });
var DETAIL_TEXT = Object.freeze({ size: 12, weight: "regular", lineHeight: 16 });
var METRIC_LABEL = Object.freeze({ size: 12, weight: "regular", lineHeight: 16, color: "text-muted" });
var METRIC_VALUE = Object.freeze({ size: 13, lineHeight: 18, tabular: true, color: "text-chrome" });
function isUsageState(value) {
  return !!value && typeof value === "object" && "snapshot" in value;
}
function unwrapRpcUsageState(value) {
  if (!value || typeof value !== "object")
    return;
  const record = value;
  if ("output" in record && isUsageState(record.output))
    return record.output;
  const data = record.data;
  if (data && typeof data === "object" && "output" in data && isUsageState(data.output)) {
    return data.output;
  }
  return isUsageState(value) ? value : undefined;
}
function unwrapEventUsageState(value) {
  if (!value || typeof value !== "object")
    return;
  if (isUsageState(value))
    return value;
  const nested = value.data;
  return isUsageState(nested) ? nested : undefined;
}
function pillTone(tone) {
  return tone === "warning" || tone === "danger" ? tone : undefined;
}
function textColor(tone) {
  if (tone === "danger")
    return "status-danger-strong";
  if (tone === "warning")
    return "status-warning";
  return tone === "muted" ? "text-muted" : "text-chrome";
}
function barTone(tone) {
  if (tone === "danger")
    return "danger";
  if (tone === "warning")
    return "warning";
  return "accent";
}
function lineNode(line, dir, key) {
  return import_ui.default.text(line.text, DETAIL_TEXT, {
    key,
    color: textColor(line.tone),
    dir,
    wrap: true,
    w: "full"
  });
}
function cardNode(card, dir, index) {
  return import_ui.default.col({ key: `cursor-usage-card-${index}`, w: "full", gap: 4 }, [
    import_ui.default.row({ w: "full", gap: 8, align: "center" }, [
      import_ui.default.text(card.title, CARD_TITLE, {
        color: textColor(card.tone),
        dir,
        grow: 1,
        shrink: true,
        minW: 0,
        truncate: true
      }),
      ...card.reset ? [import_ui.default.text(card.reset, DETAIL_TEXT, { color: "text-muted", dir })] : []
    ]),
    import_ui.default.progressBar({
      key: `cursor-usage-bar-${index}`,
      w: "full",
      value: card.leftPercent,
      max: 100,
      height: 4,
      tone: barTone(card.tone),
      label: card.title
    }),
    ...card.details.map((detail, detailIndex) => lineNode(detail, dir, `cursor-usage-card-${index}-detail-${detailIndex}`))
  ]);
}
function metricsNode(metrics, dir) {
  const cell = (metric, key) => import_ui.default.col({ key, grow: 1, shrink: true, minW: 0, gap: 2 }, [
    import_ui.default.text(metric.label, METRIC_LABEL, { dir, truncate: true }),
    import_ui.default.text(metric.value, METRIC_VALUE, {
      weight: metric.emphasis ? "medium" : "regular",
      dir,
      truncate: true
    })
  ]);
  const rows = [];
  for (let index = 0;index < metrics.length; index += 2) {
    const first = metrics[index];
    const second = metrics[index + 1];
    rows.push(import_ui.default.row({ key: `cursor-usage-metrics-${index}`, w: "full", gap: 16, align: "start" }, [
      cell(first, `cursor-usage-metric-${index}`),
      second ? cell(second, `cursor-usage-metric-${index + 1}`) : import_ui.default.box({ key: `cursor-usage-metric-${index + 1}-pad`, grow: 1, shrink: true, minW: 0 })
    ]));
  }
  return import_ui.default.col({ key: "cursor-usage-metrics", w: "full", gap: 8 }, rows);
}
function renderUsagePopover(view, dir, onRefresh) {
  const titleChildren = [
    import_ui.default.text("Cursor Usage", HEADER_TEXT, { dir })
  ];
  if (view.plan) {
    titleChildren.push(import_ui.default.text(` · ${view.plan}`, PLAN_TEXT, { dir, truncate: true, shrink: true, minW: 0 }));
  }
  const children = [
    import_ui.default.row({ key: "cursor-usage-header", w: "full", gap: 8, align: "center" }, [
      import_ui.default.row({ grow: 1, shrink: true, minW: 0, align: "center" }, titleChildren),
      import_ui.default.iconButton({
        key: "cursor-usage-refresh",
        icon: "refresh",
        label: "Refresh Cursor usage",
        help: "Refresh Cursor usage",
        size: "small",
        onPress: onRefresh
      })
    ]),
    ...view.cards.map((card, index) => cardNode(card, dir, index)),
    ...view.metrics.length > 0 ? [metricsNode(view.metrics, dir)] : [],
    ...view.lines.length > 0 ? [import_ui.default.col({ key: "cursor-usage-lines", w: "full", gap: 4 }, view.lines.map((line, index) => lineNode(line, dir, `cursor-usage-line-${index}`)))] : []
  ];
  return import_ui.default.col({ key: "cursor-usage", w: "full", gap: 12, pt: 4, px: 8, pb: 8 }, children);
}
var COMPACT_UNITS = ["", "K", "M", "B", "T"];
function compactNumber(i18n, value) {
  let scaled = value;
  let unit = 0;
  while (unit < COMPACT_UNITS.length - 1 && Math.round(Math.abs(scaled) * 10) >= 1e4) {
    scaled /= 1000;
    unit++;
  }
  return `${i18n.Number(scaled, { maxFraction: 1 })}${COMPACT_UNITS[unit]}`;
}
function desktopNumberFormat(i18n) {
  return {
    money: (value) => i18n.Number(value, { style: "currency", currency: "USD", maxFraction: 2 }),
    compact: (value) => compactNumber(i18n, value),
    percent: (value) => i18n.Number(value, { maxFraction: 2 })
  };
}
function spawnAsync(fn) {
  if (typeof task !== "undefined" && typeof task.spawn === "function") {
    task.spawn(fn);
    return;
  }
  fn();
}
function setupDesktopUsage(ctx) {
  const Server = ctx.GetService("Server");
  const Servers = ctx.GetService("Servers");
  const Composer = ctx.GetService("Composer");
  const I18n = ctx.GetService("I18n");
  const Theme = ctx.GetService("Theme");
  const System = ctx.GetService("System");
  const changed = ctx.CreateSignal();
  const numberFormat = desktopNumberFormat(I18n);
  const currentTime = () => typeof System?.Now === "function" ? System.Now() : Date.now();
  let server = Servers.Current();
  let directory = "";
  let state = { snapshot: null };
  let reached = false;
  let now = currentTime();
  let loading = false;
  let loadedAt = Number.NEGATIVE_INFINITY;
  let requestGen = 0;
  let retryDelay = FIRST_RETRY_MS;
  let retryHandle;
  let retryTimeout;
  let disposed = false;
  const clearRetry = () => {
    if (retryHandle !== undefined) {
      if (typeof task !== "undefined" && typeof task.cancel === "function")
        task.cancel(retryHandle);
      retryHandle = undefined;
    }
    if (retryTimeout !== undefined) {
      clearTimeout(retryTimeout);
      retryTimeout = undefined;
    }
  };
  const onStateServer = () => {
    const current = Servers.Current();
    return current === null || current === server;
  };
  const followServer = () => {
    if (onStateServer())
      return;
    server = Servers.Current();
    directory = "";
    state = { snapshot: null };
    reached = false;
    loading = false;
    loadedAt = Number.NEGATIVE_INFINITY;
    requestGen++;
    retryDelay = FIRST_RETRY_MS;
    clearRetry();
    changed.Fire();
  };
  const apply = (next) => {
    if (!next)
      return false;
    state = next;
    reached = true;
    retryDelay = FIRST_RETRY_MS;
    clearRetry();
    changed.Fire();
    return true;
  };
  const scheduleRetry = () => {
    if (disposed || retryHandle !== undefined || retryTimeout !== undefined)
      return;
    const delayMs = retryDelay;
    retryDelay = Math.min(retryDelay * 2, MAX_RETRY_MS);
    const runRetry = () => {
      retryHandle = undefined;
      retryTimeout = undefined;
      load(false);
    };
    if (typeof task !== "undefined" && typeof task.delay === "function") {
      retryHandle = task.delay(delayMs / 1000, runRetry);
    } else {
      retryTimeout = setTimeout(runRetry, delayMs);
    }
  };
  const isCursorModel = () => Composer.Model()?.providerId === CURSOR_PROVIDER_ID;
  const load = (refresh = false) => {
    if (disposed)
      return;
    followServer();
    if (!Server.IsLive() || loading && !refresh)
      return;
    call("get", refresh ? { refresh: true } : {});
  };
  const call = (method, input) => {
    loading = true;
    loadedAt = currentTime();
    const gen = ++requestGen;
    let answered = false;
    if (!reached || isCursorModel())
      directory = Composer.Directory() || directory;
    const options = {
      ...server === null ? {} : { server },
      ...directory ? { directory } : {},
      timeout: DESKTOP_USAGE_TIMEOUT_S
    };
    spawnAsync(async () => {
      try {
        const res = await Server.RpcAsync(CURSOR_USAGE_RPC_ID, method, input, options);
        if (disposed || gen !== requestGen)
          return;
        if (res && res.ok) {
          answered = apply(unwrapRpcUsageState(res.json));
          if (answered)
            return;
          if (reached) {
            state = { ...state, error: "Invalid usage response" };
            changed.Fire();
          }
        } else if (reached) {
          state = { ...state, error: res?.error || "Request failed" };
          changed.Fire();
        }
      } catch (error) {
        if (disposed || gen !== requestGen)
          return;
        if (reached) {
          const message = error instanceof Error ? error.message : String(error);
          state = { ...state, error: message };
          changed.Fire();
        }
      } finally {
        if (gen === requestGen) {
          loading = false;
          if (!answered && (!reached || method === "get"))
            scheduleRetry();
        }
      }
    });
  };
  const enabled = () => state.disabled !== true;
  const visible = () => reached && enabled() && onStateServer() && isCursorModel();
  ctx.AddComposerPill({
    id: "usage",
    show() {
      if (!visible())
        return null;
      const line = usageStatusLine(state);
      const tone = pillTone(line?.tone);
      return {
        label: line?.text ?? "Cursor usage",
        icon: "status",
        title: "Cursor usage",
        ...tone ? { tone } : {}
      };
    },
    renderMenu(view) {
      if (!visible())
        return null;
      const dir = I18n.Direction();
      const locale = I18n.Locale().id;
      const theme = Theme.Current().id;
      const dark = Theme.IsDark();
      return view.Memo("cursor-usage-menu", `${changed.Version()}:${locale}:${theme}:${dark}`, () => renderUsagePopover(usageView(state, now, numberFormat), dir, () => load(true)));
    }
  });
  ctx.AddCommand({
    id: "refresh",
    title: "Refresh Cursor usage",
    group: "Cursor",
    keywords: "cursor usage quota allowance refresh",
    enabled: () => Server.IsLive() && enabled(),
    run: () => {
      load(true);
    }
  });
  ctx.AddCommand({
    id: "toggle",
    title: "Show or hide Cursor usage",
    group: "Cursor",
    keywords: "cursor usage quota allowance toggle",
    slash: { name: "cursor-usage" },
    enabled: () => Server.IsLive(),
    run: () => {
      followServer();
      if (reached)
        call("setEnabled", { enabled: !enabled() });
    }
  });
  Server.OnEvent(CURSOR_USAGE_CHANGED_EVENT).Connect((event) => {
    if (disposed)
      return;
    const next = unwrapEventUsageState(event?.data);
    if (!next)
      return;
    followServer();
    if (event?.serverId && server !== null && event.serverId !== server)
      return;
    requestGen++;
    loading = false;
    apply(next);
  });
  Server.Connected?.Connect((up) => {
    if (disposed)
      return;
    if (!up) {
      followServer();
      return;
    }
    clearRetry();
    retryDelay = FIRST_RETRY_MS;
    load(false);
  });
  I18n.Changed?.Connect(() => {
    if (disposed || !reached)
      return;
    changed.Fire();
  });
  const clock = setInterval(() => {
    if (disposed)
      return;
    now = currentTime();
    if (reached && enabled())
      changed.Fire();
    if (now - loadedAt >= DESKTOP_USAGE_POLL_MS)
      load(false);
  }, DESKTOP_USAGE_CLOCK_MS);
  ctx.Disposing.Connect(() => {
    disposed = true;
    clearInterval(clock);
    clearRetry();
  });
  load(false);
}
var index_default = import_plugin.default.defineWindow(setupDesktopUsage);

if(module.exports&&module.exports.default)module.exports=module.exports.default;
