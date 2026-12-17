"use strict";

const { t, has } = require("./i18n");

const PROVIDERS_KEY = "providers.off";

const PROVIDER_KEYS = {
  cursor: [
    "providers.cursor.plan",
    "providers.cursor.includedApiUsd",
    "providers.cursor.billingCycleStartDay",
  ],
  opencode: ["providers.opencode.monthlyLimitUsd"],
  openai: ["providers.openai.codexCliSource"],
};

const colorKeys = (roles) => roles.map((role) => `colors.${role}`);

const SECTIONS = [
  { id: "places", keys: ["sidebar.show", "collapsed.show", "statusLine.show", "toast.show"] },
  { id: "sidebar", keys: ["sidebar.sessionTokens", "sidebar.runsOut"], editor: "sidebar" },
  { id: "collapsed", keys: ["collapsed.runsOut"], editor: "collapsed" },
  {
    id: "statusLine",
    keys: [
      "statusLine.withSidePanel",
      "statusLine.composerPill",
      "statusLine.home",
      "statusLine.detail",
      "statusLine.runsOut",
      "statusLine.width",
      "statusLine.autoScrollSeconds",
    ],
    editor: "statusLine",
  },
  {
    id: "toast",
    preset: "toast",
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
    editor: "toast",
  },
  {
    id: "colors",
    preset: "colors",
    keys: [
      ...colorKeys(["good", "warning", "low", "empty"]),
      "colors.levelBy",
      "colors.warningBelow",
      "colors.lowBelow",
      ...colorKeys(["title", "provider", "account", "label", "percent", "reset", "value"]),
      ...colorKeys(["error", "statusName", "separator", "arrows"]),
    ],
  },
  {
    id: "layout",
    preset: "layout",
    keys: [
      "layout.bar",
      "layout.barWidth",
      "layout.evenUse",
      "layout.indent",
      "layout.labelWidth",
      "layout.providerGap",
      "layout.separator",
    ],
  },
  {
    id: "words",
    preset: "words",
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
  { id: "providers", keys: [PROVIDERS_KEY, ...Object.values(PROVIDER_KEYS).flat()] },
  {
    id: "checking",
    keys: [
      "providers.checking.minIntervalMs",
      "providers.checking.requestTimeoutMs",
      "providers.checking.waitForQuotaReset",
      "providers.pricing.source",
      "providers.pricing.autoRefreshDays",
      "providers.pricing.refreshConnectedProviders",
    ],
  },
  {
    id: "plugin",
    keys: ["system.oldCommands", "system.exportFile", "system.telemetry"],
    instant: true,
  },
  { id: "file", keys: [] },
  { id: "opencode", keys: [] },
];

const TUI_ONLY = new Set([
  "statusLine.width",
  "layout.bar",
  "layout.barWidth",
  "layout.indent",
  "layout.labelWidth",
]);

const SUBHEADINGS = {
  "colors.good": "settings.sub.bars",
  "colors.title": "settings.sub.names",
  "colors.percent": "settings.sub.numbers",
  "colors.statusName": "settings.sub.strip",
};

const LEVEL_COLORS = new Set(["colors.good", "colors.warning", "colors.low"]);

const THEME_COLOR_NAMES = ["text", "muted", "accent", "green", "yellow", "red", "blue", "bar"];

const COLOR_ROLES = [
  "good",
  "warning",
  "low",
  "empty",
  "title",
  "provider",
  "account",
  "label",
  "percent",
  "reset",
  "value",
  "error",
  "statusName",
  "separator",
  "arrows",
];

const MINUTE_MS = 60_000;

const SUGGESTED = {
  "providers.checking.minIntervalMs": [1, 2, 5, 10, 15, 30].map((count) => count * MINUTE_MS),
  "providers.checking.requestTimeoutMs": [null, 5_000, 8_000, 12_000, 20_000, 30_000],
};

function layoutChoice(barWidth, indent, labelWidth, providerGap) {
  return {
    "layout.barWidth": barWidth,
    "layout.indent": indent,
    "layout.labelWidth": labelWidth,
    "layout.providerGap": providerGap,
  };
}

function toastChoice(afterReply, afterQuestion, afterCompaction, resetNotice) {
  return {
    "toast.afterReply": afterReply,
    "toast.afterQuestion": afterQuestion,
    "toast.afterCompaction": afterCompaction,
    "toast.whenAllFail": true,
    "toast.resetNotice": resetNotice,
  };
}

function colorChoice(changes) {
  return Object.fromEntries(COLOR_ROLES.map((role) => [`colors.${role}`, changes[role]]));
}

const PRESET_CHOICES = {
  layout: {
    compact: layoutChoice(6, 1, 6, 0),
    normal: layoutChoice("fill", 1, 8, 1),
    large: layoutChoice("fill", 2, 8, 2),
  },
  toast: {
    "only failures": toastChoice("off", false, false, "off"),
    quiet: toastChoice("off", false, true, "off"),
    normal: toastChoice("low", false, true, "off"),
    "every reply": toastChoice("always", true, true, "all"),
  },
  colors: {
    "theme colors": colorChoice({}),
    grey: colorChoice({
      good: "muted",
      warning: "muted",
      provider: "muted",
      label: "muted",
      arrows: "muted",
    }),
  },
  words: {
    normal: { "words.percent": "left", "words.reset": "smart", "words.rowNames": "short" },
    short: { "words.percent": "bare", "words.reset": "compact", "words.rowNames": "short" },
    "spelled out": {
      "words.percent": "remaining",
      "words.reset": "exact",
      "words.rowNames": "full",
    },
  },
};

function presetNames(name) {
  return Object.keys(PRESET_CHOICES[name] || {});
}

function presetChoice(name, valueOf) {
  return Object.entries(PRESET_CHOICES[name] || {}).find(([, values]) =>
    Object.entries(values).every(([path, wanted]) => valueOf(path) === wanted),
  )?.[0];
}

function isTicked(off, id) {
  return !(Array.isArray(off) && off.includes(id));
}

function withTick(off, id, checked) {
  const list = Array.isArray(off) ? off.filter((item) => item !== id) : [];
  if (!checked) list.push(id);
  return list;
}

function suggestedWords(key, value) {
  if (value === null) return t(`option.${key}.unset`);
  if (key === "providers.checking.minIntervalMs") {
    return t("option.minutes", { count: value / MINUTE_MS });
  }
  return t("option.seconds", { count: value / 1_000 });
}

function optionLabel(key, value) {
  if (Array.isArray(SUGGESTED[key])) {
    return Object.prototype.hasOwnProperty.call(SUGGESTED, key) && typeof value === "number"
      ? suggestedWords(key, value)
      : String(value);
  }
  const wordKey = `option.${key}.${String(value)}`;
  return has(wordKey) ? t(wordKey) : String(value);
}

function colorOptions(key) {
  return [
    { value: "__theme__", label: t("option.color.theme") },
    ...THEME_COLOR_NAMES.filter((name) => name !== "bar" || !LEVEL_COLORS.has(key)).map((name) => ({
      value: name,
      label: t(`option.color.${name}`),
    })),
    { value: "__custom__", label: t("settings.custom") },
  ];
}

function typedNumber(rule, text) {
  const trimmed = String(text).trim().replace(/^\$/u, "");
  if (!trimmed) return rule.nullable ? null : undefined;
  const value = Number(trimmed);
  const valid =
    Number.isFinite(value) &&
    (!rule.integer || Number.isInteger(value)) &&
    (rule.min === undefined || value >= rule.min) &&
    (rule.above === undefined || value > rule.above) &&
    (rule.max === undefined || value <= rule.max);
  return valid ? value : undefined;
}

function rangeWords(rule) {
  if (rule.min !== undefined && rule.max !== undefined) {
    return t("settings.range.between", { min: rule.min, max: rule.max });
  }
  if (rule.above !== undefined) return t("settings.range.above", { min: rule.above });
  if (rule.min !== undefined) return t("settings.range.atLeast", { min: rule.min });
  return "";
}

function fileOnlyKeys(rules) {
  return Object.entries(rules || {})
    .filter(([key, rule]) => rule.fileOnly === true || key === "version")
    .map(([key]) => key);
}

module.exports = {
  COLOR_ROLES,
  LEVEL_COLORS,
  PRESET_CHOICES,
  PROVIDERS_KEY,
  PROVIDER_KEYS,
  SECTIONS,
  SUBHEADINGS,
  SUGGESTED,
  THEME_COLOR_NAMES,
  TUI_ONLY,
  colorOptions,
  fileOnlyKeys,
  isTicked,
  optionLabel,
  presetChoice,
  presetNames,
  rangeWords,
  typedNumber,
  withTick,
};
