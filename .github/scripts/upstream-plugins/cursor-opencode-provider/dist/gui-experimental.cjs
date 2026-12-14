var __defProp = Object.defineProperty;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __hasOwnProp = Object.prototype.hasOwnProperty;
function __accessProp(key) {
  return this[key];
}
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
var __returnValue = (v) => v;
function __exportSetter(name, newValue) {
  this[name] = __returnValue.bind(null, newValue);
}
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, {
      get: all[name],
      enumerable: true,
      configurable: true,
      set: __exportSetter.bind(all, name)
    });
};

// src/gui/index.ts
var exports_gui = {};
__export(exports_gui, {
  GUI_REGISTRY: () => GUI_REGISTRY,
  default: () => gui_default,
  usageNodes: () => usageNodes
});
module.exports = __toCommonJS(exports_gui);
var import_solid_js2 = require("solid-js");

// src/opencode2/usage-rpc.ts
var usageState = {
  type: "object",
  properties: {
    snapshot: {},
    error: { type: "string" },
    retryAt: { type: "number" }
  },
  required: ["snapshot"]
};
var cursorUsageRpc = {
  id: "cursor.usage",
  methods: {
    get: {
      input: {
        type: "object",
        properties: { refresh: { type: "boolean" } }
      },
      output: usageState
    }
  },
  events: {
    changed: { schema: usageState }
  }
};

// src/shared.ts
var CURSOR_PROVIDER_ID = "cursor";

// src/usage-feed.ts
var import_solid_js = require("solid-js");
var USAGE_POLL_MS = 5 * 60000;
var USAGE_CLOCK_MS = 30000;
var FIRST_RETRY_MS = 1000;
var MAX_RETRY_MS = 30000;
function usageState2(value) {
  if (!value || typeof value !== "object" || !("snapshot" in value))
    return;
  return value;
}
function errorText(error) {
  const message = error?.message;
  return typeof message === "string" ? message : String(error);
}
function createUsageFeed(client, enabled) {
  const [state, setState] = import_solid_js.createSignal({ snapshot: null });
  const [reached, setReached] = import_solid_js.createSignal(false);
  const [now, setNow] = import_solid_js.createSignal(Date.now());
  let loading = false;
  let loadedAt = Number.NEGATIVE_INFINITY;
  let retryDelay = FIRST_RETRY_MS;
  let retry;
  let subscribed;
  let disposed = false;
  const apply = (value) => {
    const next = usageState2(value);
    if (!next)
      return false;
    setState(next);
    setReached(true);
    return true;
  };
  const subscribe = (current) => {
    if (disposed || subscribed?.client === current)
      return;
    subscribed?.stop();
    subscribed = { client: current, stop: current.events.on("changed", (event) => {
      apply(event.data);
    }) };
  };
  const scheduleRetry = () => {
    if (retry || disposed || reached())
      return;
    retry = setTimeout(() => {
      retry = undefined;
      load();
    }, retryDelay);
    retry.unref?.();
    retryDelay = Math.min(retryDelay * 2, MAX_RETRY_MS);
  };
  const load = (refresh = false) => {
    if (loading || disposed || !enabled())
      return;
    loading = true;
    loadedAt = Date.now();
    const current = client();
    current.get(refresh ? { refresh: true } : {}).then((value) => {
      if (disposed || !apply(value))
        return;
      retryDelay = FIRST_RETRY_MS;
      subscribe(current);
    }).catch((error) => {
      if (disposed)
        return;
      if (reached())
        setState({ ...state(), error: errorText(error) });
    }).finally(() => {
      loading = false;
      scheduleRetry();
    });
  };
  const clock = setInterval(() => {
    if (!enabled())
      return;
    setNow(Date.now());
    if (Date.now() - loadedAt >= USAGE_POLL_MS)
      load();
  }, USAGE_CLOCK_MS);
  clock.unref?.();
  load();
  return {
    state,
    reached,
    now,
    load,
    resume: () => {
      setNow(Date.now());
      load();
    },
    dispose: () => {
      disposed = true;
      clearInterval(clock);
      if (retry)
        clearTimeout(retry);
      subscribed?.stop();
      subscribed = undefined;
    }
  };
}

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
var money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
var compact = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 });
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
function percentNumber(value) {
  return value.toLocaleString(undefined, { maximumFractionDigits: 2 });
}
function left(lane) {
  return Math.round(100 - lane.usedPercent);
}
function laneLabel(lane, snapshot) {
  return lane.id === "total" && snapshot.period === "weekly" ? "Weekly" : lane.label;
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
function card(snapshot, lane, now) {
  const leftPercent = left(lane);
  const details = [];
  const pace = paceLine(snapshot, lane, now);
  if (pace)
    details.push(pace);
  const share = snapshot.period === "monthly" ? dailyShare(100 - lane.usedPercent, snapshot.resetsAt, now) : undefined;
  if (share !== undefined && leftPercent > 0) {
    details.push({ text: `≈ ${percentNumber(share)}% / day to last until reset`, tone: "muted" });
  }
  return {
    title: `${laneLabel(lane, snapshot)} ${leftPercent}% left`,
    ...snapshot.resetsAt === undefined ? {} : { reset: formatResetIn(snapshot.resetsAt, now) },
    leftPercent: Math.min(100, Math.max(0, 100 - lane.usedPercent)),
    tone: laneTone(leftPercent),
    details
  };
}
var SHORT_LABEL = { total: "Total", cursor: "Cursor", thirdParty: "3P" };
function laneSummary(snapshot) {
  if (snapshot.lanes.length === 0)
    return;
  return snapshot.lanes.map((lane) => `${lane.id === "total" && snapshot.period === "weekly" ? "Weekly" : SHORT_LABEL[lane.id]} ${left(lane)}%`).join(" · ");
}
function spendMetrics(spend, now) {
  if (!spend)
    return [];
  const amount = (usd) => usd === undefined ? "—" : money.format(usd);
  const window = `Last ${spend.days} days`;
  return [
    ...spend.meteredUsd === undefined ? [] : [{ label: "Cursor-metered", value: money.format(spend.meteredUsd), emphasis: true }],
    { label: "Today", value: amount(spend.today.day === localDay(now) ? spend.today.costUsd : undefined), emphasis: true },
    { label: `${window} Cost`, value: amount(spend.costUsd), emphasis: true },
    { label: `${window} tokens`, value: compact.format(spend.tokens), emphasis: false },
    { label: "Requests", value: compact.format(spend.requests), emphasis: false }
  ];
}
function usageView(state, now = Date.now()) {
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
    const limit = snapshot.extra.limitUsd === undefined ? "" : ` / ${money.format(snapshot.extra.limitUsd)}`;
    const reached = snapshot.extra.limitUsd !== undefined && snapshot.extra.usedUsd >= snapshot.extra.limitUsd;
    lines.push({
      text: `Extra usage${snapshot.extra.pooled ? " (team)" : ""}: ${money.format(snapshot.extra.usedUsd)}${limit}`,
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
    cards: ordered.map((lane) => card(snapshot, lane, now)),
    metrics: spendMetrics(snapshot.spend, now),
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
var GUI_REGISTRY = {
  command: { kind: "registry", id: "command" },
  composerPill: { kind: "registry", id: "composer-pill" },
  style: { kind: "registry", id: "style" }
};
var STYLE = `
[data-component="cursor-usage"] {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 4px 8px 8px;
  font-size: 13px;
  line-height: var(--line-height-base);
  color: var(--v2-text-text-base);
}
[data-component="cursor-usage"] :is(p, dl, dd) { margin: 0; }
[data-component="cursor-usage"] [data-slot="header"] { font-weight: var(--font-weight-medium); }
[data-component="cursor-usage"] [data-slot="row"] { display: flex; gap: 8px; align-items: baseline; }
[data-component="cursor-usage"] [data-slot="title"] { flex: 1; min-width: 0; font-weight: var(--font-weight-medium); }
[data-component="cursor-usage"] [data-slot="bar"] {
  height: 4px;
  margin: 4px 0;
  border-radius: 2px;
  overflow: hidden;
  background: var(--v2-border-border-base);
}
[data-component="cursor-usage"] [data-slot="fill"] { height: 100%; background: var(--v2-text-text-accent); }
[data-component="cursor-usage"] [data-tone="muted"] { color: var(--v2-text-text-muted); }
[data-component="cursor-usage"] [data-tone="warning"] { color: var(--v2-state-fg-warning); }
[data-component="cursor-usage"] [data-tone="danger"] { color: var(--v2-state-fg-danger); }
[data-component="cursor-usage"] [data-slot="fill"][data-tone="warning"] { background: var(--v2-state-fg-warning); }
[data-component="cursor-usage"] [data-slot="fill"][data-tone="danger"] { background: var(--v2-state-fg-danger); }
[data-component="cursor-usage"] [data-slot="metrics"] { display: grid; grid-template-columns: 1fr 1fr; gap: 8px 16px; }
[data-component="cursor-usage"] dt { color: var(--v2-text-text-muted); }
[data-component="cursor-usage"] dd[data-emphasis] { font-weight: var(--font-weight-medium); }
`;
function element(tag, attributes = {}, children = []) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes))
    node.setAttribute(name, value);
  node.append(...children);
  return node;
}
function lineNode(line) {
  return element("p", { "data-tone": line.tone }, [line.text]);
}
function cardNode(card) {
  const fill = element("div", { "data-slot": "fill", "data-tone": card.tone });
  fill.style.width = `${card.leftPercent}%`;
  return element("section", { "data-slot": "card" }, [
    element("div", { "data-slot": "row" }, [
      element("span", { "data-slot": "title", "data-tone": card.tone }, [card.title]),
      ...card.reset ? [element("span", { "data-tone": "muted" }, [card.reset])] : []
    ]),
    element("div", { "data-slot": "bar", role: "presentation" }, [fill]),
    ...card.details.map(lineNode)
  ]);
}
function metricsNode(metrics) {
  return element("dl", { "data-slot": "metrics" }, metrics.map((metric) => element("div", {}, [
    element("dt", {}, [metric.label]),
    element("dd", metric.emphasis ? { "data-emphasis": "" } : {}, [metric.value])
  ])));
}
function usageNodes(view) {
  return [
    element("p", { "data-slot": "header" }, [
      "Cursor Usage",
      ...view.plan ? [element("span", { "data-tone": "muted" }, [` · ${view.plan}`])] : []
    ]),
    ...view.cards.map(cardNode),
    ...view.metrics.length > 0 ? [metricsNode(view.metrics)] : [],
    ...view.lines.length > 0 ? [element("div", {}, view.lines.map(lineNode))] : []
  ];
}
function pillTone(tone) {
  return tone === "warning" || tone === "danger" ? tone : undefined;
}
var plugin = {
  setup(ctx) {
    const clients = new WeakMap;
    const client = () => {
      const server = ctx.client;
      let usage = clients.get(server);
      if (!usage)
        clients.set(server, usage = server.rpc(cursorUsageRpc));
      return usage;
    };
    const feed = createUsageFeed(client, () => true);
    ctx.add(GUI_REGISTRY.style, STYLE);
    const pill = {
      id: "usage",
      show: (input) => {
        if (!feed.reached() || input.screen.composer.model()?.providerID !== CURSOR_PROVIDER_ID)
          return;
        const line = usageStatusLine(feed.state());
        const tone = pillTone(line?.tone);
        return {
          label: line?.text ?? "Cursor usage",
          icon: "status",
          title: "Cursor usage",
          ...tone ? { tone } : {}
        };
      },
      menu: () => {
        const root = element("div", { "data-component": "cursor-usage" });
        import_solid_js2.createRenderEffect(() => {
          root.replaceChildren(...usageNodes(usageView(feed.state(), feed.now())));
        });
        return root;
      }
    };
    ctx.add(GUI_REGISTRY.composerPill, pill);
    const refresh = {
      id: "usage.refresh",
      title: "Refresh Cursor usage",
      group: "Cursor",
      run: () => feed.load(true)
    };
    ctx.add(GUI_REGISTRY.command, refresh);
    return feed.dispose;
  }
};
var gui_default = plugin;
