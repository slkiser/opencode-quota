"use strict";

const { t } = require("./i18n");

// Quota windows and their compact labels, matching the localized server.
const WINDOWS = {
  rpm: { label: "每分钟", short: "1分钟", lengthMs: 60_000 },
  hour: { label: "每小时", short: "1小时", lengthMs: 3_600_000 },
  five_hour: { label: "5小时", short: "5小时", lengthMs: 18_000_000 },
  session: { label: "会话", short: "会话" },
  day: { label: "每日", short: "1天", lengthMs: 86_400_000 },
  week: { label: "每周", short: "7天", lengthMs: 604_800_000 },
  month: { label: "每月", short: "30天" },
  year: { label: "每年", short: "1年" },
  mcp: { label: "MCP", short: "MCP" },
  code_review: { label: "代码审查", short: "审查" },
};

const PERCENT_WORDS = { left: "可用", remaining: "剩余", bare: "", used: "已用" };

const ON_TRACK_POINTS = 5;
const MIN_ELAPSED_SHARE = 0.1;

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function clampPercent(percent) {
  return clamp(Math.round(percent), 0, 100);
}

function has(object, key) {
  return Boolean(object) && Object.prototype.hasOwnProperty.call(object, key);
}

function setting(values, key, fallback) {
  if (values && has(values, key) && values[key] !== undefined) return values[key];
  return fallback;
}

/* ---------- errors ---------- */

const ERROR_TEXT = {
  not_configured: "未配置",
  login_expired: "请重新登录",
  no_plan: "无有效套餐",
  rate_limited: "请求过于频繁",
  timeout: "请求超时",
  network: "网络错误",
  provider_error: "提供商错误",
  bad_response: "响应异常",
  no_data: "未返回数据",
  local_tool: "本地工具",
  internal: "无法读取",
};

function formatWait(ms) {
  const minutes = Math.max(1, Math.ceil(ms / 60_000));
  return minutes < 60 ? `${minutes}分钟` : `${Math.ceil(minutes / 60)}小时`;
}

function errorText(error, providerLabel) {
  if (!error) return "";
  if (typeof error === "string") return error;
  const code = error.code;
  switch (code) {
    case "not_configured":
      return "未配置";
    case "login_expired":
      return "请重新登录";
    case "no_plan":
      return "无有效套餐";
    case "rate_limited":
      return error.retryAtMs && error.retryAtMs > Date.now()
        ? `请求过于频繁，${formatWait(error.retryAtMs - Date.now())}后重试`
        : "请求过于频繁";
    case "timeout":
      return "请求超时";
    case "network":
      return providerLabel ? `无法连接 ${providerLabel}` : "网络错误";
    case "provider_error":
      return error.status === undefined ? "提供商错误" : `提供商错误 ${error.status}`;
    case "bad_response":
      return "响应异常";
    case "no_data":
      return "未返回数据";
    case "local_tool":
      return `${error.tool || "本地工具"}${error.missing ? "未找到" : "执行失败"}`;
    case "internal":
      return "无法读取";
    default:
      return ERROR_TEXT[code] || "额度刷新失败";
  }
}

/* ---------- numbers, money, tokens ---------- */

function formatUsd(usd) {
  const value = Number(usd);
  if (!Number.isFinite(value)) return "$0.00";
  if (value > 0 && value < 0.005) return "<$0.01";
  const sign = value < 0 ? "-" : "";
  const [integer = "0", cents = "00"] = Math.abs(value).toFixed(2).split(".");
  return `${sign}$${groupDigits(integer)}.${cents}`;
}

function compactTokens(whole) {
  const abs = Math.abs(whole);
  const units = [
    [1e12, "T"],
    [1e9, "B"],
    [1e6, "M"],
    [1e3, "K"],
  ];
  for (const [divisor, suffix] of units) {
    if (abs < divisor) continue;
    const scaled = whole / divisor;
    const magnitude = Math.floor(Math.log10(Math.abs(scaled)));
    const decimals = Math.max(0, 2 - magnitude);
    return `${scaled.toFixed(decimals)}${suffix}`;
  }
  return String(whole);
}

function formatTokens(count) {
  const value = Number(count);
  if (!Number.isFinite(value)) return "0";
  const whole = Math.round(value);
  return whole < 1000 ? String(whole) : compactTokens(whole);
}

function formatCount(count) {
  const value = Number(count);
  if (!Number.isFinite(value)) return "0";
  return groupDigits(String(Math.round(value)));
}

function formatShare(share) {
  const value = Number(share);
  if (!Number.isFinite(value) || value <= 0) return "0%";
  const text = (value * 100).toFixed(1);
  return text === "0.0" ? "<0.1%" : `${text}%`;
}

function groupDigits(integer) {
  return String(integer).replace(/\B(?=(\d{3})+(?!\d))/gu, ",");
}

function formatNumber(decimal) {
  const value = Number(decimal);
  if (!Number.isFinite(value)) return String(decimal);
  const sign = value < 0 ? "-" : "";
  const [integer = "0", fraction = ""] = Math.abs(value)
    .toFixed(2)
    .replace(/\.?0+$/u, "")
    .split(".");
  return `${sign}${groupDigits(integer || "0")}${fraction ? `.${fraction}` : ""}`;
}

function pad2(value) {
  return String(value).padStart(2, "0");
}

function clockText(ms) {
  const d = new Date(Number(ms));
  if (!Number.isFinite(d.getTime())) return "";
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

const COUNT_UNIT_WORDS = {
  request: "次请求",
  credit: "点数",
  interaction: "次交互",
  token: "Token",
};

function formatAmount(amount) {
  if (!amount || amount.decimal === undefined || amount.decimal === null) return "";
  const unit = amount.unit || {};
  if (unit.kind === "currency") {
    const value = Number(amount.decimal);
    const sign = value < 0 ? "-" : "";
    const [integer = "0", cents = "00"] = Math.abs(value).toFixed(2).split(".");
    const money = `${groupDigits(integer)}.${cents}`;
    const code = String(unit.code || "USD").toUpperCase();
    return code === "USD" ? `${sign}$${money}` : `${sign}${money} ${code}`;
  }
  const sign = String(amount.decimal).startsWith("-") ? "-" : "";
  const raw = String(amount.decimal).replace(/^-/u, "");
  const [integer = "0", fraction] = raw.split(".");
  const number = `${sign}${groupDigits(integer)}${fraction ? `.${fraction}` : ""}`;
  if (unit.kind === "custom") return `${number} ${unit.symbol || ""}`.trim();
  if (unit.unit === "unit") return number;
  const word = COUNT_UNIT_WORDS[unit.unit];
  if (word) return `${number} ${word}`;
  return `${number} ${integer === "1" && !fraction ? unit.unit : `${unit.unit || ""}s`}`.trim();
}

function formatPathTime(ms, i18n) {
  if (!ms) return "";
  try {
    return i18n.Date(Number(ms), "time");
  } catch {
    return clockText(ms);
  }
}

function formatDateTime(ms) {
  const d = new Date(Number(ms));
  if (!Number.isFinite(d.getTime())) return "";
  return `${d.getMonth() + 1}月${d.getDate()}日 ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/* ---------- percent and words ---------- */

function percentMode(words) {
  return (words && words.percent) || "left";
}

function percentWord(words) {
  return PERCENT_WORDS[percentMode(words)] ?? PERCENT_WORDS.left;
}

function shownPercent(words, percentRemaining) {
  const left = clampPercent(percentRemaining);
  return percentMode(words) === "used" ? 100 - left : left;
}

function percentValue(words, percentRemaining) {
  return shownPercent(words, percentRemaining);
}

function shownEvenLeft(words, evenLeft) {
  return percentMode(words) === "used" ? 100 - evenLeft : evenLeft;
}

function percentText(words, percentRemaining, withWord = true) {
  const value = shownPercent(words, percentRemaining);
  const word = withWord ? percentWord(words) : "";
  return word ? `${value}% ${word}` : `${value}%`;
}

/* ---------- durations and resets ---------- */

function formatDuration(ms, style, decimals) {
  if (!(ms > 0)) return "现在";
  const minutes = Math.ceil(ms / 60_000);
  if (style === "smart" && minutes >= 720) {
    const hours = Math.round(minutes / 60);
    return hours < 24 ? `${hours}小时` : `${(Math.round(minutes / 144) / 10).toFixed(1)}天`;
  }
  if (style === "decimal") {
    const places = Number.isFinite(decimals) ? decimals : 1;
    return minutes >= 1440
      ? `${(minutes / 1440).toFixed(places)}天`
      : `${(minutes / 60).toFixed(places)}小时`;
  }
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const rest = minutes % 60;
  let parts = [days && `${days}天`, hours && `${hours}小时`, rest && `${rest}分`].filter(Boolean);
  if (style === "short") parts = parts.slice(0, days ? 2 : 1);
  return parts.join(style === "compact" ? "" : " ");
}

function largestUnit(ms) {
  const value = formatDuration(ms, "short", 0);
  return value.split(" ")[0];
}

function durationStyle(times) {
  return times === "percent" ? "short" : times || "smart";
}

/** Reset time for the instant form: local weekday and clock, with month/day when over 6 days away. */
function formatResetClock(iso, nowMs) {
  const ms = Date.parse(iso || "");
  if (!Number.isFinite(ms)) return "";
  const d = new Date(ms);
  const weekdays = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
  const weekday = weekdays[d.getDay()] || "";
  const time = `${weekday}${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  if (ms - nowMs > 6 * 86_400_000) {
    return `${d.getMonth() + 1}月${d.getDate()}日${time}`;
  }
  return time;
}

function formatReset(ms, style = "smart", decimals = 1) {
  const value = formatDuration(ms, durationStyle(style), decimals);
  return value === "现在" ? "现在重置" : `${value}后重置`;
}

function formatResetAt(iso, style = "smart", decimals = 1) {
  const ms = Date.parse(iso || "");
  if (!Number.isFinite(ms)) return "";
  return formatReset(ms - Date.now(), style, decimals);
}

function checkedAgoText(okAtMs, nowMs) {
  if (okAtMs === undefined || okAtMs === null) return undefined;
  const minutes = Math.floor((nowMs - okAtMs) / 60_000);
  if (minutes < 1) return "刚刚检查";
  if (minutes < 60) return `${minutes} 分钟前检查`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)} 小时前检查`;
  return `${Math.floor(minutes / 1440)} 天前检查`;
}

/* ---------- pace ---------- */

function windowSpan(row) {
  const endMs = Date.parse(row.resetsAt || "");
  if (!Number.isFinite(endMs)) return undefined;
  const ownStartMs = Date.parse(row.windowStartedAt || "");
  const lengthMs = row.window && WINDOWS[row.window] ? WINDOWS[row.window].lengthMs : undefined;
  const startMs = Number.isFinite(ownStartMs) ? ownStartMs : endMs - (lengthMs ?? Number.NaN);
  return startMs < endMs ? { startMs, endMs } : undefined;
}

function paceOf(row, nowMs) {
  const span = windowSpan(row);
  if (typeof row.percentRemaining !== "number" || !span) return undefined;
  if (nowMs < span.startMs || nowMs >= span.endMs) return undefined;
  const lengthMs = span.endMs - span.startMs;
  const elapsedMs = nowMs - span.startMs;
  const evenLeft = ((span.endMs - nowMs) / lengthMs) * 100;
  const left = clamp(row.percentRemaining, 0, 100);
  if (left > evenLeft + ON_TRACK_POINTS) return { evenLeft, kind: "spare" };
  if (left >= evenLeft - ON_TRACK_POINTS) return { evenLeft, kind: "on_track" };
  if (elapsedMs < lengthMs * MIN_ELAPSED_SHARE) return { evenLeft, kind: "fast", early: true };
  if (left === 0) return { evenLeft, kind: "fast" };
  const runsOutInMs = (left / (100 - left)) * elapsedMs;
  return { evenLeft, kind: "fast", runsOutInMs };
}

function paceWords(pace, times, words) {
  if (!pace) return "";
  if (pace.kind === "spare") return "余量充足";
  if (pace.kind === "on_track") return "进度正常";
  if (pace.runsOutInMs === undefined) return "消耗快于补充";
  return `${formatDuration(pace.runsOutInMs, durationStyle(times), words.resetDecimals ?? 1)}后耗尽`;
}

function levelOf(percentRemaining, thresholds) {
  const left = clampPercent(percentRemaining);
  if (left < thresholds.lowBelow) return "low";
  return left < thresholds.warningBelow ? "warning" : "good";
}

function paceLevel(pace, percentRemaining) {
  if (!pace) return undefined;
  if (pace.kind === "spare") return "good";
  if (pace.kind === "on_track") {
    return clampPercent(percentRemaining) >= pace.evenLeft ? "good" : "warning";
  }
  return pace.early ? undefined : "low";
}

function levelFor(values, percentRemaining, pace) {
  const lowBelow = Number(setting(values, "colors.lowBelow", 20));
  const warningBelow = Math.max(lowBelow, Number(setting(values, "colors.warningBelow", 50)));
  const byPace = setting(values, "colors.levelBy", "left") === "pace";
  if (byPace && pace) {
    const fromPace = paceLevel(pace, percentRemaining);
    if (fromPace) return fromPace;
  }
  return levelOf(percentRemaining, { lowBelow, warningBelow });
}

/* ---------- row values and facts ---------- */

const SHARE_MARK = "/";

function rowValueText(row, words) {
  if (typeof row.percentRemaining === "number")
    return percentText(words, row.percentRemaining, true);
  if (row.amount) {
    const amount = formatAmount(row.amount);
    if (row.type === "balance") return `${amount} 可用`;
    return row.type === "usage" ? `${amount} 已用` : amount;
  }
  if (row.remaining) return `${formatAmount(row.remaining)} 可用`;
  if (row.used && row.limit) return `${formatAmount(row.used)}/${formatAmount(row.limit)}`;
  if (row.used) return `${formatAmount(row.used)} 已用`;
  if (typeof row.text === "string" && row.text) return row.text;
  if (typeof row.flag === "boolean") return row.flag ? "已启用" : "已禁用";
  return "—";
}

function visibleRow(row, names) {
  const name =
    names && typeof names[row.id] === "string" && names[row.id].trim()
      ? names[row.id].trim()
      : undefined;
  return { row, label: name ?? row.label, named: name !== undefined };
}

function ordered(items, idOf, order) {
  const list = Array.isArray(order) ? order : [];
  const rank = new Map(list.map((id, index) => [id, index]));
  return items
    .map((item, index) => ({
      item,
      index,
      rank: rank.has(idOf(item)) ? rank.get(idOf(item)) : list.length + index,
    }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map(({ item }) => item);
}

function groupsOf(provider, rows, hadRows) {
  const accounts = [...new Set(provider.rows.map((row) => row.account))];
  if (accounts.length === 0) accounts.push(undefined);
  const several = accounts.length > 1;
  const unchecked = provider.checkedAtMs === undefined && provider.rows.length === 0;
  const group = (account, own) => ({
    id:
      several && account !== undefined
        ? `${provider.providerId} (${account})`
        : provider.providerId,
    providerId: provider.providerId,
    title: account ? `${provider.label} (${account})` : provider.label,
    name: provider.label,
    ...(account === undefined ? {} : { account }),
    rows: own,
    unchecked,
  });
  const groups = accounts
    .map((account) =>
      group(
        account,
        rows.filter((item) => item.row.account === account),
      ),
    )
    .filter((item) => !hadRows || item.rows.length > 0);
  if (!provider.error) return groups;
  const [first = group(several ? undefined : accounts[0], []), ...rest] = groups;
  return [{ ...first, error: provider.error }, ...rest];
}

function visibleGroups(snapshot, values, surface, words) {
  if (!snapshot || !Array.isArray(snapshot.providers)) return [];
  const hidden = new Set(setting(values, `${surface}.hidden`, []) || []);
  const names = setting(values, `${surface === "toast" ? "toast" : "sidebar"}.names`, {}) || {};
  const providerOrder = setting(values, `${surface}.providerOrder`, []) || [];
  const rowOrder = setting(values, `${surface}.rowOrder`, {}) || {};
  const currentModel =
    words && words.onlyCurrentModel ? snapshot.currentModelProviderIds : undefined;
  const rowPrefixes =
    words && words.onlyCurrentModel ? snapshot.currentModelRowPrefixes : undefined;
  const providers = ordered(
    snapshot.providers,
    (provider) => provider.providerId,
    providerOrder,
  ).filter(
    (provider) =>
      !hidden.has(provider.providerId) &&
      (currentModel === undefined || currentModel.includes(provider.providerId)),
  );
  return providers.flatMap((provider) => {
    const prefixes = rowPrefixes && rowPrefixes[provider.providerId];
    const order = (rowOrder && rowOrder[provider.providerId]) || [];
    const rows = ordered(provider.rows || [], (row) => row.id, order)
      .filter((row) => !hidden.has(row.id))
      .filter(
        (row) => prefixes === undefined || prefixes.some((prefix) => row.id.startsWith(prefix)),
      )
      .filter((row) => !words || words.detail === "detailed" || row.prominence === "primary")
      .map((row) => visibleRow(row, names));
    return groupsOf(provider, rows, (provider.rows || []).length > 0);
  });
}

function compactName(group) {
  return group.name;
}

function windowFor(windows, group) {
  const list = windows || {};
  const all = list["*"];
  const hasAll = group.rows.some(
    ({ row }) => row.percentRemaining !== undefined && row.window === all,
  );
  return list[group.providerId] ?? (all !== undefined && hasAll ? all : "lowest");
}

function pickRow(group, choice = "lowest") {
  const withPercent = group.rows.filter((item) => typeof item.row.percentRemaining === "number");
  const preferred = withPercent.find((item) => choice !== "lowest" && item.row.window === choice);
  if (preferred) return preferred;
  const primary = withPercent.filter((item) => item.row.prominence === "primary");
  const candidates = primary.length ? primary : withPercent;
  const lowest = [...candidates].sort((a, b) => a.row.percentRemaining - b.row.percentRemaining)[0];
  return lowest || group.rows[0];
}

function shortName(group, item, place, words) {
  if (place.names === "label" || !item.row.window) return item.label;
  const info = WINDOWS[item.row.window];
  if (!info) return item.label;
  if (words && words.rowNames === "full") return item.label;
  if (item.named) return item.label;
  if (item.row.id.startsWith("google-agy-acp.gemini.")) return `Gem ${info.short}`;
  if (item.row.id.startsWith("google-agy-acp.claude_gpt.")) return `C/G ${info.short}`;
  const shared = group.rows.some(
    (other) =>
      other !== item &&
      other.row.window &&
      WINDOWS[other.row.window] &&
      WINDOWS[other.row.window].short === info.short,
  );
  return shared ? item.label : info.short;
}

function timeShare(pace, words) {
  const share = percentMode(words) === "used" ? 100 - pace.evenLeft : pace.evenLeft;
  return `${SHARE_MARK}${Math.round(share)}%`;
}

function rowFacts(item, group, place) {
  const { row } = item;
  const { words, nowMs } = place;
  const name = shortName(group, item, place, words);
  const percent = row.percentRemaining;
  if (typeof percent !== "number") {
    return {
      id: row.id,
      name,
      value: rowValueText(row, words),
      reset: "",
      shortReset: "",
    };
  }
  const times = place.times ?? (words.reset || "smart");
  const withWord =
    place.percent === "words" || (place.percent === "usedWord" && percentMode(words) === "used");
  const resetMs = Date.parse(row.resetsAt || "");
  const resetIn = (style) =>
    Number.isFinite(resetMs)
      ? formatDuration(resetMs - nowMs, style, words.resetDecimals ?? 1)
      : "";
  const pace = paceOf(row, nowMs);
  const percentStyleTime = Number.isFinite(resetMs) ? largestUnit(resetMs - nowMs) : "";
  const reset =
    times !== "percent"
      ? resetIn(durationStyle(times))
      : pace
        ? `${timeShare(pace, words)} ${percentStyleTime}`
        : percentStyleTime;
  const level = levelFor(place.values, percent, pace);
  const shownPace = showsPace(pace, place.pace);
  return {
    id: row.id,
    name,
    percent,
    ...(pace ? { paceLevel: paceLevel(pace, percent) } : {}),
    value:
      place.percent === "number"
        ? percentText(words, percent, false)
        : percentText(words, percent, withWord),
    reset,
    shortReset: resetIn("short"),
    ...(place.evenUse && pace ? { evenLeft: pace.evenLeft } : {}),
    ...(shownPace
      ? { pace: { words: paceWords(pace, times, words), fast: pace.kind === "fast" } }
      : {}),
    level,
    rawPercent: percent,
    resetMs: Number.isFinite(resetMs) ? resetMs : undefined,
  };
}

function showsPace(pace, shown) {
  if (!pace || !shown) return false;
  if (shown === "all") return true;
  if (shown === "fast") return pace.kind === "fast";
  return shown === "runsOut" && pace.runsOutInMs !== undefined;
}

function errorWords(group) {
  const error = group.error;
  if (!error) return undefined;
  return errorText(error, group.name);
}

function sessionTokensText(tokens) {
  if (!tokens) return "";
  const cached = tokens.cachedInput > 0 ? ` (${formatTokens(tokens.cachedInput)})` : "";
  return `${formatTokens(tokens.input)}${cached} 输入 · ${formatTokens(tokens.output)} 输出`;
}

function lowCacheText(tokens) {
  if (!tokens || !Array.isArray(tokens.models)) return undefined;
  let worst;
  for (const model of tokens.models) {
    const allInput = (model.input || 0) + (model.cacheRead || 0) + (model.cacheWrite || 0);
    if (allInput <= 0 || (model.cacheRead || 0) + (model.cacheWrite || 0) <= 0) continue;
    const share = (model.cacheRead || 0) / allInput;
    const low = allInput >= 200_000 && share < 0.5;
    if (!low) continue;
    if (!worst || share < worst.share) {
      worst = { modelID: model.modelID, share, text: `${Math.floor(share * 100)}%` };
    }
  }
  return worst ? `⚠ 缓存命中偏低：${worst.text}（${worst.modelID}）` : undefined;
}

function providerCounts(groups) {
  const providers = new Set(groups.map((group) => group.providerId)).size;
  const errors = new Set(groups.filter((group) => group.error).map((group) => group.providerId))
    .size;
  return { providers, errors };
}

/** Pick one row per provider group for a one-line surface. */
function pickedGroups(snapshot, values, surface, words, nowMs, place = {}) {
  const paceShown =
    "pace" in place
      ? place.pace
      : setting(values, `${surface}.runsOut`, false)
        ? "runsOut"
        : undefined;
  const basePlace = {
    words,
    nowMs,
    values,
    names: "words",
    percent: place.percent ?? "usedWord",
    evenUse: setting(values, "layout.evenUse", true),
    pace: paceShown,
  };
  let shown = visibleGroups(snapshot, values, surface, words);
  const windows = setting(values, `${surface}.window`, {}) || {};
  if (surface === "statusLine") shown = statusGroups(shown, windows);
  return shown.map((group) => {
    const picked = pickRow(group, windowFor(windows, group));
    return {
      id: group.id,
      providerId: group.providerId,
      name: group.name,
      title: group.title,
      account: group.account,
      error: errorWords(group, nowMs),
      unchecked: group.unchecked,
      row: picked ? rowFacts(picked, group, basePlace) : undefined,
    };
  });
}

function statusGroups(groups, windows) {
  return groups.flatMap((group) => {
    const credits = group.rows.find(({ row }) => row.id === "openai.codex_credits");
    if (!credits) return [group];
    const creditGroup = {
      ...group,
      id: `${group.id}.codex_credits`,
      name: credits.label,
      title: group.account ? `${credits.label} (${group.account})` : credits.label,
      rows: [credits],
    };
    if (group.error) creditGroup.error = group.error;
    if (pickRow(group, windowFor(windows, group)) === credits) return [creditGroup];
    return [group, creditGroup];
  });
}

function pickedText(group, unchecked, withName = false) {
  const row = group.row;
  const name =
    withName && row && typeof row.percent === "number" ? `${group.title} ${row.name}` : group.title;
  if (!row || typeof row.percent !== "number") {
    const state = group.error || (group.unchecked ? unchecked : row && row.value);
    return state ? `${name} ${state}` : name;
  }
  const pace = row.pace ? ` (${row.pace.words})` : "";
  return `${name} ${row.value}${pace}`;
}

function currentModelPick(snapshot, values, words, nowMs) {
  const current = snapshot && snapshot.currentModelProviderIds;
  if (!current || current.length === 0) return undefined;
  const list = pickedGroups(snapshot, values, "statusLine", words, nowMs, {
    percent: "words",
    pace: "all",
  });
  return list.find((group) => current.includes(group.providerId));
}

function toneForLevel(level) {
  if (level === "low") return "danger";
  if (level === "warning") return "warning";
  if (level === "good") return "success";
  return undefined;
}

function toneColor(tone, fallback) {
  if (tone === "danger") return "status-danger";
  if (tone === "warning") return "status-warning";
  if (tone === "success") return "status-success";
  return fallback || "text-base";
}

function levelFill(level) {
  return toneColor(toneForLevel(level), "accent");
}

function wrapRpc(res) {
  if (!res || !res.ok) {
    const detail = res && (res.error || res.text);
    throw new Error(detail ? String(detail).slice(0, 240) : `请求失败 (${res ? res.status : 0})`);
  }
  let body = res.json;
  if (!body && res.text) {
    try {
      body = JSON.parse(res.text);
    } catch {
      body = null;
    }
  }
  if (!body || typeof body !== "object") throw new Error("服务器响应格式异常");
  return has(body, "output") ? body.output : body;
}

function unwrapRpc(json) {
  if (!json || typeof json !== "object") return null;
  const data = has(json, "output") ? json.output : json;
  if (!data || typeof data !== "object") return null;
  if (data.snapshot && typeof data.snapshot === "object") return data.snapshot;
  if (data.output && typeof data.output === "object" && data.output.snapshot)
    return data.output.snapshot;
  if (data.report && typeof data.report === "object") return data;
  return null;
}

module.exports = {
  WINDOWS,
  checkedAgoText,
  clamp,
  clampPercent,
  compactName,
  currentModelPick,
  durationStyle,
  errorText,
  errorWords,
  formatAmount,
  formatCount,
  formatDateTime,
  formatDuration,
  formatNumber,
  formatPathTime,
  formatReset,
  formatResetAt,
  formatResetClock,
  formatShare,
  formatTokens,
  formatUsd,
  formatWait,
  has,
  largestUnit,
  levelFill,
  levelFor,
  levelOf,
  lowCacheText,
  ordered,
  paceLevel,
  paceOf,
  paceWords,
  paceWordsFor: paceWords,
  percentMode,
  percentText,
  percentValue,
  percentWord,
  pickRow,
  pickedGroups,
  pickedText,
  providerCounts,
  rowFacts,
  rowValueText,
  sessionTokensText,
  setting,
  shortName,
  shownEvenLeft,
  shownPercent,
  statusGroups,
  timeShare,
  toneColor,
  toneForLevel,
  unwrapRpc,
  visibleGroups,
  visibleRow,
  windowFor,
  wrapRpc,
  t,
};
