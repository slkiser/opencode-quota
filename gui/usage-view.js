"use strict";

const ui = require("@opencode/ui");
const fmt = require("./format");
const { t } = require("./i18n");

const SERIES_COLORS = [
  "avatar-blue",
  "avatar-green",
  "avatar-orange",
  "avatar-purple",
  "avatar-cyan",
  "avatar-red",
];

const VIEWS = ["cost", "tokens", "limits"];
const SCOPES = ["all", "session", "tree"];
const RANGES = ["today", "24h", "7d", "30d", "90d", "all", "between"];
const BREAKDOWNS = ["model", "provider", "day"];
const TYPE_KEYS = ["input", "cacheRead", "cacheWrite", "output"];

function seriesToken(color) {
  return SERIES_COLORS[Math.max(0, Math.min(SERIES_COLORS.length - 1, Number(color) || 0))];
}

function providerName(report, id) {
  return (report.providerNames && report.providerNames[id]) || id;
}

function share(part, whole) {
  return whole > 0 ? part / whole : 0;
}

function emptyByType() {
  return { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
}

function sumByType(rows) {
  const sum = emptyByType();
  for (const row of rows) {
    for (const type of TYPE_KEYS) sum[type] += (row && row[type]) || 0;
  }
  return sum;
}

function usageProviders(report) {
  return (report.providers || []).map((row) => [
    row.providerID,
    providerName(report, row.providerID),
  ]);
}

function modelsOf(report, providerID) {
  return (report.models || []).filter(
    (row) => providerID === undefined || row.providerID === providerID,
  );
}

function dailyValues(report, models, mode) {
  const byDate = new Map();
  for (const model of models) {
    for (const day of model.days || []) {
      const value = mode === "cost" ? day.costUsd : day.tokens;
      byDate.set(day.date, (byDate.get(day.date) || 0) + value);
    }
  }
  return (report.days || []).map((day) => byDate.get(day.date) || 0);
}

function chartOf(report, models, mode) {
  const colors = new Map(
    (report.providers || []).map((row, index) => [
      row.providerID,
      Math.min(index, SERIES_COLORS.length - 1),
    ]),
  );
  const series = (report.providers || [])
    .map((row) => row.providerID)
    .filter((id) => models.some((model) => model.providerID === id))
    .map((id) => ({
      providerID: id,
      name: providerName(report, id),
      color: colors.get(id) ?? SERIES_COLORS.length - 1,
      values: dailyValues(
        report,
        models.filter((model) => model.providerID === id),
        mode,
      ),
    }));
  return { dates: (report.days || []).map((day) => day.date), series };
}

function usageComputation(report, mode, providerID) {
  const models = modelsOf(report, providerID);
  const colors = new Map(
    (report.providers || []).map((row, index) => [
      row.providerID,
      Math.min(index, SERIES_COLORS.length - 1),
    ]),
  );
  const tokensByType = sumByType(models.map((model) => model.tokensByType));
  const costByType = sumByType(models.map((model) => model.costByType));
  const costUsd = models.reduce((sum, model) => sum + model.costUsd, 0);
  const processed = models.reduce((sum, model) => sum + model.tokens, 0);
  const unpriced = models.reduce((sum, model) => sum + model.unpricedTokens, 0);
  const total = mode === "cost" ? costUsd : processed;
  const picked = (report.providers || []).filter(
    (row) => providerID === undefined || row.providerID === providerID,
  );
  const rows = mode === "cost" ? picked : [...picked].sort((a, b) => b.tokens - a.tokens);
  return {
    mode,
    total,
    costUsd,
    sessions: providerID === undefined ? totals.sessions || 0 : rows[0] ? rows[0].sessions : 0,
    requests: providerID === undefined ? totals.requests || 0 : rows[0] ? rows[0].requests : 0,
    providers: rows.map((row) => ({
      providerID: row.providerID,
      name: providerName(report, row.providerID),
      color: colors.get(row.providerID) ?? SERIES_COLORS.length - 1,
      costUsd: row.costUsd,
      tokens: row.tokens,
      share: share(mode === "cost" ? row.costUsd : row.tokens, total),
      sessions: row.sessions,
      unpricedTokens: row.unpricedTokens || 0,
    })),
    tokens: {
      processed,
      cachedInput: tokensByType.cacheRead,
      uncachedInput: tokensByType.input + tokensByType.cacheWrite,
      output: tokensByType.output,
    },
    byType: mode === "cost" ? costByType : tokensByType,
    cacheSavingsUsd: providerID === undefined ? totals.cacheSavingsUsd || 0 : undefined,
    unpricedShare: share(unpriced, processed),
    chart: chartOf(report, models, mode),
    models,
    unpricedTokens: unpriced,
  };
}

function cacheHitOf(tokensByType) {
  if (!tokensByType) return undefined;
  const input =
    (tokensByType.input || 0) + (tokensByType.cacheRead || 0) + (tokensByType.cacheWrite || 0);
  if (input <= 0 || (tokensByType.cacheRead || 0) + (tokensByType.cacheWrite || 0) <= 0)
    return undefined;
  return `${Math.floor(((tokensByType.cacheRead || 0) * 100) / input)}%`;
}

function modelName(report, model) {
  const providers = (report.models || []).filter((row) => row.modelID === model.modelID).length;
  return providers > 1 ? `${model.providerID}/${model.modelID}` : model.modelID;
}

function breakdownRows(report, mode, by, providerID) {
  const view = usageComputation(report, mode, providerID);
  const valueOf = (row) => (mode === "cost" ? row.costUsd : row.tokens);
  if (by === "model") {
    const rows = [...view.models].sort((a, b) => valueOf(b) - valueOf(a));
    return rows.map((row) => ({
      key: `${row.providerID}\n${row.modelID}`,
      name: modelName(report, row),
      color: SERIES_COLORS.length - 1,
      value: valueOf(row),
      costUsd: row.costUsd,
      tokens: row.tokens,
      share: share(valueOf(row), view.total),
      priced: row.priced !== false,
      cache: cacheHitOf(row.tokensByType),
      model: row,
    }));
  }
  if (by === "provider") {
    const rows = (report.providers || [])
      .filter((row) => providerID === undefined || row.providerID === providerID)
      .sort((a, b) => valueOf(b) - valueOf(a));
    return rows.map((row) => ({
      key: row.providerID,
      name: providerName(report, row.providerID),
      value: valueOf(row),
      costUsd: row.costUsd,
      tokens: row.tokens,
      share: share(valueOf(row), view.total),
      priced: row.unpricedTokens !== row.tokens,
    }));
  }
  return [...(report.days || [])]
    .filter((day) => day.tokens > 0)
    .sort((a, b) => (a.date < b.date ? 1 : -1))
    .map((day) => ({
      key: day.date,
      name: day.date,
      value: formatDayValue(day, mode),
      costUsd: day.costUsd,
      tokens: day.tokens,
      share: share(mode === "cost" ? day.costUsd : day.tokens, view.total),
      priced: day.unpricedTokens !== day.tokens,
    }));
}

function formatDayValue(day, mode) {
  return mode === "cost" ? day.costUsd : day.tokens;
}

function formatValue(mode, value) {
  return mode === "cost" ? fmt.formatUsd(value) : fmt.formatTokens(value);
}

function rangeLabel(state) {
  if (state.scope !== "all") return t(`scope.${state.scope}`);
  if (state.range === "between") return `${state.from} – ${state.to}`;
  return t(`range.${state.range}`);
}

function validDate(text) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(text || ""));
}

function queryForChoice(state, sessionID) {
  if (state.scope !== "all") {
    if (!sessionID) return undefined;
    return state.scope === "session"
      ? { range: "session", sessionID, subagents: false }
      : { range: "session", sessionID };
  }
  if (state.range !== "between") return { range: state.range };
  if (!validDate(state.from) || !validDate(state.to) || state.to < state.from) return undefined;
  return { range: "between", from: state.from, to: state.to };
}

function renderSessionStrip(env, snapshot, words) {
  const tokens = snapshot && snapshot.sessionTokens;
  if (!tokens) return null;
  const tree = words && words.sessionTokens === "tree";
  return ui.row(
    {
      key: "session-strip",
      w: "full",
      align: "center",
      gap: 16,
      pad: 8,
      fill: "surface-1",
      border: "border-weak",
      radius: 8,
      wrap: true,
    },
    [
      ui.text(tree ? t("limits.sessionTree") : t("limits.session"), {
        key: "label",
        size: 11,
        color: "text-weak",
      }),
      ui.text(`${t("limits.input")} ${fmt.formatTokens(tokens.input || 0)}`, {
        key: "input",
        size: 11,
        color: "text-base",
        tabular: true,
      }),
      ui.text(`${t("limits.cached")} ${fmt.formatTokens(tokens.cachedInput || 0)}`, {
        key: "cached",
        size: 11,
        color: "text-base",
        tabular: true,
      }),
      ui.text(`${t("limits.output")} ${fmt.formatTokens(tokens.output || 0)}`, {
        key: "output",
        size: 11,
        color: "text-base",
        tabular: true,
      }),
    ],
  );
}

function renderBar(percentShown, fill, height = 5) {
  const width = Math.max(0, Math.min(100, Math.round(percentShown)));
  return ui.box(
    {
      key: "bar",
      h: height,
      w: "full",
      fill: "surface-3",
      radius: Math.round(height / 2),
      clip: true,
    },
    [
      ui.box({
        key: "fill",
        h: height,
        w: `${width}%`,
        fill,
        radius: Math.round(height / 2),
      }),
    ],
  );
}

function renderLimitsCard(env, snapshot, values, words, group, nowMs, providerFilter) {
  if (providerFilter && group.providerId !== providerFilter) return null;
  const provider = (snapshot.providers || []).find((item) => item.providerId === group.providerId);
  const current = Array.isArray(snapshot.currentModelProviderIds)
    ? snapshot.currentModelProviderIds.includes(group.providerId)
    : false;
  const place = {
    words,
    values,
    nowMs,
    names: "label",
    percent: "words",
    times: words.reset === "percent" ? "short" : words.reset,
    evenUse: true,
    pace: "all",
  };
  const rows = [];
  for (const item of group.rows) {
    const facts = fmt.rowFacts(item, group, place);
    if (typeof facts.percent !== "number") {
      rows.push(
        ui.col({ key: `row-${item.row.id}`, w: "full", gap: 2, pad: 6 }, [
          ui.row({ w: "full", align: "center", justify: "between", gap: 8 }, [
            ui.text(facts.name, {
              key: "name",
              size: 12,
              color: "text-base",
              grow: 1,
              truncate: true,
            }),
            ui.text(facts.value, {
              key: "value",
              size: 12,
              weight: "medium",
              color: item.row.flag === false ? "status-danger" : "text-base",
              tabular: true,
              noWrap: true,
            }),
          ]),
        ]),
      );
      continue;
    }
    const raw = item.row;
    const pctShown = fmt.shownPercent(words, facts.percent);
    const evenLeft = facts.evenLeft ?? 0;
    const evenShown = fmt.shownEvenLeft(words, evenLeft);
    const bar = ui.box({ key: "bar-wrap", w: 260, minW: 140, h: 12, justify: "center", grow: 0 }, [
      renderBar(pctShown, fmt.levelFill(facts.level), 6),
      ...(values["layout.evenUse"] === false
        ? []
        : [
            ui.box({
              key: "even-mark",
              w: 2,
              h: 12,
              fill: "text-strong",
              pin: { left: Math.max(0, Math.min(258, Math.round((evenShown / 100) * 258))) },
              opacity: 0.8,
            }),
          ]),
    ]);
    const mark = facts.level === "low" ? "■" : facts.level === "warning" ? "▲" : "●";
    const markColor = fmt.levelFill(facts.level);
    const resetsClock = raw.resetsAt ? fmt.formatResetClock(raw.resetsAt, nowMs) : "";
    let resetText;
    if (raw.resetsAt && facts.reset) {
      resetText = fmt.t("limits.resetsIn", { time: facts.reset });
      if (resetsClock) resetText += ` · ${resetsClock}`;
    } else {
      resetText = t("limits.noReset");
    }
    rows.push(
      ui.col(
        {
          key: `row-${raw.id}`,
          w: "full",
          gap: 4,
          py: 8,
          border: "border-weak",
          borderWidth: 0,
        },
        [
          ui.row({ w: "full", align: "center", gap: 12, key: "main" }, [
            ui.col(
              { key: "label-col", w: 150, gap: 2 },
              [
                ui.text(facts.name, {
                  key: "name",
                  size: 13,
                  weight: "medium",
                  color: "text-strong",
                  truncate: true,
                  help: item.label || facts.name,
                }),
                raw.account
                  ? ui.text(String(raw.account), {
                      key: "acct",
                      size: 10,
                      color: "text-weak",
                      truncate: true,
                    })
                  : null,
              ].filter(Boolean),
            ),
            bar,
            ui.text(facts.value, {
              key: "value",
              size: 13,
              weight: "semibold",
              color: "text-strong",
              tabular: true,
              noWrap: true,
              w: 100,
            }),
            ui.text(mark, { key: "mark", size: 11, color: markColor, w: 16 }),
          ]),
          ui.row({ w: "full", align: "center", justify: "between", gap: 8, key: "sub" }, [
            ui.text(resetText, {
              key: "reset",
              size: 11,
              color: "text-weak",
              wrap: true,
              grow: 1,
            }),
            facts.pace
              ? ui.text(facts.pace.words, {
                  key: "pace",
                  size: 11,
                  color: facts.pace.fast ? "status-warning" : "text-weak",
                  noWrap: true,
                  textAlign: "end",
                })
              : ui.spacer({ key: "spacer" }),
          ]),
        ],
      ),
    );
  }
  const checked = provider ? fmt.checkedAgoText(provider.okAtMs, nowMs) : undefined;
  const head = ui.row(
    { w: "full", align: "center", gap: 8, wrap: true, key: "head" },
    [
      ui.text(group.title, {
        key: "name",
        size: 15,
        weight: "semibold",
        color: "text-strong",
      }),
      checked ? ui.text(checked, { key: "checked", size: 11, color: "text-weak" }) : null,
      current ? ui.pill({ key: "current", text: t("limits.current"), tone: "accent" }) : null,
    ].filter(Boolean),
  );
  const error = fmt.errorWords(group, nowMs);
  return ui.col(
    {
      key: `card-${group.id}`,
      w: "full",
      gap: 2,
      pad: 14,
      fill: "surface-1",
      border: current ? "accent" : "border-weak",
      radius: 12,
    },
    [
      head,
      error
        ? ui.text(error, { key: "error", size: 11, color: "status-danger", wrap: true, mt: 4 })
        : null,
      ...rows,
    ].filter(Boolean),
  );
}

function renderLimitsView(env, snapshot, values, words, state) {
  const groups = fmt.visibleGroups(
    snapshot,
    {
      sidebar: {
        hidden: [],
        providerOrder: (values["sidebar.providerOrder"] || []).slice(),
        rowOrder: values["sidebar.rowOrder"] || {},
        names: values["sidebar.names"] || {},
      },
      collapsed: { hidden: [], providerOrder: [], rowOrder: {} },
      statusLine: { hidden: [], providerOrder: [], rowOrder: {} },
      toast: { hidden: [], providerOrder: [], rowOrder: {} },
    },
    "sidebar",
    words,
  );
  const filter = state.providerId;
  const cards = groups
    .filter((group) => !filter || group.providerId === filter)
    .map((group) => renderLimitsCard(env, snapshot, values, words, group, env.nowMs(), filter));
  const children = [];
  const strip = renderSessionStrip(env, snapshot, words);
  if (strip) children.push(strip);
  if (!cards.length) {
    children.push(ui.text(t("limits.none"), { key: "none", size: 12, color: "text-weak", pad: 8 }));
  } else {
    children.push(ui.col({ key: "cards", w: "full", gap: 10 }, cards));
  }
  const limitText = (threshold) => {
    const percent = fmt.percentText(words, threshold, true);
    return words.percent === "used"
      ? t("legend.above", { percent })
      : t("legend.below", { percent });
  };
  const levelByPace = values["colors.levelBy"] === "pace";
  const warningBelow = Number(values["colors.warningBelow"] ?? 50);
  const lowBelow = Number(values["colors.lowBelow"] ?? 20);
  const legend = ui.row(
    { key: "legend", w: "full", align: "center", gap: 16, wrap: true, pt: 2 },
    [
      ui.row({ key: "good", align: "center", gap: 5 }, [
        ui.text("●", { key: "dot", size: 10, color: "status-success" }),
        ui.text(t("legend.good"), { key: "txt", size: 11, color: "text-weak" }),
      ]),
      ui.row({ key: "warning", align: "center", gap: 5 }, [
        ui.text("▲", { key: "dot", size: 10, color: "status-warning" }),
        ui.text(
          t(levelByPace ? "legend.warningPace" : "legend.warning", {
            limit: limitText(warningBelow),
          }),
          { key: "txt", size: 11, color: "text-weak" },
        ),
      ]),
      ui.row({ key: "low", align: "center", gap: 5 }, [
        ui.text("■", { key: "dot", size: 10, color: "status-danger" }),
        ui.text(t(levelByPace ? "legend.lowPace" : "legend.low", { limit: limitText(lowBelow) }), {
          key: "txt",
          size: 11,
          color: "text-weak",
        }),
      ]),
      values["layout.evenUse"] === false
        ? null
        : ui.text(`│ ${t("legend.evenUse")}`, { key: "even", size: 11, color: "text-weak" }),
    ].filter(Boolean),
  );
  children.push(legend);
  return children;
}

function renderChart(view, report, mode, chart) {
  const dates = chart.dates || [];
  if (dates.length < 2) {
    return ui.text(t("usage.chartNeedsDays"), { key: "chart-empty", size: 11, color: "text-weak" });
  }
  const max = Math.max(1, ...chart.series.flatMap((series) => series.values));
  const totalsByDay = dates.map((_, index) =>
    chart.series.reduce((sum, series) => sum + (series.values[index] || 0), 0),
  );
  const bars = dates.map((date, index) => {
    const total = totalsByDay[index] || 0;
    const height = total > 0 ? Math.max(3, Math.round((total / max) * 110)) : 1;
    const segments = [];
    let stacked = 0;
    chart.series.forEach((series) => {
      const value = series.values[index] || 0;
      if (value <= 0) return;
      const segH = Math.max(1, Math.round((value / max) * 110));
      segments.push(
        ui.box({
          key: `seg-${series.providerID}`,
          w: "full",
          h: segH,
          fill: seriesToken(series.color),
        }),
      );
      stacked += segH;
    });
    const rest = Math.max(0, height - stacked);
    const children = [];
    if (rest > 0) children.push(ui.box({ key: "rest", w: "full", h: rest, fill: "surface-2" }));
    children.push(...segments);
    const showLabel =
      dates.length <= 10 ||
      index === 0 ||
      index === dates.length - 1 ||
      index % Math.ceil(dates.length / 4) === 0;
    return ui.col(
      {
        key: `day-${date}`,
        grow: 1,
        h: "full",
        align: "center",
        justify: "end",
        gap: 4,
        help: `${date} · ${formatValue(mode, total)}`,
        minW: 0,
      },
      [
        ui.col(
          { key: "stack", w: "full", h: 116, justify: "end", align: "stretch", gap: 0 },
          children,
        ),
        ui.text(showLabel ? date.slice(5) : " ", {
          key: "label",
          size: 9,
          color: "text-weaker",
          noWrap: true,
          truncate: true,
          maxW: 48,
        }),
      ],
    );
  });
  return ui.col(
    {
      key: "chart",
      w: "full",
      gap: 6,
      pad: 10,
      fill: "surface-1",
      border: "border-weak",
      radius: 10,
    },
    [
      ui.row({ key: "chart-head", w: "full", align: "center", justify: "between" }, [
        ui.text(mode === "cost" ? t("usage.dailyCost") : t("usage.dailyTokens"), {
          key: "title",
          size: 12,
          weight: "semibold",
          color: "text-strong",
        }),
        ui.text(
          `${t("usage.total")} ${formatValue(
            mode,
            totalsByDay.reduce((a, b) => a + b, 0),
          )}`,
          {
            key: "sum",
            size: 11,
            color: "text-weak",
            tabular: true,
          },
        ),
      ]),
      ui.row({ key: "bars", w: "full", h: 140, align: "end", gap: 4, justify: "between" }, bars),
    ],
  );
}

function renderTypeBar(mode, byType) {
  const total = TYPE_KEYS.reduce((sum, key) => sum + (byType[key] || 0), 0);
  const colors = {
    input: "avatar-blue",
    cacheRead: "avatar-green",
    cacheWrite: "avatar-cyan",
    output: "avatar-orange",
  };
  const segments = TYPE_KEYS.map((key) => {
    const value = byType[key] || 0;
    const width = total > 0 ? (value / total) * 100 : 0;
    return ui.box({
      key: `seg-${key}`,
      h: 8,
      w: `${width}%`,
      fill: colors[key],
      radius: 2,
    });
  });
  const legend = TYPE_KEYS.map((key) => {
    const label = t(`usage.type.${key}`);
    const value = byType[key] || 0;
    return ui.row({ key: `legend-${key}`, align: "center", gap: 5 }, [
      ui.box({ key: "dot", w: 8, h: 8, fill: colors[key], radius: 2 }),
      ui.text(`${label} ${formatValue(mode, value)}`, {
        key: "text",
        size: 11,
        color: "text-weak",
        tabular: true,
      }),
    ]);
  });
  return ui.col({ key: "type-bar", w: "full", gap: 8 }, [
    ui.box({ key: "track", w: "full", h: 8, fill: "surface-3", radius: 2, clip: true }, [
      ui.row({ key: "row", w: "full", h: 8, gap: 0 }, segments),
    ]),
    ui.row({ key: "legend", w: "full", gap: 14, wrap: true, align: "center" }, legend),
  ]);
}

function renderUsageView(view, env, report, state, mode) {
  const providerID = state.providerId;
  const comp = usageComputation(report, mode, providerID);
  const children = [];

  // Big total and provider lines.
  const providerLines = comp.providers.map((line) => {
    const dot = ui.box({
      key: "dot",
      w: 8,
      h: 8,
      radius: 4,
      fill: seriesToken(line.color),
    });
    const shareText =
      mode === "cost"
        ? t("usage.costShare", {
            share: fmt.formatShare(line.share),
            tokens: fmt.formatTokens(line.tokens),
          })
        : t("usage.tokenShare", {
            share: fmt.formatShare(line.share),
            cost: fmt.formatUsd(line.costUsd),
          });
    return ui.col({ key: `p-${line.providerID}`, w: "full", gap: 2 }, [
      ui.row({ key: "line", w: "full", align: "center", justify: "between", gap: 8 }, [
        ui.row({ key: "name", align: "center", gap: 6, grow: 1 }, [
          dot,
          ui.text(line.name, { key: "txt", size: 12, color: "text-base", truncate: true }),
          ui.text(t("usage.sessions.one", { count: line.sessions }), {
            key: "sessions",
            size: 10,
            color: "text-weak",
            noWrap: true,
          }),
        ]),
        ui.text(formatValue(mode, mode === "cost" ? line.costUsd : line.tokens), {
          key: "value",
          size: 12,
          weight: "medium",
          color: "text-strong",
          tabular: true,
          noWrap: true,
        }),
      ]),
      ui.text(
        shareText +
          (line.unpricedTokens > 0 && mode === "tokens" ? ` · ${t("usage.noPrice")}` : ""),
        {
          key: "share",
          size: 10,
          color: "text-weak",
          tabular: true,
        },
      ),
    ]);
  });

  const top = ui.row({ key: "top", w: "full", gap: 24, align: "start" }, [
    ui.col(
      { key: "summary", w: 300, minW: 240, gap: 10 },
      [
        ui.col({ key: "big", w: "full", gap: 2 }, [
          ui.metric({
            key: "total",
            value: comp.total,
            text: formatValue(mode, comp.total),
            size: 30,
            weight: "semibold",
            color: "text-strong",
          }),
          ui.text(
            `${t("usage.sessions.one", { count: comp.sessions })} · ${
              mode === "cost" ? t("usage.apiEstimate") : t("usage.processed")
            } · ${rangeLabel(state)}`,
            { key: "sub", size: 11, color: "text-weak" },
          ),
        ]),
        ui.col({ key: "providers", w: "full", gap: 10 }, providerLines),
        comp.unpricedShare > 0
          ? ui.text(t("usage.unpriced", { share: fmt.formatShare(comp.unpricedShare) }), {
              key: "unpriced",
              size: 10,
              color: "text-weaker",
              wrap: true,
            })
          : null,
      ].filter(Boolean),
    ),
    ui.col({ key: "chart-col", grow: 1, minW: 380, gap: 10 }, [
      renderChart(view, report, mode, comp.chart, providerID),
    ]),
  ]);
  children.push(top);

  // Totals grid.
  const metricCells = [
    [t("usage.processedTokens"), fmt.formatTokens(comp.tokens.processed)],
    [t("usage.requests"), fmt.formatCount(comp.requests)],
    [t("usage.cachedInput"), fmt.formatTokens(comp.tokens.cachedInput)],
    [t("usage.uncachedInput"), fmt.formatTokens(comp.tokens.uncachedInput)],
    [t("usage.output"), fmt.formatTokens(comp.tokens.output)],
    ...(comp.cacheSavingsUsd === undefined
      ? []
      : [[t("usage.cacheSavings"), fmt.formatUsd(comp.cacheSavingsUsd)]]),
  ].map(([label, value], index) =>
    ui.col({ key: `metric-${index}`, w: 140, minW: 110, gap: 2 }, [
      ui.text(label, { key: "label", size: 11, color: "text-weak" }),
      ui.text(value, {
        key: "value",
        size: 14,
        weight: "medium",
        color: "text-strong",
        tabular: true,
      }),
    ]),
  );
  children.push(
    ui.col({ key: "totals", w: "full", gap: 8 }, [
      ui.text(t("usage.totals"), {
        key: "title",
        size: 13,
        weight: "semibold",
        color: "text-strong",
      }),
      ui.row({ key: "grid", w: "full", gap: 18, wrap: true }, metricCells),
    ]),
  );

  // By type.
  children.push(
    ui.col({ key: "by-type", w: "full", gap: 8 }, [
      ui.text(mode === "cost" ? t("usage.costByType") : t("usage.tokensByType"), {
        key: "title",
        size: 13,
        weight: "semibold",
        color: "text-strong",
      }),
      renderTypeBar(mode, comp.byType),
    ]),
  );

  // Breakdown table.
  const by = state.breakdown || "model";
  const rows = breakdownRows(report, mode, by, providerID);
  const selectedKey = state.modelKey;
  const headerCells = [
    { key: "hash", text: "#", w: 28 },
    {
      key: "name",
      text:
        by === "model"
          ? t("usage.by.model")
          : by === "provider"
            ? t("usage.by.provider")
            : t("usage.by.day"),
      grow: 1,
    },
    { key: "value", text: mode === "cost" ? t("view.cost") : t("view.tokens"), w: 110 },
    { key: "share", text: t("usage.column.share"), w: 80 },
    { key: "other", text: mode === "cost" ? t("view.tokens") : t("view.cost"), w: 100 },
  ];
  if (by === "model") headerCells.push({ key: "cache", text: t("usage.column.cache"), w: 80 });
  const tableHeader = ui.row(
    {
      key: "thead",
      w: "full",
      gap: 10,
      align: "center",
      py: 6,
      border: "border-weak",
      borderWidth: 0,
    },
    headerCells.map((cell) =>
      ui.text(cell.text, {
        key: cell.key,
        size: 11,
        weight: "medium",
        color: "text-weak",
        w: cell.w,
        grow: cell.grow || 0,
        textAlign:
          cell.key === "value" ||
          cell.key === "share" ||
          cell.key === "other" ||
          cell.key === "cache"
            ? "end"
            : "start",
      }),
    ),
  );
  const tableRows = rows.map((row, index) => {
    const cells = [
      ui.text(String(index + 1), { key: "idx", size: 11, color: "text-weak", w: 28 }),
      ui.row(
        { key: "name-cell", grow: 1, align: "center", gap: 6 },
        [
          by === "model"
            ? ui.box({ key: "dot", w: 7, h: 7, radius: 4, fill: seriesToken(row.color) })
            : null,
          ui.text(row.name, {
            key: "name",
            size: 11,
            color: "text-base",
            truncate: true,
            grow: 1,
          }),
          row.priced === false
            ? ui.text(t("usage.noPrice"), { key: "noprice", size: 10, color: "text-weaker" })
            : null,
        ].filter(Boolean),
      ),
      ui.text(mode === "cost" ? fmt.formatUsd(row.costUsd) : fmt.formatTokens(row.tokens), {
        key: "value",
        size: 11,
        color: "text-base",
        tabular: true,
        w: 110,
        textAlign: "end",
      }),
      ui.text(fmt.formatShare(row.share), {
        key: "share",
        size: 11,
        color: "text-base",
        tabular: true,
        w: 80,
        textAlign: "end",
      }),
      ui.text(mode === "cost" ? fmt.formatTokens(row.tokens) : fmt.formatUsd(row.costUsd), {
        key: "other",
        size: 11,
        color: "text-weak",
        tabular: true,
        w: 100,
        textAlign: "end",
      }),
    ];
    if (by === "model") {
      cells.push(
        ui.text(row.cache || "—", {
          key: "cache",
          size: 11,
          color: "text-base",
          tabular: true,
          w: 80,
          textAlign: "end",
        }),
      );
    }
    const clickable = by === "model";
    return ui.box(
      {
        key: `row-${row.key}`,
        w: "full",
        gap: 10,
        align: "center",
        py: 6,
        px: 4,
        radius: 4,
        selected: clickable && selectedKey === row.key,
        hover: clickable ? "surface-hover" : undefined,
        cursor: clickable ? "pointer" : undefined,
        onPress: clickable
          ? view.Handler(() => {
              env.setDialog({ modelKey: selectedKey === row.key ? undefined : row.key });
            })
          : undefined,
      },
      cells,
    );
  });
  children.push(
    ui.col({ key: "breakdown", w: "full", gap: 4 }, [
      ui.row({ key: "breakdown-head", w: "full", align: "center", justify: "between", gap: 8 }, [
        ui.text(t("usage.breakdown"), {
          key: "title",
          size: 13,
          weight: "semibold",
          color: "text-strong",
        }),
        ui.row(
          { key: "tabs", gap: 4 },
          BREAKDOWNS.map((item) =>
            ui.button({
              key: `by-${item}`,
              text:
                item === "model"
                  ? t("usage.by.model")
                  : item === "provider"
                    ? t("usage.by.provider")
                    : t("usage.by.day"),
              size: "small",
              variant: "ghost",
              pressed: by === item,
              onPress: view.Handler(() => env.setDialog({ breakdown: item, modelKey: undefined })),
            }),
          ),
        ),
      ]),
      ui.col(
        {
          key: "table",
          w: "full",
          gap: 0,
          fill: "surface-1",
          border: "border-weak",
          radius: 8,
          pad: 8,
        },
        [
          tableHeader,
          ...(tableRows.length
            ? tableRows
            : [ui.text(t("usage.empty"), { key: "empty", size: 11, color: "text-weak", pad: 8 })]),
        ],
      ),
    ]),
  );

  // Model detail card when selected.
  if (by === "model" && selectedKey) {
    const selected = rows.find((row) => row.key === selectedKey);
    if (selected && selected.model) {
      const model = selected.model;
      const perMillion =
        model.tokens > 0 && model.costUsd > 0
          ? fmt.formatUsd((model.costUsd / model.tokens) * 1_000_000)
          : model.priced === false
            ? t("usage.noPrice")
            : "$0.00";
      children.push(
        ui.col(
          {
            key: "model-detail",
            w: "full",
            gap: 8,
            pad: 12,
            fill: "surface-1",
            border: "border-weak",
            radius: 10,
          },
          [
            ui.row({ key: "model-head", w: "full", align: "center", justify: "between" }, [
              ui.text(`${providerName(report, model.providerID)} · ${model.modelID}`, {
                key: "name",
                size: 12,
                weight: "semibold",
                color: "text-strong",
                grow: 1,
                truncate: true,
              }),
              ui.button({
                key: "close",
                text: t("model.close"),
                size: "small",
                variant: "ghost",
                onPress: view.Handler(() => env.setDialog({ modelKey: undefined })),
              }),
            ]),
            ui.row(
              { key: "model-metrics", w: "full", gap: 20, wrap: true },
              [
                [t("model.cost"), fmt.formatUsd(model.costUsd)],
                [t("model.tokens"), fmt.formatTokens(model.tokens)],
                [t("model.perMillion"), perMillion],
                [t("model.cacheHit"), cacheHitOf(model.tokensByType) || "—"],
                [t("limits.input"), fmt.formatTokens(model.tokensByType.input || 0)],
                [t("limits.cached"), fmt.formatTokens(model.tokensByType.cacheRead || 0)],
                [t("model.cacheWrite"), fmt.formatTokens(model.tokensByType.cacheWrite || 0)],
                [t("limits.output"), fmt.formatTokens(model.tokensByType.output || 0)],
              ].map(([label, value], i) =>
                ui.col({ key: `m-${i}`, minW: 90, gap: 1 }, [
                  ui.text(label, { key: "l", size: 10, color: "text-weak" }),
                  ui.text(value, {
                    key: "v",
                    size: 12,
                    weight: "medium",
                    color: "text-strong",
                    tabular: true,
                  }),
                ]),
              ),
            ),
          ],
        ),
      );
    }
  }
  return children;
}

function renderUsageDialog(view, props, env) {
  const state = env.getDialog();
  const snapshot = env.getSnapshot();
  const usage = env.getUsage();
  const values = env.getValues();
  const words = (snapshot && snapshot.words) || env.getWords();
  const sessionID = env.getSessionID();

  // Provider filter options.
  let providerEntries = [];
  if (state.view === "limits") {
    providerEntries = ((snapshot && snapshot.providers) || []).map((p) => [p.providerId, p.label]);
  } else if (usage.report) {
    providerEntries = usageProviders(usage.report);
  }
  const validProvider = providerEntries.some(([id]) => id === state.providerId)
    ? state.providerId
    : undefined;
  const providerOptions = [
    { value: "__all__", label: t("provider.all") },
    ...providerEntries.map(([id, name]) => ({ value: id, label: name })),
  ];

  const scopeOptions = SCOPES.map((item) => ({ value: item, label: t(`scope.${item}`) }));

  const rangeButtons = RANGES.map((item) =>
    ui.button({
      key: `range-${item}`,
      text: t(`range.${item}`),
      size: "small",
      variant: "ghost",
      pressed: state.view !== "limits" && state.scope === "all" && state.range === item,
      disabled: state.scope !== "all",
      onPress: view.Handler(() =>
        env.setDialog({ range: item, view: state.view === "limits" ? "cost" : state.view }),
      ),
    }),
  );

  const viewButtons = VIEWS.map((item) =>
    ui.button({
      key: `view-${item}`,
      text:
        item === "cost" ? t("view.cost") : item === "tokens" ? t("view.tokens") : t("view.limits"),
      size: "small",
      variant: state.view === item ? "primary" : "ghost",
      onPress: view.Handler(() => env.setDialog({ view: item })),
    }),
  );

  const header = ui.col({ key: "header", w: "full", gap: 8 }, [
    ui.row({ key: "row-filter", w: "full", align: "center", gap: 10, wrap: true }, [
      ui.select({
        key: "provider-filter",
        value: validProvider || "__all__",
        options: providerOptions,
        w: 180,
        onChange: view.Handler((event) =>
          env.setDialog({
            providerId: event.value === "__all__" ? undefined : event.value,
            modelKey: undefined,
          }),
        ),
      }),
      ui.select({
        key: "scope-filter",
        value: state.scope,
        options: scopeOptions,
        w: 180,
        onChange: view.Handler((event) => env.setDialog({ scope: event.value })),
      }),
      ui.spacer({ key: "spacer-head", grow: 1 }),
      ui.row({ key: "views", gap: 4 }, viewButtons),
      ui.button({
        key: "refresh",
        icon: "refresh",
        text: env.isRefreshing() ? "刷新中" : t("window.refresh"),
        size: "small",
        variant: "outline",
        loading: env.isRefreshing(),
        onPress: view.Handler(async () => {
          await env.refresh();
        }),
      }),
    ]),
    ui.row({ key: "row-range", w: "full", align: "center", gap: 4, wrap: true }, [
      ui.text("范围", { key: "range-label", size: 11, color: "text-weak", w: 40 }),
      ui.row({ key: "ranges", gap: 2, wrap: true, grow: 1 }, rangeButtons),
    ]),
  ]);

  const children = [header];
  if (state.view !== "limits" && state.scope === "all" && state.range === "between") {
    children.push(
      ui.row(
        { key: "dates", w: "full", align: "center", gap: 8 },
        [
          ui.text(t("range.from"), { key: "from-label", size: 11, color: "text-weak" }),
          ui.field({
            key: "date-from",
            editor: env.dateEditor("from"),
            w: 120,
            size: "small",
            mono: true,
            placeholder: "YYYY-MM-DD",
          }),
          ui.text(t("range.to"), { key: "to-label", size: 11, color: "text-weak" }),
          ui.field({
            key: "date-to",
            editor: env.dateEditor("to"),
            w: 120,
            size: "small",
            mono: true,
            placeholder: "YYYY-MM-DD",
          }),
          !validDate(state.from) || !validDate(state.to) || state.to < state.from
            ? ui.text(t("range.badDates"), { key: "bad-dates", size: 11, color: "status-danger" })
            : null,
        ].filter(Boolean),
      ),
    );
  }

  if (state.view === "limits") {
    if (!snapshot) {
      children.push(
        env.snapshotError()
          ? ui.text(t("window.error", { message: env.snapshotError() }), {
              key: "err",
              size: 12,
              color: "status-danger",
            })
          : ui.row({ key: "loading", align: "center", gap: 8, pad: 20 }, [
              ui.loader({ key: "loader", size: 16 }),
              ui.text(t("window.loading"), { key: "txt", size: 12, color: "text-weak" }),
            ]),
      );
    } else {
      const limitsState = { ...state, providerId: validProvider };
      const items = renderLimitsView(env, snapshot, values, words, limitsState);
      children.push(...items);
    }
  } else {
    const source = usage.report;
    if (!source) {
      if (usage.error) {
        children.push(
          ui.text(t("usage.error", { message: usage.error }), {
            key: "usage-error",
            size: 12,
            color: "status-danger",
          }),
        );
      } else if (state.scope !== "all" && !sessionID) {
        children.push(
          ui.text(t("scope.needsSession"), { key: "needs-session", size: 12, color: "text-weak" }),
        );
      } else if (!usage.loading) {
        children.push(
          ui.row({ key: "usage-load", align: "center", gap: 8, pad: 20 }, [
            ui.loader({ key: "loader", size: 16 }),
            ui.text(
              state.scope === "all" &&
                state.range === "between" &&
                !(validDate(state.from) && validDate(state.to) && state.to >= state.from)
                ? t("range.badDates")
                : t("usage.loading"),
              { key: "txt", size: 12, color: "text-weak" },
            ),
          ]),
        );
      } else {
        children.push(
          ui.row({ key: "usage-loading", align: "center", gap: 8, pad: 20 }, [
            ui.loader({ key: "loader", size: 16 }),
            ui.text(t("usage.loading"), { key: "txt", size: 12, color: "text-weak" }),
          ]),
        );
      }
    } else {
      const viewState = { ...state, providerId: validProvider };
      const mode = state.view === "tokens" ? "tokens" : "cost";
      if (usage.error) {
        children.push(
          ui.text(t("usage.error", { message: usage.error }), {
            key: "usage-error",
            size: 11,
            color: "status-danger",
          }),
        );
      }
      children.push(
        ...renderUsageView(
          view,
          {
            ...env,
            getValues: () => values,
          },
          source,
          viewState,
          mode,
          values,
        ),
      );
      if (usage.loading) {
        children.push(
          ui.row({ key: "reloading", align: "center", gap: 6 }, [
            ui.loader({ key: "loader", size: 12 }),
            ui.text("刷新中…", { key: "txt", size: 11, color: "text-weak" }),
          ]),
        );
      }
    }
  }

  return ui.col(
    { key: "usage-root", w: "full", h: "full", fill: "bg-base", gap: 12, pad: 16, scrollY: true },
    [
      ui.dialogHeader({
        key: "dialog-header",
        title: env.version ? `OpenCode 额度 v${env.version()}` : t("window.title"),
        description: state.view === "limits" ? "各提供商额度与重置时间" : rangeLabel(state),
        closeLabel: t("model.close"),
      }),
      ...children,
    ],
  );
}

module.exports = {
  BREAKDOWNS,
  RANGES,
  SCOPES,
  VIEWS,
  renderUsageDialog,
  usageComputation,
  usageProviders,
  queryForChoice,
  validDate,
  rangeLabel,
};
