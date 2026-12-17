// Pure models and formatters shared by the PsychoScript Desktop GUI.
//
// This mirrors the pure parts of `src/view/*`, `src/settings/display.ts` and `src/gui/*-model.ts`
// without Intl, BigInt, optional chaining or other syntax the PsychoScript VM does not promise.
// It must stay free of host imports so it can be unit-tested under Node.

"use strict";

var HOUR_MS = 60 * 60 * 1000;
var DAY_MS = 24 * HOUR_MS;

var WINDOWS = {
  rpm: { label: "Per minute", short: "1m", lengthMs: 60000, resets: false },
  hour: { label: "Hourly", short: "1h", lengthMs: HOUR_MS, resets: true },
  five_hour: { label: "5h", short: "5h", lengthMs: 5 * HOUR_MS, resets: true },
  session: { label: "Session", short: "Sess", resets: false },
  day: { label: "Daily", short: "1d", lengthMs: DAY_MS, resets: true },
  week: { label: "Weekly", short: "7d", lengthMs: 7 * DAY_MS, resets: true },
  month: { label: "Monthly", short: "30d", resets: true },
  year: { label: "Yearly", short: "1y", resets: true },
  mcp: { label: "MCP", short: "MCP", resets: false },
  code_review: { label: "Code review", short: "Rev", resets: false },
};

var ALL_PROVIDERS = "*";
var STRIP_DETAILS = ["full", "bar", "reset", "numbers"];
var LOW_CACHE_MARK = "⚠";

var DEFAULT_WORDS = {
  percent: "left",
  reset: "smart",
  resetDecimals: 1,
  rowNames: "short",
  detail: "summary",
  onlyCurrentModel: false,
  sessionTokens: "current",
};

var ROLE_THEME = {
  good: "green",
  warning: "yellow",
  low: "red",
  empty: "muted",
  title: "text",
  provider: "text",
  account: "muted",
  label: "text",
  percent: "bar",
  reset: "muted",
  value: "muted",
  error: "red",
  statusName: "muted",
  separator: "muted",
  arrows: "accent",
};

// Flat defaults for the settings the Desktop surfaces read. Keys match settings.jsonc.
var DEFAULTS = {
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
  "statusLine.width": 0,
  "statusLine.autoScrollSeconds": 0,
  "statusLine.home": false,
  "toast.show": true,
  "toast.runsOut": true,
  "toast.hidden": [],
  "toast.providerOrder": [],
  "toast.rowOrder": {},
  "toast.names": {},
  "toast.afterReply": "low",
  "toast.afterQuestion": false,
  "toast.afterCompaction": true,
  "toast.whenAllFail": true,
  "toast.resetNotice": "off",
  "toast.layout": "grouped",
  "toast.seconds": 9,
  "toast.sessionTokens": true,
  "colors.good": undefined,
  "colors.warning": undefined,
  "colors.low": undefined,
  "colors.empty": undefined,
  "colors.title": undefined,
  "colors.provider": undefined,
  "colors.account": undefined,
  "colors.label": undefined,
  "colors.percent": undefined,
  "colors.reset": undefined,
  "colors.value": undefined,
  "colors.error": undefined,
  "colors.statusName": undefined,
  "colors.separator": undefined,
  "colors.arrows": undefined,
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

function hasOwn(object, key) {
  return !!object && Object.prototype.hasOwnProperty.call(object, key);
}

function finite(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function cloneDefault(value) {
  if (Array.isArray(value)) return value.slice();
  if (value && typeof value === "object") {
    var out = {};
    for (var key in value) {
      if (hasOwn(value, key)) out[key] = cloneDefault(value[key]);
    }
    return out;
  }
  return value;
}

function readSetting(values, key) {
  if (hasOwn(values, key) && values[key] !== undefined) return values[key];
  return cloneDefault(DEFAULTS[key]);
}

function settingsOf(snapshot) {
  var values =
    snapshot && snapshot.settings && snapshot.settings.values ? snapshot.settings.values : {};
  function get(key) {
    return readSetting(values, key);
  }
  return {
    sidebar: {
      show: get("sidebar.show") !== false,
      sessionTokens: get("sidebar.sessionTokens") !== false,
      runsOut: get("sidebar.runsOut") !== false,
      hidden: get("sidebar.hidden") || [],
      providerOrder: get("sidebar.providerOrder") || [],
      rowOrder: get("sidebar.rowOrder") || {},
      names: get("sidebar.names") || {},
    },
    collapsed: {
      show: get("collapsed.show") !== false,
      runsOut: get("collapsed.runsOut") === true,
      hidden: get("collapsed.hidden") || [],
      providerOrder: get("collapsed.providerOrder") || [],
      rowOrder: get("collapsed.rowOrder") || {},
      window: get("collapsed.window") || {},
    },
    statusLine: {
      show: get("statusLine.show") !== false,
      withSidePanel: get("statusLine.withSidePanel") !== false,
      composerPill: get("statusLine.composerPill") !== false,
      runsOut: get("statusLine.runsOut") === true,
      hidden: get("statusLine.hidden") || [],
      providerOrder: get("statusLine.providerOrder") || [],
      rowOrder: get("statusLine.rowOrder") || {},
      window: get("statusLine.window") || {},
      detail: get("statusLine.detail") || "auto",
      width: get("statusLine.width") || 0,
      autoScrollSeconds: get("statusLine.autoScrollSeconds") || 0,
      home: get("statusLine.home") === true,
    },
    toast: {
      show: get("toast.show") !== false,
      runsOut: get("toast.runsOut") !== false,
      hidden: get("toast.hidden") || [],
      providerOrder: get("toast.providerOrder") || [],
      rowOrder: get("toast.rowOrder") || {},
      names: get("toast.names") || {},
      afterReply: get("toast.afterReply") || "low",
      afterQuestion: get("toast.afterQuestion") === true,
      afterCompaction: get("toast.afterCompaction") !== false,
      whenAllFail: get("toast.whenAllFail") !== false,
      resetNotice: get("toast.resetNotice") || "off",
      layout: get("toast.layout") || "grouped",
      seconds: get("toast.seconds") || 9,
      sessionTokens: get("toast.sessionTokens") !== false,
    },
    colors: {
      good: get("colors.good"),
      warning: get("colors.warning"),
      low: get("colors.low"),
      empty: get("colors.empty"),
      title: get("colors.title"),
      provider: get("colors.provider"),
      account: get("colors.account"),
      label: get("colors.label"),
      percent: get("colors.percent"),
      reset: get("colors.reset"),
      value: get("colors.value"),
      error: get("colors.error"),
      statusName: get("colors.statusName"),
      separator: get("colors.separator"),
      arrows: get("colors.arrows"),
      levelBy: get("colors.levelBy") || "left",
      warningBelow: finite(get("colors.warningBelow")) ? get("colors.warningBelow") : 50,
      lowBelow: finite(get("colors.lowBelow")) ? get("colors.lowBelow") : 20,
    },
    layout: {
      bar: get("layout.bar") || "blocks",
      barWidth: get("layout.barWidth"),
      evenUse: get("layout.evenUse") !== false,
      indent: get("layout.indent"),
      labelWidth: get("layout.labelWidth"),
      providerGap: finite(get("layout.providerGap")) ? get("layout.providerGap") : 1,
      separator: typeof get("layout.separator") === "string" ? get("layout.separator") : " · ",
    },
    words: {
      percent: get("words.percent") || "left",
      reset: get("words.reset") || "smart",
      resetDecimals: finite(get("words.resetDecimals")) ? get("words.resetDecimals") : 1,
      rowNames: get("words.rowNames") || "short",
      detail: get("words.detail") || "summary",
      onlyCurrentModel: get("words.onlyCurrentModel") === true,
      sessionTokens: get("words.sessionTokens") || "current",
    },
    providersOff: get("providers.off") || [],
  };
}

function wordsOf(snapshot, settings) {
  var base = settings ? settings.words : settingsOf(snapshot).words;
  var raw = snapshot && snapshot.words;
  if (!raw || typeof raw !== "object") return base;
  return {
    percent: raw.percent || base.percent,
    reset: raw.reset || base.reset,
    resetDecimals: finite(raw.resetDecimals) ? raw.resetDecimals : base.resetDecimals,
    rowNames: raw.rowNames || base.rowNames,
    detail: raw.detail || base.detail,
    onlyCurrentModel:
      typeof raw.onlyCurrentModel === "boolean" ? raw.onlyCurrentModel : base.onlyCurrentModel,
    sessionTokens: raw.sessionTokens || base.sessionTokens,
  };
}

// --- Formatting -------------------------------------------------------------------------------

function clampPercent(percent) {
  return Math.max(0, Math.min(100, Math.round(percent)));
}

var PERCENT_WORDS = { left: "left", remaining: "remaining", bare: "", used: "used" };

function percentWord(words) {
  return PERCENT_WORDS[words.percent] || "";
}

function shownPercent(words, percentRemaining) {
  var left = clampPercent(percentRemaining);
  return words.percent === "used" ? 100 - left : left;
}

function shownEvenLeft(words, evenLeft) {
  return words.percent === "used" ? 100 - evenLeft : evenLeft;
}

function percentText(words, percentRemaining, withWord) {
  var value = shownPercent(words, percentRemaining);
  var word = withWord ? percentWord(words) : "";
  return word ? value + "% " + word : value + "%";
}

function formatDuration(ms, style, decimals) {
  if (!(ms > 0)) return "now";
  var minutes = Math.ceil(ms / 60000);
  if (style === "smart" && minutes >= 720) {
    var hours = Math.round(minutes / 60);
    return hours < 24 ? hours + "h" : (Math.round(minutes / 144) / 10).toFixed(1) + "d";
  }
  if (style === "decimal") {
    return minutes >= 1440
      ? (minutes / 1440).toFixed(decimals) + "d"
      : (minutes / 60).toFixed(decimals) + "h";
  }
  var days = Math.floor(minutes / 1440);
  var restHours = Math.floor((minutes % 1440) / 60);
  var rest = minutes % 60;
  var parts = [];
  if (days) parts.push(days + "d");
  if (restHours) parts.push(restHours + "h");
  if (rest) parts.push(rest + "m");
  if (style === "short") parts = parts.slice(0, days ? 2 : 1);
  return parts.join(style === "compact" ? "" : " ");
}

function largestUnit(ms) {
  return formatDuration(ms, "short", 0).split(" ")[0];
}

function groupDigits(text) {
  var out = "";
  var count = 0;
  for (var i = text.length - 1; i >= 0; i--) {
    if (count > 0 && count % 3 === 0) out = "," + out;
    out = text[i] + out;
    count++;
  }
  return out;
}

function amountText(amount) {
  var unit = amount.unit || {};
  if (unit.kind === "currency") {
    var value = Number(amount.decimal);
    var sign = value < 0 ? "-" : "";
    var fixed = Math.abs(value).toFixed(2).split(".");
    var money = groupDigits(fixed[0]) + "." + fixed[1];
    return unit.code === "USD" ? sign + "$" + money : sign + money + " " + unit.code;
  }
  var negative = String(amount.decimal).charAt(0) === "-";
  var raw = negative ? String(amount.decimal).slice(1) : String(amount.decimal);
  var bits = raw.split(".");
  var integer = bits[0] || "0";
  var fraction = bits[1] || "";
  var number = (negative ? "-" : "") + groupDigits(integer) + (fraction ? "." + fraction : "");
  if (unit.kind === "custom") return number + " " + (unit.symbol || "");
  if (unit.unit === "unit") return number;
  var plural = integer === "1" && !fraction ? unit.unit || "" : (unit.unit || "") + "s";
  return number + " " + plural;
}

function codexCreditText(decimal) {
  var raw = String(decimal || "0");
  var bits = raw.split(".");
  var whole = bits[0] || "0";
  var fraction = bits[1] || "";
  var digits = (fraction.slice(0, 2) + "00").slice(0, 2);
  if ((fraction.charAt(2) || "0") >= "5") {
    var carry = 1;
    var chars = digits.split("");
    for (var i = chars.length - 1; i >= 0 && carry; i--) {
      var next = Number(chars[i]) + carry;
      if (next >= 10) {
        chars[i] = "0";
      } else {
        chars[i] = String(next);
        carry = 0;
      }
    }
    digits = chars.join("");
    if (carry) whole = String(Number(whole) + 1);
  }
  var nonzero = false;
  for (var j = 0; j < fraction.length; j++) {
    if (fraction.charAt(j) >= "1" && fraction.charAt(j) <= "9") nonzero = true;
  }
  if (whole === "0" && digits === "00" && nonzero) return "<0.01";
  return groupDigits(whole) + "." + digits;
}

function rowValueText(row, codexCredits) {
  if (!row) return "";
  if (row.text !== undefined) return String(row.text);
  if (row.amount) {
    if (
      row.id === "openai.codex_credits" &&
      row.type === "balance" &&
      row.amount.unit &&
      row.amount.unit.kind === "count" &&
      row.amount.unit.unit === "credit"
    ) {
      var amount = codexCreditText(row.amount.decimal);
      if (codexCredits === "compact") return amount;
      return amount + " " + (amount === "1.00" ? "credit" : "credits") + " left";
    }
    var amountValue = amountText(row.amount);
    if (row.type === "balance") return amountValue + " left";
    return row.type === "usage" ? amountValue + " used" : amountValue;
  }
  if (row.remaining) return amountText(row.remaining) + " left";
  if (row.used && row.limit) return amountText(row.used) + "/" + amountText(row.limit);
  if (row.used) return amountText(row.used) + " used";
  if (row.flag !== undefined) return row.flag ? "Enabled" : "Disabled";
  return "";
}

function sessionTokensText(tokens) {
  var cached = tokens.cachedInput > 0 ? " (" + formatTokens(tokens.cachedInput) + ")" : "";
  return formatTokens(tokens.input) + cached + " in · " + formatTokens(tokens.output) + " out";
}

function formatUsd(usd) {
  var value = finite(usd) ? usd : 0;
  var sign = value < 0 ? "-" : "";
  var fixed = Math.abs(value).toFixed(2);
  if (value > 0 && fixed === "0.00") return "<$0.01";
  var bits = fixed.split(".");
  return sign + "$" + groupDigits(bits[0]) + "." + bits[1];
}

function formatTokens(count) {
  var whole = Math.round(finite(count) ? count : 0);
  if (whole < 1000) return String(whole);
  var units = ["K", "M", "B", "T", "Q"];
  var value = whole;
  var unit = -1;
  while (value >= 1000 && unit < units.length - 1) {
    value = value / 1000;
    unit++;
  }
  var text = value.toPrecision(3);
  if (Number(text) >= 1000 && unit < units.length - 1) {
    value = value / 1000;
    unit++;
    text = value.toPrecision(3);
  }
  if (text.indexOf("e") >= 0) text = String(Math.round(value));
  return text + units[unit];
}

function formatCount(count) {
  return groupDigits(String(Math.round(finite(count) ? count : 0)));
}

function formatShare(share) {
  if (share === 0) return "0%";
  var text = (share * 100).toFixed(1);
  return share > 0 && text === "0.0" ? "<0.1%" : text + "%";
}

function cacheHit(tokens) {
  if (!tokens) return undefined;
  var input = tokens.input || 0;
  var cacheRead = tokens.cacheRead || 0;
  var cacheWrite = tokens.cacheWrite || 0;
  var allInput = input + cacheRead + cacheWrite;
  if (allInput <= 0 || cacheRead + cacheWrite <= 0) return undefined;
  var share = cacheRead / allInput;
  var judged = allInput >= 200000;
  return {
    share: share,
    text: Math.floor((cacheRead * 100) / allInput) + "%",
    judged: judged,
    low: judged && share < 0.5,
  };
}

function lowCacheLineText(models, width) {
  var worst;
  for (var i = 0; i < models.length; i++) {
    var hit = cacheHit(models[i]);
    if (!hit || !hit.low) continue;
    if (!worst || hit.share < worst.hit.share) worst = { modelID: models[i].modelID, hit: hit };
  }
  if (!worst) return undefined;
  var start = LOW_CACHE_MARK + " low cache: " + worst.hit.text;
  var room = width - start.length - 3;
  if (room < 2) return start;
  var name = worst.modelID;
  if (name.length > room) name = name.slice(0, Math.max(1, room - 1)) + "…";
  return start + " (" + name + ")";
}

function checkedAgoText(okAtMs, nowMs) {
  if (okAtMs === undefined) return undefined;
  var minutes = Math.floor((nowMs - okAtMs) / 60000);
  if (minutes < 1) return "checked just now";
  if (minutes < 60) return "checked " + minutes + " min ago";
  if (minutes < 1440) return "checked " + Math.floor(minutes / 60) + " h ago";
  return "checked " + Math.floor(minutes / 1440) + " d ago";
}

function formatWait(ms) {
  var minutes = Math.max(1, Math.ceil(ms / 60000));
  return minutes < 60 ? minutes + "m" : Math.ceil(minutes / 60) + "h";
}

function describeError(error, providerLabel, nowMs) {
  var code = error && error.code;
  if (code === "not_configured") return "Not set up";
  if (code === "login_expired") return "Sign in again";
  if (code === "no_plan") return "No active plan";
  if (code === "rate_limited") {
    if (error.retryAtMs !== undefined && error.retryAtMs > nowMs) {
      return "Rate limited, retry in " + formatWait(error.retryAtMs - nowMs);
    }
    return "Rate limited";
  }
  if (code === "timeout") return "Timed out";
  if (code === "network") return "Can't reach " + providerLabel;
  if (code === "provider_error") {
    return error.status === undefined ? "Provider error" : "Provider error " + error.status;
  }
  if (code === "bad_response") return "Unexpected reply";
  if (code === "no_data") return "Nothing reported";
  if (code === "local_tool") {
    return (error.tool || "Local tool") + " " + (error.missing ? "not found" : "failed");
  }
  return "Couldn't read";
}

function errorWords(group, nowMs) {
  if (group.name === "Claude API" && group.error && group.error.code === "not_configured") {
    return "Set ANTHROPIC_CONSOLE_ORGANIZATION";
  }
  return group.error ? describeError(group.error, group.name, nowMs) : undefined;
}

function retainedStatusBalance(row, error) {
  if (!row || !error) return undefined;
  if (row.id !== "openai.codex_credits" && row.id !== "anthropic-api.balance") return undefined;
  return row.value + " (" + error + ")";
}

// --- Levels, pace and row facts ---------------------------------------------------------------

function levelOf(percentRemaining, thresholds) {
  var left = clampPercent(percentRemaining);
  if (left < thresholds.lowBelow) return "low";
  return left < thresholds.warningBelow ? "warning" : "good";
}

function paceLevel(pace, percentRemaining) {
  if (pace.kind === "spare") return "good";
  if (pace.kind === "on_track") {
    return clampPercent(percentRemaining) >= pace.evenLeft ? "good" : "warning";
  }
  return pace.early ? undefined : "low";
}

function barLevel(colors, percentRemaining, rowPaceLevel) {
  if (colors.levelBy === "pace" && rowPaceLevel) return rowPaceLevel;
  return levelOf(percentRemaining, colors);
}

function windowSpan(row) {
  var endMs = Date.parse(row.resetsAt || "");
  if (!finite(endMs)) return undefined;
  var ownStartMs = Date.parse(row.windowStartedAt || "");
  var info = row.window ? WINDOWS[row.window] : undefined;
  var lengthMs = info && info.lengthMs !== undefined ? info.lengthMs : undefined;
  var startMs = finite(ownStartMs) ? ownStartMs : endMs - (lengthMs === undefined ? NaN : lengthMs);
  return startMs < endMs ? { startMs: startMs, endMs: endMs } : undefined;
}

function paceOf(row, nowMs) {
  var span = windowSpan(row);
  if (row.percentRemaining === undefined || !span) return undefined;
  if (nowMs < span.startMs || nowMs >= span.endMs) return undefined;
  var lengthMs = span.endMs - span.startMs;
  var elapsedMs = nowMs - span.startMs;
  var evenLeft = ((span.endMs - nowMs) / lengthMs) * 100;
  var left = Math.max(0, Math.min(100, row.percentRemaining));
  if (left > evenLeft + 5) return { evenLeft: evenLeft, kind: "spare" };
  if (left >= evenLeft - 5) return { evenLeft: evenLeft, kind: "on_track" };
  if (elapsedMs < lengthMs * 0.1) return { evenLeft: evenLeft, kind: "fast", early: true };
  if (left === 0) return { evenLeft: evenLeft, kind: "fast" };
  return {
    evenLeft: evenLeft,
    kind: "fast",
    runsOutInMs: (left / (100 - left)) * elapsedMs,
  };
}

function nameOf(item, group, place) {
  var row = item.row;
  if (place.names === "label" || !row.window) return item.label;
  var info = WINDOWS[row.window];
  var short = info ? info.short : row.window;
  if (place.words.rowNames === "full" || item.named) return item.label;
  if (row.id.indexOf("google-agy-acp.gemini.") === 0) return "Gem " + short;
  if (row.id.indexOf("google-agy-acp.claude_gpt.") === 0) return "C/G " + short;
  for (var i = 0; i < group.rows.length; i++) {
    var other = group.rows[i];
    if (other === item || !other.row.window) continue;
    var otherInfo = WINDOWS[other.row.window];
    if (otherInfo && otherInfo.short === short) return item.label;
  }
  return short;
}

function paceWords(pace, times, words) {
  if (pace.kind === "spare") return "plenty to spare";
  if (pace.kind === "on_track") return "on track";
  if (pace.runsOutInMs === undefined) return "faster than it refills";
  return "runs out in " + formatDuration(pace.runsOutInMs, times, words.resetDecimals);
}

function showsPace(pace, shown) {
  if (shown === "all") return true;
  if (shown === "fast") return pace.kind === "fast";
  return shown === "runsOut" && pace.runsOutInMs !== undefined;
}

function rowFacts(item, group, place) {
  var row = item.row;
  var words = place.words || DEFAULT_WORDS;
  var nowMs = place.nowMs || 0;
  var budget;
  if (row.id === "opencode.monthly" && row.type === "budget" && row.used && row.limit) {
    var limitText = amountText(row.limit);
    if (limitText.slice(-3) === ".00") limitText = limitText.slice(0, -3);
    budget = amountText(row.used) + " / " + limitText;
  }
  var name = budget && !item.named ? "Budget" : nameOf(item, group, place);
  var percent = budget && place.names === "words" ? undefined : row.percentRemaining;
  if (percent === undefined) {
    return {
      id: row.id,
      name: name,
      value: budget !== undefined ? budget : rowValueText(row, place.codexCredits),
      reset: "",
      shortReset: "",
    };
  }
  var withWord =
    place.percent === "words" || (place.percent === "usedWord" && words.percent === "used");
  var times = place.times || words.reset;
  var resetMs = Date.parse(row.resetsAt || "");
  function resetIn(style) {
    return finite(resetMs) ? formatDuration(resetMs - nowMs, style, words.resetDecimals) : "";
  }
  var pace = paceOf(row, nowMs);
  var percentStyleTime = finite(resetMs) ? largestUnit(resetMs - nowMs) : "";
  var reset;
  if (times !== "percent") {
    reset = resetIn(times);
  } else if (pace) {
    var share = words.percent === "used" ? 100 - pace.evenLeft : pace.evenLeft;
    reset = "/" + Math.round(share) + "% " + percentStyleTime;
  } else {
    reset = percentStyleTime;
  }
  var level = pace ? paceLevel(pace, percent) : undefined;
  var facts = {
    id: row.id,
    name: name,
    percent: percent,
    value: budget !== undefined ? budget : percentText(words, percent, withWord),
    reset: reset,
    shortReset: resetIn("short"),
  };
  if (level) facts.paceLevel = level;
  if (place.evenUse && pace) facts.evenLeft = pace.evenLeft;
  if (pace && showsPace(pace, place.pace)) {
    facts.pace = {
      words: paceWords(pace, times === "percent" ? "short" : times, words),
      fast: pace.kind === "fast",
    };
  }
  return facts;
}

// --- Selection and grouping -------------------------------------------------------------------

function visibleRow(row, names) {
  var name = names ? names[row.id] : undefined;
  return { row: row, label: name === undefined ? row.label : name, named: name !== undefined };
}

function ordered(items, idOf, order) {
  var rank = {};
  for (var i = 0; i < (order || []).length; i++) rank[order[i]] = i;
  var mapped = [];
  for (var j = 0; j < items.length; j++) {
    var id = idOf(items[j]);
    mapped.push({
      item: items[j],
      index: j,
      rank: hasOwn(rank, id) ? rank[id] : order.length + j,
    });
  }
  mapped.sort(function (a, b) {
    return a.rank - b.rank || a.index - b.index;
  });
  var out = [];
  for (var k = 0; k < mapped.length; k++) out.push(mapped[k].item);
  return out;
}

function groupsOf(provider, rows) {
  if (provider.providerId.indexOf("ext-") === 0) {
    var groupsMap = new Map();
    var external = [];
    for (var i = 0; i < rows.length; i++) {
      var item = rows[i];
      var id = item.row.id;
      var prefix = id.slice(0, id.lastIndexOf("."));
      var group = groupsMap.get(prefix);
      if (!group) {
        group = {
          id: prefix,
          providerId: provider.providerId,
          name: provider.label,
          account: item.row.account,
          title: item.row.account ? provider.label + " (" + item.row.account + ")" : provider.label,
          rows: [],
          unchecked: false,
        };
        groupsMap.set(prefix, group);
        external.push(group);
      }
      group.rows.push(item);
    }
    return external;
  }
  var accounts = [];
  var seen = new Set();
  var sourceRows = provider.rows || [];
  for (var j = 0; j < sourceRows.length; j++) {
    var account = sourceRows[j].account;
    if (!seen.has(account)) {
      seen.add(account);
      accounts.push(account);
    }
  }
  if (accounts.length === 0) accounts.push(undefined);
  var several = accounts.length > 1;
  var unchecked = provider.checkedAtMs === undefined && (provider.rows || []).length === 0;
  function buildGroup(accountValue, ownRows) {
    return {
      id:
        several && accountValue !== undefined
          ? provider.providerId + " (" + accountValue + ")"
          : provider.providerId,
      providerId: provider.providerId,
      title: accountValue ? provider.label + " (" + accountValue + ")" : provider.label,
      name: provider.label,
      account: accountValue,
      rows: ownRows,
      unchecked: unchecked,
    };
  }
  var groups = [];
  for (var a = 0; a < accounts.length; a++) {
    var accountValue = accounts[a];
    var own = [];
    for (var b = 0; b < rows.length; b++) {
      if (rows[b].row.account === accountValue) own.push(rows[b]);
    }
    if (!(sourceRows.length > 0 && own.length === 0)) groups.push(buildGroup(accountValue, own));
  }
  if (!provider.error) return groups;
  var first;
  var rest;
  if (groups.length === 0) {
    first = buildGroup(several ? undefined : accounts[0], []);
    rest = [];
  } else {
    first = groups[0];
    rest = groups.slice(1);
  }
  var withError = buildGroup(first.account, first.rows);
  withError.id = first.id;
  withError.error = provider.error;
  withError.title = first.title;
  withError.name = first.name;
  if (first.account === undefined) delete withError.account;
  return [withError].concat(rest);
}

function isCurrentGroup(snapshot, group) {
  var current = snapshot.currentModelProviderIds;
  if (!current || current.indexOf(group.providerId) < 0) return false;
  if (group.providerId.indexOf("ext-") !== 0) return true;
  var prefixes = snapshot.currentModelRowPrefixes
    ? snapshot.currentModelRowPrefixes[group.providerId]
    : undefined;
  if (!prefixes) return false;
  var prefix = group.id + ".";
  for (var i = 0; i < prefixes.length; i++) if (prefixes[i] === prefix) return true;
  return false;
}

function compactName(group) {
  if (group.providerId.indexOf("ext-") === 0) return group.title;
  if (group.providerId === "openai" && group.account) {
    var account = group.account;
    if (
      account.indexOf("Codex CLI") >= 0 &&
      (account.indexOf(" (") >= 0 || account === "Codex CLI")
    ) {
      return group.id.slice(-14) === ".codex_credits" ? group.name + " (Codex CLI)" : "Codex CLI";
    }
  }
  return group.name;
}

function visibleGroups(snapshot, settings, surface, words) {
  var shown = settings[surface];
  var namesSource = surface === "toast" ? settings.toast : settings.sidebar;
  var names = (namesSource && namesSource.names) || {};
  var hidden = new Set(shown.hidden || []);
  var currentModel = words.onlyCurrentModel ? snapshot.currentModelProviderIds : undefined;
  var rowPrefixes = words.onlyCurrentModel ? snapshot.currentModelRowPrefixes : undefined;
  var providers = ordered(
    snapshot.providers || [],
    function (provider) {
      return provider.providerId;
    },
    shown.providerOrder || [],
  );
  var groups = [];
  for (var i = 0; i < providers.length; i++) {
    var provider = providers[i];
    if (hidden.has(provider.providerId)) continue;
    if (currentModel !== undefined && currentModel.indexOf(provider.providerId) < 0) continue;
    var prefixes = rowPrefixes ? rowPrefixes[provider.providerId] : undefined;
    var rowOrder = shown.rowOrder ? shown.rowOrder[provider.providerId] || [] : [];
    var orderedRows = ordered(
      provider.rows || [],
      function (row) {
        return row.id;
      },
      rowOrder,
    );
    var rows = [];
    for (var j = 0; j < orderedRows.length; j++) {
      var row = orderedRows[j];
      if (hidden.has(row.id)) continue;
      if (prefixes !== undefined) {
        var matches = false;
        for (var p = 0; p < prefixes.length; p++) {
          if (row.id.indexOf(prefixes[p]) === 0) {
            matches = true;
            break;
          }
        }
        if (!matches) continue;
      }
      if (words.detail !== "detailed" && row.prominence !== "primary") continue;
      rows.push(visibleRow(row, names));
    }
    var providerGroups = groupsOf(provider, rows);
    for (var g = 0; g < providerGroups.length; g++) groups.push(providerGroups[g]);
  }
  var custom;
  for (var c = 0; c < groups.length; c++) {
    if (groups[c].id === "quota-providers") {
      custom = groups[c];
      break;
    }
  }
  if (custom && custom.account && !custom.error) {
    var name = custom.account.toLowerCase();
    var collision = false;
    for (var o = 0; o < groups.length; o++) {
      var other = groups[o];
      if (other === custom) continue;
      if (other.name.toLowerCase() === name || other.title.toLowerCase() === name) {
        collision = true;
        break;
      }
    }
    if (!collision) {
      custom.name = custom.account;
      custom.title = custom.account;
      delete custom.account;
    }
  }
  return groups;
}

function windowFor(windows, group) {
  var all = windows ? windows[ALL_PROVIDERS] : undefined;
  var hasAll = false;
  for (var i = 0; i < group.rows.length; i++) {
    var row = group.rows[i].row;
    if (row.percentRemaining !== undefined && row.window === all) {
      hasAll = true;
      break;
    }
  }
  if (windows && hasOwn(windows, group.providerId)) return windows[group.providerId];
  return all !== undefined && hasAll ? all : "lowest";
}

function pickRow(group, choice) {
  var selected = choice || "lowest";
  var withPercent = [];
  var i;
  for (i = 0; i < group.rows.length; i++) {
    if (group.rows[i].row.percentRemaining !== undefined) withPercent.push(group.rows[i]);
  }
  var preferred;
  if (selected !== "lowest") {
    for (i = 0; i < withPercent.length; i++) {
      if (withPercent[i].row.window === selected) {
        preferred = withPercent[i];
        break;
      }
    }
  }
  if (preferred) return preferred;
  var primary = [];
  for (i = 0; i < withPercent.length; i++) {
    if (withPercent[i].row.prominence === "primary") primary.push(withPercent[i]);
  }
  var candidates = primary.length > 0 ? primary : withPercent;
  var lowest;
  for (i = 0; i < candidates.length; i++) {
    if (!lowest || candidates[i].row.percentRemaining < lowest.row.percentRemaining) {
      lowest = candidates[i];
    }
  }
  if (lowest) return lowest;
  return group.rows[0];
}

function statusGroups(groups, windows) {
  var out = [];
  for (var i = 0; i < groups.length; i++) {
    var group = groups[i];
    var credits;
    for (var c = 0; c < group.rows.length; c++) {
      if (group.rows[c].row.id === "openai.codex_credits") {
        credits = group.rows[c];
        break;
      }
    }
    if (!credits) {
      out.push(group);
      continue;
    }
    var creditGroup = {
      id: group.id + ".codex_credits",
      providerId: group.providerId,
      name: credits.label,
      title: group.account ? credits.label + " (" + group.account + ")" : credits.label,
      account: group.account,
      rows: [credits],
      unchecked: group.unchecked,
    };
    var providerError;
    for (var e = 0; e < groups.length; e++) {
      if (groups[e].providerId === group.providerId && groups[e].error) {
        providerError = groups[e].error;
        break;
      }
    }
    if (providerError) creditGroup.error = providerError;
    var picked = pickRow(group, windowFor(windows, group));
    if (picked === credits) out.push(creditGroup);
    else {
      out.push(group);
      out.push(creditGroup);
    }
  }
  return out;
}

// --- Surface models ---------------------------------------------------------------------------

function alwaysOnPlace(settings, nowMs, percent, pace) {
  return {
    words: settings.words,
    nowMs: nowMs,
    names: "words",
    percent: percent,
    codexCredits: "compact",
    evenUse: settings.layout.evenUse,
    pace: pace,
  };
}

function surfaceRow(settings, facts) {
  if (facts.percent === undefined) return facts;
  var row = {};
  for (var k in facts) if (hasOwn(facts, k)) row[k] = facts[k];
  row.level = barLevel(settings.colors, facts.percent, facts.paceLevel);
  return row;
}

function surfaceGroup(groups, group, nowMs) {
  var error = errorWords(group, nowMs);
  var accounts = new Set();
  for (var i = 0; i < groups.length; i++) {
    if (groups[i].providerId === group.providerId) accounts.add(groups[i].account);
  }
  var title = accounts.size > 1 ? group.title : compactName(group);
  var out = {
    id: group.id,
    providerId: group.providerId,
    name: group.name,
    title: title,
    unchecked: group.unchecked,
  };
  if (group.account !== undefined) out.account = group.account;
  if (error !== undefined) out.error = error;
  return out;
}

function panelView(snapshot, settings, nowMs) {
  var place = alwaysOnPlace(
    settings,
    nowMs,
    "number",
    settings.sidebar.runsOut ? "runsOut" : undefined,
  );
  var shown = visibleGroups(snapshot, settings, "sidebar", settings.words);
  var surfaceGroups = [];
  for (var i = 0; i < shown.length; i++) {
    var group = shown[i];
    var info = surfaceGroup(shown, group, nowMs);
    var rows = [];
    for (var r = 0; r < group.rows.length; r++) {
      rows.push(surfaceRow(settings, rowFacts(group.rows[r], group, place)));
    }
    info.rows = rows;
    surfaceGroups.push(info);
  }
  var tokens = settings.sidebar.sessionTokens ? snapshot.sessionTokens : undefined;
  if (!tokens) return { groups: surfaceGroups };
  var lowCache = lowCacheLineText(tokens.models || [], 48);
  var view = { groups: surfaceGroups, session: sessionTokensText(tokens) };
  if (lowCache) view.lowCache = lowCache;
  return view;
}

function pickedGroups(snapshot, settings, surface, nowMs, placeOverride) {
  var override = placeOverride || {};
  var pace = hasOwn(override, "pace")
    ? override.pace
    : settings[surface].runsOut
      ? "runsOut"
      : undefined;
  var rowPlace = alwaysOnPlace(settings, nowMs, override.percent || "usedWord", pace);
  var shown = visibleGroups(snapshot, settings, surface, settings.words);
  var groups = surface === "statusLine" ? statusGroups(shown, settings.statusLine.window) : shown;
  var out = [];
  for (var i = 0; i < groups.length; i++) {
    var group = groups[i];
    var info = surfaceGroup(shown, group, nowMs);
    var picked = pickRow(group, windowFor(settings[surface].window, group));
    if (picked) info.row = surfaceRow(settings, rowFacts(picked, group, rowPlace));
    out.push(info);
  }
  return out;
}

function providerCounts(groups) {
  var providers = new Set();
  var errors = new Set();
  for (var i = 0; i < groups.length; i++) {
    providers.add(groups[i].providerId);
    if (groups[i].error) errors.add(groups[i].providerId);
  }
  return { providers: providers.size, errors: errors.size };
}

function currentModelPick(snapshot, settings, nowMs) {
  var current = snapshot.currentModelProviderIds;
  if (!current || current.length === 0) return undefined;
  var groups = pickedGroups(snapshot, settings, "statusLine", nowMs, {
    percent: "words",
    pace: "all",
  });
  for (var i = 0; i < groups.length; i++) {
    if (isCurrentGroup(snapshot, groups[i])) return groups[i];
  }
  return undefined;
}

function pickedText(group, unchecked, withName) {
  var row = group.row;
  var name =
    withName && row && row.percent !== undefined ? group.title + " " + row.name : group.title;
  if (!row || row.percent === undefined) {
    var state =
      retainedStatusBalance(row, group.error) ||
      group.error ||
      (group.unchecked ? unchecked : row ? row.value : undefined);
    return state ? name + " " + state : name;
  }
  var pace = row.pace ? " (" + row.pace.words + ")" : "";
  return name + " " + row.value + pace;
}

function statusStripShows(settings, where) {
  if (where.home) return settings.statusLine.home;
  if (!settings.statusLine.show) return false;
  return settings.statusLine.withSidePanel || !(where.panelOnScreen && settings.sidebar.show);
}

function composerPillShows(settings) {
  return settings.statusLine.show && settings.statusLine.composerPill;
}

function stripLayout(input) {
  var total = input.widths.full.length;
  var room = input.room > 0 ? input.room : Infinity;
  function sum(detail) {
    var widths = input.widths[detail] || [];
    var all = 0;
    for (var i = 0; i < widths.length; i++) all += widths[i];
    return all + Math.max(0, total - 1) * input.separator;
  }
  var detail = input.detail || "auto";
  if (detail === "auto") {
    detail = "numbers";
    for (var d = 0; d < STRIP_DETAILS.length; d++) {
      if (sum(STRIP_DETAILS[d]) <= room) {
        detail = STRIP_DETAILS[d];
        break;
      }
    }
  }
  if (total === 0) return { detail: detail, start: 0, count: 0, hiddenAfter: 0 };
  var start = Math.max(0, Math.min(input.start || 0, total - 1));
  var used = start > 0 ? input.previous : 0;
  var count = 0;
  for (var index = start; index < total; index++) {
    var widthsForDetail = input.widths[detail] || [];
    var width = (widthsForDetail[index] || 0) + (count > 0 ? input.separator : 0);
    var marker = index < total - 1 ? input.next : 0;
    if (used + width + marker > room) break;
    count++;
    used += width;
  }
  count = Math.max(1, count);
  return { detail: detail, start: start, count: count, hiddenAfter: total - start - count };
}

function levelTone(level) {
  if (level === "good") return "success";
  if (level === "warning") return "warning";
  if (level === "low") return "danger";
  return undefined;
}

function groupTone(group) {
  if (group.error !== undefined) return "danger";
  return levelTone(group.row ? group.row.level : undefined);
}

// --- Usage window and limits ----------------------------------------------------------------

function displayOf(snapshot) {
  var settings = settingsOf(snapshot);
  var words = wordsOf(snapshot, settings);
  var lowBelow = settings.colors.lowBelow;
  var warningBelow = Math.max(lowBelow, settings.colors.warningBelow);
  var empty = { hidden: [], providerOrder: [], rowOrder: {} };
  return {
    words: words,
    colors: {
      levelBy: settings.colors.levelBy,
      warningBelow: warningBelow,
      lowBelow: lowBelow,
    },
    evenUse: settings.layout.evenUse,
    rows: {
      sidebar: {
        hidden: settings.sidebar.hidden,
        providerOrder: settings.sidebar.providerOrder,
        rowOrder: settings.sidebar.rowOrder,
        names: settings.sidebar.names,
      },
      collapsed: empty,
      statusLine: empty,
      toast: empty,
    },
  };
}

function limitCards(snapshot, display, nowMs, providerId) {
  var words = display.words;
  var rowSettings = {
    sidebar: {
      hidden: [],
      providerOrder: display.rows.sidebar.providerOrder,
      rowOrder: display.rows.sidebar.rowOrder,
      names: display.rows.sidebar.names,
    },
    collapsed: display.rows.collapsed,
    statusLine: display.rows.statusLine,
    toast: display.rows.toast,
  };
  var place = {
    words: words,
    nowMs: nowMs,
    names: "label",
    percent: "words",
    evenUse: display.evenUse,
    pace: "all",
  };
  if (words.reset === "percent") place.times = "short";
  var groups = visibleGroups(snapshot, rowSettings, "sidebar", words);
  var cards = [];
  for (var i = 0; i < groups.length; i++) {
    var group = groups[i];
    if (providerId !== undefined && group.providerId !== providerId) continue;
    var error = errorWords(group, nowMs);
    var okAtMs;
    var providers = snapshot.providers || [];
    for (var p = 0; p < providers.length; p++) {
      if (providers[p].providerId === group.providerId) {
        okAtMs = providers[p].okAtMs;
        break;
      }
    }
    var checked = checkedAgoText(okAtMs, nowMs);
    var card = {
      id: group.id,
      providerId: group.providerId,
      name: group.name,
      current: isCurrentGroup(snapshot, group),
      rows: [],
    };
    if (group.account !== undefined) card.account = group.account;
    if (error !== undefined) card.error = error;
    if (checked !== undefined) card.checked = checked;
    for (var r = 0; r < group.rows.length; r++) {
      var facts = rowFacts(group.rows[r], group, place);
      if (facts.percent === undefined) {
        card.rows.push(facts);
        continue;
      }
      var row = {};
      for (var k in facts) if (hasOwn(facts, k)) row[k] = facts[k];
      row.level = barLevel(display.colors, facts.percent, facts.paceLevel);
      var resetsAtMs = Date.parse(group.rows[r].row.resetsAt || "");
      if (finite(resetsAtMs)) row.resetsAtMs = resetsAtMs;
      card.rows.push(row);
    }
    cards.push(card);
  }
  return cards;
}

function limitProviders(snapshot) {
  var out = [];
  var providers = snapshot.providers || [];
  for (var i = 0; i < providers.length; i++)
    out.push([providers[i].providerId, providers[i].label]);
  return out;
}

function sessionStrip(snapshot, words) {
  var tokens = snapshot.sessionTokens;
  if (!tokens) return undefined;
  return {
    tree: words.sessionTokens === "tree",
    input: formatTokens(tokens.input),
    cached: formatTokens(tokens.cachedInput),
    output: formatTokens(tokens.output),
  };
}

function wantsResetNotice(display, notice) {
  if (!display.toast.show) return false;
  var setting = display.toast.resetNotice;
  return setting === "all" || (setting === "weekly" && notice.window === "week");
}

function resetMessage(notice, snapshot, display, nowMs) {
  var provider;
  var providers = snapshot.providers || [];
  for (var i = 0; i < providers.length; i++) {
    if (providers[i].providerId === notice.providerId) {
      provider = providers[i];
      break;
    }
  }
  if (!provider) return undefined;
  var row;
  var rows = provider.rows || [];
  for (var r = 0; r < rows.length; r++) {
    if (rows[r].id === notice.rowId && rows[r].account === notice.account) {
      row = rows[r];
      break;
    }
  }
  if (!row) return undefined;
  var clone = {};
  for (var k in row) if (hasOwn(row, k)) clone[k] = row[k];
  clone.percentRemaining = notice.percentRemaining;
  var item = visibleRow(clone, display.toast.names);
  var place = { words: display.words, nowMs: nowMs, names: "label", percent: "words" };
  var facts = rowFacts(item, { rows: [item] }, place);
  var title = notice.account ? provider.label + " (" + notice.account + ")" : provider.label;
  var info = WINDOWS[notice.window];
  var label = info ? info.label : notice.window;
  return (
    label +
    " quota reset: " +
    title +
    " " +
    facts.name +
    " is available again (" +
    facts.value +
    ")."
  );
}

// --- Usage reports ----------------------------------------------------------------------------

var SERIES_COLORS = 6;

function share(part, whole) {
  return whole > 0 ? part / whole : 0;
}

function emptyByType() {
  return { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
}

function sumByType(rows) {
  var sum = emptyByType();
  var types = ["input", "cacheRead", "cacheWrite", "output"];
  for (var i = 0; i < rows.length; i++) {
    for (var t = 0; t < types.length; t++) sum[types[t]] += rows[i][types[t]] || 0;
  }
  return sum;
}

function usageProviderName(providerID, report, snapshot) {
  if (report && report.providerNames && hasOwn(report.providerNames, providerID)) {
    return report.providerNames[providerID];
  }
  if (snapshot && snapshot.providers) {
    for (var i = 0; i < snapshot.providers.length; i++) {
      if (snapshot.providers[i].providerId === providerID) return snapshot.providers[i].label;
    }
  }
  return providerID;
}

function usageProviders(report, snapshot) {
  var out = [];
  var providers = report.providers || [];
  for (var i = 0; i < providers.length; i++) {
    out.push([
      providers[i].providerID,
      usageProviderName(providers[i].providerID, report, snapshot),
    ]);
  }
  return out;
}

function inModeOrder(rows, mode) {
  var list = rows.slice();
  list.sort(function (a, b) {
    if (mode === "cost") {
      if (b.costUsd !== a.costUsd) return b.costUsd - a.costUsd;
      return b.tokens - a.tokens;
    }
    if (b.tokens !== a.tokens) return b.tokens - a.tokens;
    return b.costUsd - a.costUsd;
  });
  return list;
}

function modelKey(model) {
  return model.providerID + "\n" + model.modelID;
}

function breakdownModels(report, mode) {
  var rows = [];
  var models = report.models || [];
  for (var i = 0; i < models.length; i++) if (models[i].tokens > 0) rows.push(models[i]);
  return inModeOrder(rows, mode);
}

function providerColors(report) {
  var map = new Map();
  var providers = report.providers || [];
  for (var i = 0; i < providers.length; i++) {
    map.set(providers[i].providerID, Math.min(i, SERIES_COLORS - 1));
  }
  return map;
}

function modelsOf(report, providerID) {
  var out = [];
  var models = report.models || [];
  for (var i = 0; i < models.length; i++) {
    if (providerID === undefined || models[i].providerID === providerID) out.push(models[i]);
  }
  return out;
}

function dailyValues(report, models, mode) {
  var byDate = new Map();
  for (var i = 0; i < models.length; i++) {
    var days = models[i].days || [];
    for (var d = 0; d < days.length; d++) {
      var value = mode === "cost" ? days[d].costUsd : days[d].tokens;
      byDate.set(days[d].date, (byDate.get(days[d].date) || 0) + value);
    }
  }
  var out = [];
  var reportDays = report.days || [];
  for (var r = 0; r < reportDays.length; r++) out.push(byDate.get(reportDays[r].date) || 0);
  return out;
}

function chartOf(report, models, mode) {
  var colors = providerColors(report);
  var dates = [];
  var reportDays = report.days || [];
  for (var i = 0; i < reportDays.length; i++) dates.push(reportDays[i].date);
  var series = [];
  var providers = report.providers || [];
  for (var p = 0; p < providers.length; p++) {
    var id = providers[p].providerID;
    var matching = [];
    for (var m = 0; m < models.length; m++)
      if (models[m].providerID === id) matching.push(models[m]);
    if (matching.length === 0) continue;
    var color = colors.has(id) ? colors.get(id) : SERIES_COLORS - 1;
    series.push({
      providerID: id,
      name: usageProviderName(id, report, undefined),
      color: color,
      values: dailyValues(report, matching, mode),
    });
  }
  return { dates: dates, series: series };
}

function usageView(report, mode, providerID, snapshot) {
  var models = modelsOf(report, providerID);
  var colors = providerColors(report);
  var tokensByType = sumByType(
    models.map(function (model) {
      return model.tokensByType || emptyByType();
    }),
  );
  var costByType = sumByType(
    models.map(function (model) {
      return model.costByType || emptyByType();
    }),
  );
  var costUsd = 0;
  var processed = 0;
  var unpriced = 0;
  for (var i = 0; i < models.length; i++) {
    costUsd += models[i].costUsd || 0;
    processed += models[i].tokens || 0;
    unpriced += models[i].unpricedTokens || 0;
  }
  var total = mode === "cost" ? costUsd : processed;
  var picked = [];
  var providers = report.providers || [];
  for (var p = 0; p < providers.length; p++) {
    if (providerID === undefined || providers[p].providerID === providerID)
      picked.push(providers[p]);
  }
  var rows = mode === "cost" ? picked : inModeOrder(picked, "tokens");
  var providerLines = [];
  for (var r = 0; r < rows.length; r++) {
    var row = rows[r];
    providerLines.push({
      providerID: row.providerID,
      name: usageProviderName(row.providerID, report, snapshot),
      color: colors.has(row.providerID) ? colors.get(row.providerID) : SERIES_COLORS - 1,
      costUsd: row.costUsd || 0,
      tokens: row.tokens || 0,
      share: share(mode === "cost" ? row.costUsd : row.tokens, total),
      sessions: row.sessions || 0,
      unpricedTokens: row.unpricedTokens || 0,
    });
  }
  var totals = report.totals || { sessions: 0, requests: 0, cacheSavingsUsd: 0 };
  var view = {
    mode: mode,
    total: total,
    costUsd: costUsd,
    sessions: providerID === undefined ? totals.sessions || 0 : rows[0] ? rows[0].sessions || 0 : 0,
    requests: providerID === undefined ? totals.requests || 0 : rows[0] ? rows[0].requests || 0 : 0,
    providers: providerLines,
    tokens: {
      processed: processed,
      cachedInput: tokensByType.cacheRead,
      uncachedInput: tokensByType.input + tokensByType.cacheWrite,
      output: tokensByType.output,
    },
    byType: mode === "cost" ? costByType : tokensByType,
    unpricedShare: share(unpriced, processed),
    chart: chartOf(report, models, mode),
  };
  if (providerID === undefined) view.cacheSavingsUsd = totals.cacheSavingsUsd || 0;
  return view;
}

function modelName(report, model) {
  var count = 0;
  var models = report.models || [];
  for (var i = 0; i < models.length; i++) if (models[i].modelID === model.modelID) count++;
  return count > 1 ? model.providerID + "/" + model.modelID : model.modelID;
}

function breakdownRows(report, mode, by, providerID, snapshot) {
  var view = usageView(report, mode, providerID, snapshot);
  function valueOf(row) {
    return mode === "cost" ? row.costUsd : row.tokens;
  }
  if (by === "model") {
    var colors = providerColors(report);
    var models = breakdownModels(report, mode);
    var out = [];
    for (var i = 0; i < models.length; i++) {
      var model = models[i];
      if (providerID !== undefined && model.providerID !== providerID) continue;
      var cache = cacheHit(model.tokensByType);
      var row = {
        key: modelKey(model),
        name: modelName(report, model),
        color: colors.has(model.providerID) ? colors.get(model.providerID) : SERIES_COLORS - 1,
        value: valueOf(model),
        costUsd: model.costUsd || 0,
        tokens: model.tokens || 0,
        share: share(valueOf(model), view.total),
        priced: !!model.priced,
      };
      if (cache) row.cache = cache;
      out.push(row);
    }
    return out;
  }
  if (by === "provider") {
    var outProviders = [];
    for (var p = 0; p < view.providers.length; p++) {
      var line = view.providers[p];
      outProviders.push({
        key: line.providerID,
        name: line.name,
        color: line.color,
        value: valueOf(line),
        costUsd: line.costUsd,
        tokens: line.tokens,
        share: line.share,
        priced: !(line.tokens > 0 && line.unpricedTokens >= line.tokens),
      });
    }
    return outProviders;
  }
  var modelsForDay = modelsOf(report, providerID);
  var costs = dailyValues(report, modelsForDay, "cost");
  var tokens = dailyValues(report, modelsForDay, "tokens");
  var pricedDates = new Set();
  for (var m = 0; m < modelsForDay.length; m++) {
    var days = modelsForDay[m].days || [];
    for (var d = 0; d < days.length; d++) {
      if (days[d].priced && days[d].tokens > 0) pricedDates.add(days[d].date);
    }
  }
  var reportDays = report.days || [];
  var outDays = [];
  for (var r = 0; r < reportDays.length; r++) {
    var entry = { costUsd: costs[r] || 0, tokens: tokens[r] || 0 };
    if (entry.tokens <= 0) continue;
    outDays.push({
      key: reportDays[r].date,
      name: reportDays[r].date,
      value: valueOf(entry),
      costUsd: entry.costUsd,
      tokens: entry.tokens,
      share: share(valueOf(entry), view.total),
      priced: pricedDates.has(reportDays[r].date),
    });
  }
  outDays.reverse();
  return outDays;
}

function typeShares(byType) {
  var types = ["input", "cacheRead", "cacheWrite", "output"];
  var sum = 0;
  for (var i = 0; i < types.length; i++) sum += byType[types[i]] || 0;
  var out = [];
  for (var j = 0; j < types.length; j++) {
    out.push({
      type: types[j],
      value: byType[types[j]] || 0,
      share: share(byType[types[j]] || 0, sum),
    });
  }
  return out;
}

function chartMax(chart) {
  var max = 0;
  var dates = chart.dates || [];
  for (var i = 0; i < dates.length; i++) {
    var total = 0;
    for (var s = 0; s < chart.series.length; s++) total += chart.series[s].values[i] || 0;
    if (total > max) max = total;
  }
  return max;
}

function niceMax(max) {
  if (!(max > 0)) return 1;
  var power = Math.pow(10, Math.floor(Math.log(max) / Math.LN10));
  var step = max / power;
  var nice = step <= 1 ? 1 : step <= 2 ? 2 : step <= 5 ? 5 : 10;
  return nice * power;
}

function usageQueryFor(choice) {
  if (choice.scope !== "all") {
    if (!choice.sessionID) return undefined;
    var query = { range: "session", sessionID: choice.sessionID };
    if (choice.scope === "session") query.subagents = false;
    return query;
  }
  if (choice.range !== "between") return { range: choice.range };
  var from = choice.from || "";
  var to = choice.to || "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return undefined;
  if (to < from) return undefined;
  return { range: "between", from: from, to: to };
}

module.exports = {
  WINDOWS: WINDOWS,
  ALL_PROVIDERS: ALL_PROVIDERS,
  STRIP_DETAILS: STRIP_DETAILS,
  ROLE_THEME: ROLE_THEME,
  DEFAULT_WORDS: DEFAULT_WORDS,
  settingsOf: settingsOf,
  wordsOf: wordsOf,
  settingsDefaults: DEFAULTS,
  clampPercent: clampPercent,
  percentWord: percentWord,
  shownPercent: shownPercent,
  shownEvenLeft: shownEvenLeft,
  percentText: percentText,
  formatDuration: formatDuration,
  largestUnit: largestUnit,
  amountText: amountText,
  rowValueText: rowValueText,
  sessionTokensText: sessionTokensText,
  formatUsd: formatUsd,
  formatTokens: formatTokens,
  formatCount: formatCount,
  formatShare: formatShare,
  cacheHit: cacheHit,
  lowCacheLineText: lowCacheLineText,
  checkedAgoText: checkedAgoText,
  describeError: describeError,
  errorWords: errorWords,
  retainedStatusBalance: retainedStatusBalance,
  levelOf: levelOf,
  paceLevel: paceLevel,
  barLevel: barLevel,
  paceOf: paceOf,
  rowFacts: rowFacts,
  visibleRow: visibleRow,
  visibleGroups: visibleGroups,
  windowFor: windowFor,
  pickRow: pickRow,
  statusGroups: statusGroups,
  isCurrentGroup: isCurrentGroup,
  panelView: panelView,
  pickedGroups: pickedGroups,
  providerCounts: providerCounts,
  currentModelPick: currentModelPick,
  pickedText: pickedText,
  statusStripShows: statusStripShows,
  composerPillShows: composerPillShows,
  stripLayout: stripLayout,
  levelTone: levelTone,
  groupTone: groupTone,
  displayOf: displayOf,
  limitCards: limitCards,
  limitProviders: limitProviders,
  sessionStrip: sessionStrip,
  wantsResetNotice: wantsResetNotice,
  resetMessage: resetMessage,
  usageProviderName: usageProviderName,
  usageProviders: usageProviders,
  usageView: usageView,
  breakdownRows: breakdownRows,
  typeShares: typeShares,
  chartMax: chartMax,
  niceMax: niceMax,
  usageQueryFor: usageQueryFor,
};
