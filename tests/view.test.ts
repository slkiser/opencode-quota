import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vite-plus/test";
import { rowsFromProviderResult } from "../src/core/rows.js";
import type {
  ProviderSnapshot,
  QuotaRow,
  QuotaSnapshot,
  SessionModelInput,
  Words,
} from "../src/core/types.js";
import { ALL_PROVIDERS } from "../src/core/windows.js";
import { loadSettings, saveSettings } from "../src/settings/index.js";
import { defaultSettings } from "../src/settings/schema.js";
import { limitsLines } from "../src/tui/window/limits.js";
import {
  columnsOf,
  padEndColumns,
  padStartColumns,
  sliceColumns,
  truncateColumns,
} from "../src/view/columns.js";
import {
  amountText,
  barParts,
  checkedAgoText,
  DEFAULT_WORDS,
  fit as fitToWidth,
  formatDuration,
  levelOf,
  paceLevel,
  rowValueText,
} from "../src/view/format.js";
import {
  pickRow,
  type RowSettings,
  type Surface,
  visibleGroups,
  type WindowChoice,
} from "../src/view/select.js";
import {
  barSegments,
  bigStatusLine,
  collapsedLines,
  collapsedTitle,
  lineText,
  plainLines,
  type StatusInput,
  sidebarLines,
  sidebarPanel,
  statusLineInput,
  toastInput,
  sidebarTitle,
  statusLayout,
  statusLineWidth,
  statusMarkers,
  type ToastInput,
  type ToastLayout,
  toastLines,
} from "../src/view/text.js";
import { answer, percentRow, providerSnapshot, quotaRow as row } from "./helpers/fake-answers.js";

const NOW = Date.parse("2026-10-10T12:00:00.000Z");
const MINUTE = 60_000;
const at = (ms: number) => new Date(NOW + ms).toISOString();

/** A provider whose rows were fetched and checked at NOW. */
const provider = (
  providerId: string,
  label: string,
  rows: QuotaRow[],
  extra: Partial<ProviderSnapshot> = {},
) => providerSnapshot(providerId, label, rows, { okAtMs: NOW, checkedAtMs: NOW, ...extra });

const CLAUDE = provider("anthropic", "Claude", [
  row("anthropic.five_hour", {
    label: "5h",
    window: "five_hour",
    percentRemaining: 58,
    resetsAt: at(134 * MINUTE),
  }),
  row("anthropic.weekly", {
    label: "Weekly",
    window: "week",
    percentRemaining: 12,
    resetsAt: at((3 * 24 * 60 + 4 * 60) * MINUTE),
  }),
  row("anthropic.weekly_fable", {
    label: "Fable",
    window: "week",
    percentRemaining: 90,
    prominence: "supplementary",
  }),
]);
const ZEN = provider("opencode", "OpenCode Zen", [
  row("opencode.balance", {
    label: "Balance",
    type: "balance",
    amount: { decimal: "1240.5", unit: { kind: "currency", code: "USD" } },
  }),
]);
const ROUTER = provider("openrouter", "OpenRouter", [], { error: { code: "login_expired" } });
/** Two accounts whose last check timed out, so both keep their rows from before. */
const TWO_ACCOUNTS = provider(
  "copilot",
  "Copilot",
  [
    row("copilot.allowance", {
      account: "work",
      label: "Plan",
      window: "month",
      percentRemaining: 40,
    }),
    row("copilot.allowance", {
      account: "home",
      label: "Plan",
      window: "month",
      percentRemaining: 90,
    }),
  ],
  { error: { code: "timeout" } },
);

function snapshot(providers: ProviderSnapshot[], extra: Partial<QuotaSnapshot> = {}) {
  return { version: 6, providers, resetNotices: [], generatedAtMs: NOW, ...extra } as const;
}

function settings(change: (settings: RowSettings) => void = () => {}): RowSettings {
  const display = defaultSettings();
  change(display);
  return display;
}

const words = (change: Partial<Words> = {}): Words => ({ ...DEFAULT_WORDS, ...change });

describe("terminal columns", () => {
  it.each([
    { width: -1, slice: "", truncated: "" },
    { width: 0, slice: "", truncated: "" },
    { width: 0.5, slice: "", truncated: "…" },
    { width: 2.5, slice: "ab", truncated: "a…" },
    { width: 5, slice: "abcde", truncated: "abcde" },
    { width: NaN, slice: "abcde", truncated: "abcde…" },
  ])("cuts printable ASCII at width $width", ({ width, slice, truncated }) => {
    expect(sliceColumns("abcde", width)).toBe(slice);
    expect(truncateColumns("abcde", width)).toBe(truncated);
  });

  it.each([
    { text: "", columns: 0, prefix: "" },
    { text: " ~!", columns: 3, prefix: " ~" },
    { text: "a\0\t\x1f\x7fb\n", columns: 2, prefix: "a\0\t\x1f\x7fb\n" },
    { text: "e\u0301日😀", columns: 5, prefix: "e\u0301" },
    { text: "日a", columns: 3, prefix: "日" },
    { text: "👩🏽‍💻a", columns: 3, prefix: "👩🏽‍💻" },
  ])("measures, slices and pads $text by terminal width", ({ text, columns, prefix }) => {
    expect(columnsOf(text)).toBe(columns);
    expect(sliceColumns(text, 2.5)).toBe(prefix);
    expect(padStartColumns(text, columns + 1.5)).toBe(` ${text}`);
    expect(padEndColumns(text, columns + 1.5)).toBe(`${text} `);
  });

  it("keeps leading zero-width characters at width zero", () => {
    expect(sliceColumns("\ta", 0)).toBe("\t");
  });
});

describe("view format", () => {
  it.each([
    { ms: 134 * MINUTE, style: "exact", expected: "2h 14m" },
    { ms: 134 * MINUTE, style: "compact", expected: "2h14m" },
    { ms: 134 * MINUTE, style: "short", expected: "2h" },
    { ms: 134 * MINUTE, style: "decimal", expected: "2.2h" },
    { ms: (2 * 1440 + 5) * MINUTE, style: "exact", expected: "2d 5m" },
    { ms: (2 * 1440 + 65) * MINUTE, style: "short", expected: "2d 1h" },
    { ms: 3 * 1440 * MINUTE, style: "decimal", expected: "3.0d" },
    { ms: 30_000, style: "exact", expected: "1m" },
    { ms: 0, style: "exact", expected: "now" },
    { ms: -MINUTE, style: "compact", expected: "now" },
    // Smart: days with one decimal, then whole hours from 12 hours, each to the nearest.
    { ms: (17 * 1440 + 4 * 60 + 6) * MINUTE, style: "smart", expected: "17.2d" },
    { ms: (4 * 1440 + 11 * 60 + 58) * MINUTE, style: "smart", expected: "4.5d" },
    { ms: (3 * 1440 + 23 * 60 + 58) * MINUTE, style: "smart", expected: "4.0d" },
    { ms: (1440 + 2 * 60) * MINUTE, style: "smart", expected: "1.1d" },
    { ms: (23 * 60 + 58) * MINUTE, style: "smart", expected: "1.0d" },
    { ms: (23 * 60 + 10) * MINUTE, style: "smart", expected: "23h" },
    { ms: (12 * 60 + 40) * MINUTE, style: "smart", expected: "13h" },
    { ms: 12 * 60 * MINUTE, style: "smart", expected: "12h" },
    { ms: (11 * 60 + 59) * MINUTE, style: "smart", expected: "11h 59m" },
    { ms: 2 * 60 * MINUTE, style: "smart", expected: "2h" },
    { ms: 25 * MINUTE, style: "smart", expected: "25m" },
    { ms: 0, style: "smart", expected: "now" },
  ] as const)("$ms ms in the $style style is $expected", ({ ms, style, expected }) => {
    expect(formatDuration(ms, style, 1)).toBe(expected);
  });

  it.each([
    { ageMs: 59_999, expected: "checked just now" },
    { ageMs: -MINUTE, expected: "checked just now" },
    { ageMs: MINUTE, expected: "checked 1 min ago" },
    { ageMs: 59 * MINUTE + 59_999, expected: "checked 59 min ago" },
    { ageMs: 60 * MINUTE, expected: "checked 1 h ago" },
    { ageMs: 1439 * MINUTE, expected: "checked 23 h ago" },
    { ageMs: 1440 * MINUTE, expected: "checked 1 d ago" },
  ])("data checked $ageMs ms ago reads $expected", ({ ageMs, expected }) => {
    expect(checkedAgoText(NOW - ageMs, NOW)).toBe(expected);
  });

  it("says nothing about a provider never checked", () => {
    expect(checkedAgoText(undefined, NOW)).toBeUndefined();
  });

  it.each([
    { shape: "blocks", percent: 50, width: 8, expected: ["████", "░░░░"] },
    { shape: "dots", percent: 81, width: 5, expected: ["●●●●", "○"] },
    { shape: "line", percent: -5, width: 4, expected: ["", "────"] },
    { shape: "none", percent: 50, width: 8, expected: ["", ""] },
  ] as const)("a $shape bar at $percent%", ({ shape, percent, width, expected }) => {
    expect(barParts(shape, percent, width)).toEqual(expected);
  });

  it.each([
    { percent: 50, expected: "good" },
    { percent: 49, expected: "warning" },
    { percent: 19.6, expected: "warning" },
    { percent: 19, expected: "low" },
    { percent: -3, expected: "low" },
  ] as const)("$percent% left is $expected", ({ percent, expected }) => {
    expect(levelOf(percent, { warningBelow: 50, lowBelow: 20 })).toBe(expected);
  });

  it.each([
    { kind: "spare", evenLeft: 50, left: 80, expected: "good" },
    { kind: "on_track", evenLeft: 50, left: 54, expected: "good" },
    { kind: "on_track", evenLeft: 50, left: 50, expected: "good" },
    { kind: "on_track", evenLeft: 50, left: 46, expected: "warning" },
    // Untouched at the window's start, when even use still leaves about 100%.
    { kind: "on_track", evenLeft: 98, left: 100, expected: "good" },
    { kind: "fast", evenLeft: 50, left: 30, expected: "low" },
    // Under a tenth of the window passed: no level, so the share left decides.
    { kind: "fast", early: true, evenLeft: 95, left: 50, expected: undefined },
    { kind: "fast", early: true, evenLeft: 95, left: 0, expected: undefined },
    { kind: "fast", evenLeft: 90, left: 50, expected: "low" },
  ] as const)(
    "$kind with $left% left and $evenLeft% of the window to come is $expected",
    ({ left, expected, ...pace }) => {
      expect(paceLevel(pace, left)).toBe(expected);
    },
  );

  it.each([
    {
      name: "dollars",
      value: row("x.a", {
        amount: { decimal: "1240.5", unit: { kind: "currency", code: "USD" } },
        type: "balance",
      }),
      expected: "$1,240.50 left",
    },
    {
      name: "euros used",
      value: row("x.a", {
        amount: { decimal: "-3", unit: { kind: "currency", code: "EUR" } },
        type: "usage",
      }),
      expected: "-3.00 EUR used",
    },
    {
      name: "a count",
      value: row("x.a", {
        remaining: { decimal: "1200", unit: { kind: "count", unit: "request" } },
      }),
      expected: "1,200 requests left",
    },
    {
      name: "used of a limit",
      value: row("x.a", {
        used: { decimal: "26", unit: { kind: "count", unit: "unit" } },
        limit: { decimal: "100", unit: { kind: "count", unit: "unit" } },
      }),
      expected: "26/100",
    },
    {
      name: "a custom unit",
      value: row("x.a", { amount: { decimal: "30.25", unit: { kind: "custom", symbol: "nano" } } }),
      expected: "30.25 nano",
    },
    { name: "a flag", value: row("x.a", { type: "status", flag: false }), expected: "Disabled" },
    { name: "a text", value: row("x.a", { text: "Unlimited" }), expected: "Unlimited" },
  ])("the value of $name", ({ value, expected }) => {
    expect(rowValueText(value)).toBe(expected);
  });

  it.each([
    { decimal: "0", expected: "0.00 credits left" },
    { decimal: "0.000001", expected: "<0.01 credits left" },
    { decimal: "9007199254740993.995", expected: "9,007,199,254,740,994.00 credits left" },
  ])("formats a Codex balance of $decimal", ({ decimal, expected }) => {
    const balance = row("openai.codex_credits", {
      type: "balance",
      amount: { decimal, unit: { kind: "count", unit: "credit" } },
    });
    expect(rowValueText(balance)).toBe(expected);
  });

  it.each([
    { text: "Claude", width: 9, expected: "Claude   " },
    { text: "OpenRouter", width: 9, expected: "OpenRout…" },
    { text: "Copilot (pro)", width: 9, expected: "Copilot… " },
    // Wide characters take two columns; a letter with its accent is never split.
    { text: "日本語プロバイダ", width: 9, expected: "日本語プ…" },
    { text: "日本語", width: 7, expected: "日本語 " },
    { text: "e\u0301e\u0301e\u0301e\u0301", width: 3, expected: "e\u0301e\u0301…" },
  ])("fits $text in $width columns", ({ text, width, expected }) => {
    expect(fitToWidth(text, width)).toBe(expected);
  });

  it("shows exact amounts without float noise", () => {
    expect(amountText({ decimal: "0.1", unit: { kind: "count", unit: "unit" } })).toBe("0.1");
  });

  it.each([
    { decimal: "0", expected: "0 tokens used" },
    { decimal: "1", expected: "1 token used" },
    { decimal: "1.5", expected: "1.5 tokens used" },
    { decimal: "12345", expected: "12,345 tokens used" },
    { decimal: "-1", expected: "-1 token used" },
  ])("names a count of $decimal in the plural unless it is one", ({ decimal, expected }) => {
    const used = row("x.a", {
      type: "usage",
      amount: { decimal, unit: { kind: "count", unit: "token" } },
    });
    expect(rowValueText(used)).toBe(expected);
  });
});

describe("view select", () => {
  const all = snapshot([CLAUDE, ZEN, ROUTER]);
  const ids = (groups: ReturnType<typeof visibleGroups>) =>
    groups.map((group) => [group.title, group.rows.map((item) => item.label)]);

  it.each([
    {
      name: "the snapshot's order, primary rows only",
      settings: settings(),
      words: words(),
      expected: [
        ["Claude", ["5h", "Weekly"]],
        ["OpenCode Zen", ["Balance"]],
        ["OpenRouter", []],
      ],
    },
    {
      name: "supplementary rows in the detailed words",
      settings: settings(),
      words: words({ detail: "detailed" }),
      expected: [
        ["Claude", ["5h", "Weekly", "Fable"]],
        ["OpenCode Zen", ["Balance"]],
        ["OpenRouter", []],
      ],
    },
    {
      name: "your order, names and hidden ids",
      settings: settings((value) => {
        value.sidebar.providerOrder = ["openrouter"];
        value.sidebar.rowOrder = { anthropic: ["anthropic.weekly"] };
        value.sidebar.hidden = ["opencode", "anthropic.five_hour"];
        value.sidebar.names = { "anthropic.weekly": "Week" };
      }),
      words: words(),
      expected: [
        ["OpenRouter", []],
        ["Claude", ["Week"]],
      ],
    },
    {
      name: "a provider whose every row is hidden, unless it has an error",
      settings: settings((value) => {
        value.sidebar.hidden = ["opencode.balance", "anthropic.five_hour", "anthropic.weekly"];
      }),
      words: words(),
      expected: [["OpenRouter", []]],
    },
  ])("$name", ({ settings: rowSettings, words: rowWords, expected }) => {
    expect(ids(visibleGroups(all, rowSettings, "sidebar", rowWords))).toEqual(expected);
  });

  it("shows only the providers of the current model when the words say so", () => {
    const current = snapshot([CLAUDE, ZEN], { currentModelProviderIds: ["opencode"] });
    expect(
      ids(visibleGroups(current, settings(), "toast", words({ onlyCurrentModel: true }))),
    ).toEqual([["OpenCode Zen", ["Balance"]]]);
  });

  it("makes one group per account, in the order the accounts appear", () => {
    const copilot = provider("copilot", "Copilot", [
      row("copilot.allowance", { account: "work", label: "Plan", percentRemaining: 40 }),
      row("copilot.allowance", { account: "home", label: "Plan", percentRemaining: 90 }),
    ]);
    const groups = visibleGroups(snapshot([copilot]), settings(), "sidebar", words());
    expect(groups.map((group) => [group.id, group.title])).toEqual([
      ["copilot (work)", "Copilot (work)"],
      ["copilot (home)", "Copilot (home)"],
    ]);
  });

  it("shows the error of a provider with several accounts once, on its first account", () => {
    const groups = visibleGroups(snapshot([TWO_ACCOUNTS]), settings(), "sidebar", words());
    expect(groups.map((group) => [group.title, group.rows.length, group.error?.code])).toEqual([
      ["Copilot (work)", 1, "timeout"],
      ["Copilot (home)", 1, undefined],
    ]);
    expect(collapsedTitle(groups)).toBe("▶ Quota (1 provider, 1 error)");
  });

  it.each([
    { choice: undefined, expected: "Weekly" },
    { choice: "five_hour", expected: "5h" },
    { choice: "month", expected: "Weekly" },
  ] as const)("picks $expected for the $choice window", ({ choice, expected }) => {
    const [claude] = visibleGroups(all, settings(), "collapsed", words());
    expect(pickRow(claude!, choice)?.label).toBe(expected);
  });
});

describe("view text", () => {
  // Pinned, so these drawings show bars without the even-use mark; its own tests turn it on.
  const defaults = defaultSettings();
  const display = { ...defaults, layout: { ...defaults.layout, evenUse: false } };
  const groups = (
    surface: "sidebar" | "collapsed" | "statusLine" | "toast",
    providers = [CLAUDE, ZEN, ROUTER],
  ) => visibleGroups(snapshot(providers), display, surface, DEFAULT_WORDS);
  /** What every drawing takes besides its groups. */
  const drawn = { layout: display.layout, words: DEFAULT_WORDS, nowMs: NOW };
  const statusInput = (providers = [CLAUDE, ZEN, ROUTER]): StatusInput => ({
    groups: groups("statusLine", providers),
    ...drawn,
    window: {},
  });

  it("titles a single custom sidebar group with its own name and keeps multiple accounts distinct", () => {
    const balance = (account: string) =>
      row(`quota-providers.custom.${account}.balance`, {
        account,
        label: "Balance",
        text: "485.40 RUB",
      });
    const custom = (...names: string[]) =>
      provider("quota-providers", "Custom providers", names.map(balance));
    const single = groups("sidebar", [custom("ProxyAPI")]);
    expect(sidebarLines({ groups: single, ...drawn, width: 40 }).map(lineText)).toEqual([
      "ProxyAPI",
      " Balance  485.40 RUB",
    ]);
    expect(groups("sidebar", [custom("ProxyAPI", "Team")]).map((group) => group.title)).toEqual([
      "Custom providers (ProxyAPI)",
      "Custom providers (Team)",
    ]);
  });

  it("keeps the custom heading when another provider has the same name", () => {
    const custom = provider("quota-providers", "Custom providers", [
      row("quota-providers.custom.team.balance", {
        account: "Claude",
        label: "Balance",
        text: "$5.00",
      }),
    ]);
    expect(groups("sidebar", [CLAUDE, custom]).map((group) => group.title)).toEqual([
      "Claude",
      "Custom providers (Claude)",
    ]);
  });

  it("keeps the custom heading distinct from another provider's account title", () => {
    const claude = provider("anthropic", "Claude", [
      row("anthropic.weekly", { account: "Work", label: "Weekly", percentRemaining: 80 }),
    ]);
    const custom = provider("quota-providers", "Custom providers", [
      row("quota-providers.custom.team.balance", {
        account: "Claude (Work)",
        label: "Balance",
        text: "$5.00",
      }),
    ]);
    expect(groups("sidebar", [claude, custom]).map((group) => group.title)).toEqual([
      "Claude (Work)",
      "Custom providers (Claude (Work))",
    ]);
  });

  it("keeps the prefix for older snapshots and honors Off on collapsed rows and toasts", () => {
    const data = snapshot([
      provider("quota-providers", "Custom providers", [
        row("quota-providers.custom.a.weekly", { account: "Team", percentRemaining: 70 }),
        row("quota-providers.custom.b.weekly", { account: "Work", percentRemaining: 80 }),
      ]),
    ]);
    const legacy = words();
    Reflect.deleteProperty(legacy, "customProviderPrefix");
    expect(visibleGroups(data, display, "sidebar", legacy).map((group) => group.title)).toEqual([
      "Custom providers (Team)",
      "Custom providers (Work)",
    ]);

    const off = words({ customProviderPrefix: false });
    const collapsed = collapsedLines({
      ...drawn,
      words: off,
      groups: visibleGroups(data, display, "collapsed", off),
      width: 50,
      window: {},
    });
    const toast = toastLines(
      toastInput(data, { ...display, words: off }, { nowMs: NOW, width: 50 }),
    );
    for (const lines of [collapsed, toast]) {
      const text = lines.map(lineText).join("\n");
      expect(text).toContain("Team");
      expect(text).toContain("Work");
      expect(text).not.toContain("Custom providers");
    }
  });

  it("drops the custom prefix for multiple custom providers when customProviderPrefix is false", () => {
    const balance = (account: string, key = account) =>
      row(`quota-providers.custom.${key}.balance`, {
        account,
        label: "Balance",
        text: "$5.00",
      });
    const custom = (rows: ReturnType<typeof balance>[], error?: { message: string }) =>
      provider(
        "quota-providers",
        "Custom providers",
        rows,
        error ? { error: { code: "provider_error", message: error.message } } : undefined,
      );
    const noPrefix = words({ customProviderPrefix: false });

    const many = visibleGroups(
      snapshot([custom([balance("OpenCode Free", "oc"), balance("TokenHarbor", "th")])]),
      settings(),
      "statusLine",
      noPrefix,
    );
    expect(many.map((group) => group.title)).toEqual(["OpenCode Free", "TokenHarbor"]);
    expect(many.map((group) => group.name)).toEqual(["OpenCode Free", "TokenHarbor"]);
    expect(many.map((group) => group.account)).toEqual([undefined, undefined]);

    // Default (true) keeps the collective prefix for multiple custom providers.
    const withPrefix = visibleGroups(
      snapshot([custom([balance("OpenCode Free", "oc"), balance("TokenHarbor", "th")])]),
      settings(),
      "statusLine",
      words({ customProviderPrefix: true }),
    );
    expect(withPrefix.map((group) => group.title)).toEqual([
      "Custom providers (OpenCode Free)",
      "Custom providers (TokenHarbor)",
    ]);

    // Name clash with a built-in provider keeps the heading only on the clashing group.
    const clashing = visibleGroups(
      snapshot([CLAUDE, custom([balance("Claude", "c"), balance("TokenHarbor", "th")])]),
      settings(),
      "sidebar",
      noPrefix,
    );
    expect(clashing.map((group) => group.title)).toEqual([
      "Claude",
      "Custom providers (Claude)",
      "TokenHarbor",
    ]);

    // Case-insensitive duplicate custom provider names keep the heading symmetrically on both.
    const dupes = visibleGroups(
      snapshot([custom([balance("Team", "team-1"), balance("team", "team-2")])]),
      settings(),
      "sidebar",
      noPrefix,
    );
    expect(dupes.map((group) => group.title)).toEqual([
      "Custom providers (Team)",
      "Custom providers (team)",
    ]);

    // A partial failure keeps the heading on the errored group while unwrapping siblings.
    const partial = visibleGroups(
      snapshot([
        custom([balance("OpenCode Free", "oc"), balance("TokenHarbor", "th")], {
          message: "Provider error 503",
        }),
      ]),
      settings(),
      "statusLine",
      noPrefix,
    );
    expect(partial.map((group) => group.title)).toEqual([
      "Custom providers (OpenCode Free)",
      "TokenHarbor",
    ]);
  });

  it("draws the expanded sidebar with bars, percents, reset times and session tokens", () => {
    const lines = sidebarLines({
      groups: groups("sidebar"),
      ...drawn,
      width: 40,
      sessionTokens: { input: 12_300, cachedInput: 0, output: 2_100 },
    });
    // One empty line between providers, and before the session tokens, by default.
    expect(lines.map(lineText)).toEqual([
      "Claude",
      " 5h ████████████░░░░░░░░  58% 2h 14m",
      " 7d ██░░░░░░░░░░░░░░░░░░  12%   3.2d",
      "",
      "OpenCode Zen",
      " Balance  $1,240.50 left",
      "",
      "OpenRouter  Sign in again",
      "",
      "Session  12.3K in · 2.10K out",
    ]);
    // The bar of the row with 12% left is drawn in the "low" level color.
    const weekly = lines.find((line) => line.id === "anthropic.weekly");
    expect(weekly?.segments.find((segment) => segment.role === "bar")).toMatchObject({
      percent: 12,
    });
  });

  it("shows cached input in parentheses when the session has cache reads", () => {
    const lines = sidebarLines({
      groups: groups("sidebar"),
      ...drawn,
      width: 40,
      sessionTokens: { input: 12_300, cachedInput: 1_200, output: 2_100 },
    });
    expect(lines.map(lineText)).toContain("Session  12.3K (1.20K) in · 2.10K out");
  });

  describe("low cache line under Session", () => {
    const K = 1_000;
    /** A model's input tokens: new input, cache reads, cache writes. */
    const model = (modelID: string, input: number, cacheRead: number, cacheWrite = 0) => ({
      modelID,
      input,
      cacheRead,
      cacheWrite,
    });
    const SONNET = model("claude-sonnet-5", 2_600 * K, 1_400 * K);
    const linesAfterSession = (models: SessionModelInput[], width = 40) => {
      const lines = sidebarLines({
        groups: groups("sidebar", [CLAUDE]),
        ...drawn,
        width,
        sessionTokens: { input: 1_420 * K, cachedInput: 0, output: 38 * K, models },
      });
      return lines.slice(lines.findIndex((line) => lineText(line).startsWith("Session")));
    };

    it.each([
      {
        name: "a model with 200K input tokens or more and under half of them cached",
        models: [SONNET],
        warning: "⚠ low cache: 35% (claude-sonnet-5)",
      },
      {
        name: "exactly 200K input tokens, a quarter cached (cache writes count as input)",
        models: [model("glm-5.3", 100 * K, 50 * K, 50 * K)],
        warning: "⚠ low cache: 25% (glm-5.3)",
      },
      {
        name: "the worst of several low models",
        models: [model("gpt-5.6-sol", 150 * K, 1_350 * K), SONNET, model("o5", 800 * K, 200 * K)],
        warning: "⚠ low cache: 20% (o5)",
      },
      { name: "under 200K input tokens", models: [model("haiku", 150 * K, 49 * K)] },
      { name: "half the input cached", models: [model("haiku", 300 * K, 300 * K)] },
      { name: "no cache numbers", models: [model("glm-5.3", 4_000 * K, 0)] },
      { name: "no models", models: [] },
    ])("$name", ({ models, warning }) => {
      const lines = linesAfterSession(models);
      expect(lines.map(lineText)).toEqual([
        "Session  1.42M in · 38.0K out",
        ...(warning ? [warning] : []),
      ]);
      if (warning) expect(lines[1]?.segments.map((segment) => segment.role)).toEqual(["warning"]);
    });

    it.each([
      { width: 40, text: "⚠ low cache: 35% (claude-sonnet-5)" },
      { width: 30, text: "⚠ low cache: 35% (claude-son…)" },
      { width: 21, text: "⚠ low cache: 35% (c…)" },
      { width: 20, text: "⚠ low cache: 35%" },
      { width: 12, text: "⚠ low cache…" },
    ])("cuts the model's name to fit $width columns", ({ width, text }) => {
      const warning = linesAfterSession([SONNET], width)[1];
      expect(lineText(warning!)).toBe(text);
      expect(columnsOf(lineText(warning!))).toBeLessThanOrEqual(width);
    });

    it("cuts a wide-character name without a space before the closing parenthesis", () => {
      const warning = linesAfterSession([model("模型名字", 2_600 * K, 1_400 * K)], 25)[1];
      expect(lineText(warning!)).toBe("⚠ low cache: 35% (模型…)");
    });
  });

  it("fills the sidebar's room with the bar, at most 20 cells, then drops it when narrow", () => {
    const line = (width: number, layout = display.layout) =>
      lineText(sidebarLines({ groups: groups("sidebar", [CLAUDE]), ...drawn, layout, width })[1]!);
    expect([line(40), line(20), line(16), line(40, { ...display.layout, barWidth: 8 })]).toEqual([
      " 5h ████████████░░░░░░░░  58% 2h 14m",
      " 5h ██░░  58% 2h 14m",
      " 5h   58% 2h 14m",
      // A number fixes the bar.
      " 5h █████░░░  58% 2h 14m",
    ]);
  });

  it.each([
    { width: 4, row: " 5h " },
    { width: 8, row: " 5h   5…" },
    { width: 12, row: " 5h   58% 2…" },
    { width: 15, row: " 5h   58% 2h 1…" },
  ])("cuts every sidebar line to $width columns, rows with a bar too", ({ width, row }) => {
    const lines = sidebarLines({
      groups: groups("sidebar", [CLAUDE, ZEN]),
      ...drawn,
      layout: { ...display.layout, barWidth: 8 },
      width,
    }).map(lineText);
    for (const line of lines) expect(columnsOf(line)).toBeLessThanOrEqual(width);
    expect(lines[1]).toBe(row);
  });

  it.each([
    { percent: "left", title: "▼ Quota left" },
    { percent: "remaining", title: "▼ Quota remaining" },
    { percent: "used", title: "▼ Quota used" },
    { percent: "bare", title: "▼ Quota" },
  ] as const)(
    "titles the expanded panel $title, so its rows show only the number",
    ({ percent, title }) => {
      expect(sidebarTitle({ ...DEFAULT_WORDS, percent })).toBe(title);
    },
  );

  it.each([
    { providers: [CLAUDE], expected: "▶ Quota (1 provider)" },
    { providers: [CLAUDE, ZEN, ROUTER], expected: "▶ Quota (3 providers, 1 error)" },
  ])("titles the collapsed panel $expected", ({ providers, expected }) => {
    expect(collapsedTitle(groups("collapsed", providers))).toBe(expected);
  });

  it("draws one collapsed line per provider with its preferred window", () => {
    const lines = collapsedLines({
      groups: groups("collapsed"),
      ...drawn,
      width: 40,
      window: { anthropic: "five_hour" },
    });
    expect(lines.map(lineText)).toEqual([
      "Claude    5h   ██████░░░░  58%  2h 14m",
      "OpenCode… $1,240.50 left",
      "OpenRout… Sign in again",
    ]);
  });

  describe("one window for all providers", () => {
    const OPENAI = provider("openai", "OpenAI", [
      row("openai.five_hour", { label: "5h", window: "five_hour", percentRemaining: 65 }),
      row("openai.weekly", { label: "Weekly", window: "week", percentRemaining: 26 }),
    ]);
    const COPILOT = provider("copilot", "Copilot", [
      row("copilot.allowance", { label: "Plan", window: "month", percentRemaining: 70 }),
    ]);
    const providers = [OPENAI, CLAUDE, COPILOT];
    /** Each provider's shown row on the collapsed panel and the status line, for `window`. */
    const shown = (window: Record<string, WindowChoice>) => ({
      collapsed: collapsedLines({
        groups: groups("collapsed", providers),
        ...drawn,
        width: 40,
        window,
      }).map((line) => lineText(line).slice(0, 14).trimEnd()),
      statusLine: statusLayout({ ...statusInput(providers), window }, 200, 0, "numbers").shown.map(
        lineText,
      ),
    });

    it.each([
      {
        name: "without a pick, each provider's lowest",
        window: {},
        rows: ["OpenAI    7d", "Claude    7d", "Copilot   30d"],
        percents: ["OpenAI 26%", "Claude 12%", "Copilot 70%"],
      },
      {
        name: "the window for all providers where a provider has it, else its lowest",
        window: { [ALL_PROVIDERS]: "five_hour" },
        rows: ["OpenAI    5h", "Claude    5h", "Copilot   30d"],
        percents: ["OpenAI 65%", "Claude 58%", "Copilot 70%"],
      },
      {
        name: "a provider's own pick over the one for all providers",
        window: { [ALL_PROVIDERS]: "five_hour", anthropic: "week" },
        rows: ["OpenAI    5h", "Claude    7d", "Copilot   30d"],
        percents: ["OpenAI 65%", "Claude 12%", "Copilot 70%"],
      },
      {
        name: "a provider's own lowest over the one for all providers",
        window: { [ALL_PROVIDERS]: "five_hour", openai: "lowest" },
        rows: ["OpenAI    7d", "Claude    5h", "Copilot   30d"],
        percents: ["OpenAI 26%", "Claude 58%", "Copilot 70%"],
      },
    ] as const)("shows $name", ({ window, rows, percents }) => {
      expect(shown(window)).toEqual({ collapsed: rows, statusLine: percents });
    });

    it("gives the big bar the window for all providers too", () => {
      const input = { ...statusInput([OPENAI]), window: { [ALL_PROVIDERS]: "five_hour" } };
      expect(lineText(bigStatusLine(input)!)).toBe("OpenAI 5h ███████░░░ 65% left");
    });
  });

  describe("even-use mark", () => {
    /** Half of the 5-hour window has passed with 70% left: even use would leave 50%. */
    const PACED = provider("openai", "OpenAI", [
      row("openai.five_hour", {
        label: "5h",
        window: "five_hour",
        percentRemaining: 70,
        resetsAt: at(150 * MINUTE),
      }),
      // Without a reset time the pace is unknown: no mark.
      row("openai.weekly", { label: "Weekly", window: "week", percentRemaining: 40 }),
    ]);
    const on = { ...display.layout, evenUse: true };
    const sidebar = (layout: typeof on) =>
      sidebarLines({ groups: groups("sidebar", [PACED, ZEN]), ...drawn, layout, width: 40 }).map(
        lineText,
      );

    /** Every place's bars from the settings.jsonc that saving `patch` creates. */
    async function placesFromNewFile(patch: unknown) {
      const root = await mkdtemp(join(tmpdir(), "quota-even-use-"));
      vi.stubEnv("OPENCODE_CONFIG_DIR", join(root, "config"));
      vi.stubEnv("XDG_STATE_HOME", join(root, "state"));
      try {
        expect((await saveSettings(patch)).ok).toBe(true);
        const { settings } = await loadSettings();
        const { layout } = settings;
        const status: StatusInput = {
          ...statusInput([PACED]),
          layout,
          window: { openai: "five_hour" },
        };
        return {
          sidebar: sidebar(layout)[1],
          collapsed: collapsedLines({
            groups: groups("collapsed", [PACED]),
            ...drawn,
            layout,
            width: 40,
            window: { openai: "five_hour" },
          }).map(lineText)[0],
          status: lineText(statusLayout(status, 200, 0, "full").shown[0]!),
          toast: toast("grouped", 40, [PACED], { layout, runsOut: false })[1],
        };
      } finally {
        vi.unstubAllEnvs();
        await rm(root, { recursive: true, force: true });
      }
    }

    it("is in every place's bars with a new settings file that does not set it", async () => {
      expect(await placesFromNewFile({ words: { percent: "left" } })).toEqual({
        sidebar: " 5h ██████████┃███░░░░░░  70% 2h 30m",
        collapsed: "OpenAI    5h   █████┃█░░░  70%  2h 30m",
        status: "OpenAI ███┃░ 70% 2h 30m",
        toast: "  5h █████████┃██░░░░░  70% left  2h 30m",
      });
    });

    it("stays out of every place's bars when the file sets it false", async () => {
      expect(await placesFromNewFile({ layout: { evenUse: false } })).toEqual({
        sidebar: " 5h ██████████████░░░░░░  70% 2h 30m",
        collapsed: "OpenAI    5h   ███████░░░  70%  2h 30m",
        status: "OpenAI ████░ 70% 2h 30m",
        toast: "  5h ████████████░░░░░  70% left  2h 30m",
      });
    });

    it("takes the place of the cell where even use would be in the sidebar's bars", () => {
      expect(sidebar(on)).toEqual([
        "OpenAI",
        " 5h ██████████┃███░░░░░░  70% 2h 30m",
        // No reset time, so no mark; a balance has no bar.
        " 7d ████████░░░░░░░░░░░░  40%       ",
        "",
        "OpenCode Zen",
        " Balance  $1,240.50 left",
      ]);
      // The bar keeps its width.
      expect(sidebar(on).map(columnsOf)).toEqual(sidebar(display.layout).map(columnsOf));
    });

    it("is in the bars of the collapsed panel, the status line, the big bar and both toasts", () => {
      const status: StatusInput = { ...statusInput([PACED]), layout: on };
      const toastOn = (toastLayout: ToastLayout) =>
        toast(toastLayout, 40, [PACED], { layout: on, runsOut: false });
      expect({
        collapsed: collapsedLines({
          groups: groups("collapsed", [PACED]),
          ...drawn,
          layout: on,
          width: 40,
          window: { openai: "five_hour" },
        }).map(lineText),
        status: lineText(
          statusLayout({ ...status, window: { openai: "five_hour" } }, 200, 0, "full").shown[0]!,
        ),
        big: lineText(bigStatusLine({ ...status, window: { openai: "five_hour" } })!),
        grouped: toastOn("grouped"),
        detailed: toastOn("detailed"),
      }).toEqual({
        collapsed: ["OpenAI    5h   █████┃█░░░  70%  2h 30m"],
        status: "OpenAI ███┃░ 70% 2h 30m",
        big: "OpenAI 5h █████┃█░░░ 70% left · 2h 30m",
        grouped: [
          "OpenAI",
          "  5h █████████┃██░░░░░  70% left  2h 30m",
          "  7d ███████░░░░░░░░░░  40% left",
        ],
        detailed: [
          "OpenAI",
          "5h                                2h 30m",
          "███████████████┃█████░░░░░░░░░  70% left",
          "7d",
          "████████████░░░░░░░░░░░░░░░░░░  40% left",
        ],
      });
    });

    it.each(["blocks", "shades", "line", "squares", "dots"] as const)(
      "draws the mark in a %s bar, which keeps its width",
      (shape) => {
        const [full] = barParts(shape, 100, 1);
        const [, empty] = barParts(shape, 0, 1);
        expect(barSegments(shape, 70, 20, 50, DEFAULT_WORDS)).toEqual([
          { text: full.repeat(10), role: "bar", percent: 70 },
          { text: "┃", role: "label" },
          { text: full.repeat(3), role: "bar", percent: 70 },
          { text: empty.repeat(6), role: "empty", percent: 70 },
        ]);
      },
    );

    it("fills the bar with the share the words show, and keeps the percent left for its colors", () => {
      const used = words({ percent: "used" });
      expect(barSegments("blocks", 70, 10, undefined, used)).toEqual([
        { text: "███", role: "bar", percent: 70 },
        { text: "░░░░░░░", role: "empty", percent: 70 },
      ]);
      expect(
        lineText({ id: "bar", segments: barSegments("blocks", 70, 10, undefined, used) }),
      ).toBe("███░░░░░░░");
      // The same row in "left" words keeps the old bar.
      expect(
        lineText({ id: "bar", segments: barSegments("blocks", 70, 10, undefined, DEFAULT_WORDS) }),
      ).toBe("███████░░░");
    });

    it("puts the even-use mark where the words put the bar", () => {
      const used = words({ percent: "used" });
      // 60% would be left at even use, so 40% used: the fifth cell of ten.
      expect(lineText({ id: "bar", segments: barSegments("blocks", 70, 10, 60, used) })).toBe(
        "███░┃░░░░░",
      );
    });

    it.each([
      { name: "no bar", shape: "none", width: 20, text: "" },
      { name: "a bar under 3 cells", shape: "blocks", width: 2, text: "█░" },
      { name: "the narrowest bar with a mark", shape: "blocks", width: 3, text: "██┃" },
      {
        name: "a mark past the bar's end",
        shape: "blocks",
        width: 10,
        evenLeft: 100,
        text: "███████░░┃",
      },
    ] as const)("draws $name", ({ shape, width, text, ...rest }) => {
      const evenLeft = "evenLeft" in rest ? rest.evenLeft : 50;
      expect(
        lineText({ id: "bar", segments: barSegments(shape, 70, width, evenLeft, DEFAULT_WORDS) }),
      ).toBe(text);
    });
  });

  it("keeps a space before a long reset time on a collapsed line", () => {
    const line = (width: number) =>
      collapsedLines({
        groups: groups("collapsed", [CLAUDE]),
        ...drawn,
        words: words({ reset: "exact" }),
        nowMs: NOW + 7 * MINUTE,
        width,
        window: {},
      }).map(lineText);
    expect([...line(60), ...line(37)]).toEqual([
      "Claude    7d   █░░░░░░░░░  12% 3d 3h 53m",
      // Narrow: the bar gives way, so the whole time still shows.
      "Claude    7d   █░░░░░░  12% 3d 3h 53m",
    ]);
  });

  it("drops a provider's account before its name on a collapsed line, unless it shows several", () => {
    const plan = (providerId: string, label: string, account: string) =>
      provider(providerId, label, [
        row(`${providerId}.monthly`, {
          account,
          label: "Plan",
          window: "month",
          percentRemaining: 70,
        }),
      ]);
    const lines = collapsedLines({
      groups: groups("collapsed", [
        plan("copilot", "Copilot", "individual"),
        plan("openai", "OpenAI", "Plus"),
        // The name alone doesn't fit either, so it is cut.
        plan("alibaba-coding-plan", "Alibaba Coding Plan", "Lite"),
        // A name with its own brackets is the whole name: cut, never "Kimi Code".
        plan("kimi-code-plan-cn", "Kimi Code (CN)", "Moderato"),
        // A title that fits keeps its account.
        plan("xai", "xAI", "Pro"),
      ]),
      ...drawn,
      width: 40,
      window: {},
    }).map((line) => lineText(line).slice(0, 10));
    expect(lines).toEqual(["Copilot   ", "OpenAI    ", "Alibaba…  ", "Kimi Cod… ", "xAI (Pro) "]);
    // Two accounts keep theirs, cut, so the lines still tell them apart.
    const zai = provider("zai", "Z.ai", [
      row("zai.work", { account: "work", label: "5h", window: "five_hour", percentRemaining: 40 }),
      row("zai.home", { account: "home", label: "5h", window: "five_hour", percentRemaining: 90 }),
    ]);
    const accounts = collapsedLines({
      groups: groups("collapsed", [zai]),
      ...drawn,
      width: 40,
      window: {},
    }).map((line) => lineText(line).slice(0, 10));
    expect(accounts).toEqual(["Z.ai (wo… ", "Z.ai (ho… "]);
  });

  it("fits a collapsed line with used percents, their word and bars filled by the share used", () => {
    const lines = collapsedLines({
      groups: groups("collapsed", [CLAUDE, TWO_ACCOUNTS]),
      ...drawn,
      words: words({ percent: "used" }),
      width: 37,
      window: {},
    }).map(lineText);
    expect(lines).toEqual([
      "Claude    7d   ████  88% used    3.2d",
      // An error takes the reset's place, cut to the line.
      "Copilot…  30d  ██░░  60% used  Timed…",
      // A row without a reset time.
      "Copilot…  30d  ░░░░  10% used        ",
    ]);
  });

  it("shows the error next to the rows kept from before, collapsed and on the status line", () => {
    const expired = { ...CLAUDE, error: { code: "login_expired" } } as const;
    const collapsed = collapsedLines({
      groups: groups("collapsed", [expired]),
      ...drawn,
      width: 50,
      window: {},
    });
    expect(collapsed.map(lineText)).toEqual(["Claude    7d   █░░░░░░░░░  12%  Sign in again"]);
    const status = statusInput([expired]);
    expect(
      ["full", "numbers"].map((level) =>
        lineText(statusLayout(status, 200, 0, level as "full").shown[0]!),
      ),
    ).toEqual(["Claude █░░░░ 12% Sign in again", "Claude 12% ⚠"]);
    expect(lineText(bigStatusLine(status)!)).toBe("Claude 7d █░░░░░░░░░ 12% left · Sign in again");
  });

  it("shows the error of a provider with several accounts on the big bar and the status line", () => {
    const input = statusInput([TWO_ACCOUNTS]);
    expect(lineText(bigStatusLine(input)!)).toBe(
      "Copilot (work) 30d ████░░░░░░ 40% left · Timed out",
    );
    expect(statusLayout(input, 30, 0, "auto").shown.map(lineText)).toEqual([
      "Copilot (work) 40% ⚠",
    ]);
    // Cut short, the line keeps the error's mark.
    expect(statusLayout(input, 9, 0, "auto").shown.map(lineText)).toEqual(["C… ⚠"]);
  });

  it("cuts the big bar to the status line's room, keeping the error's mark", () => {
    const expired = statusInput([{ ...CLAUDE, error: { code: "login_expired" } }]);
    expect([40, 30].map((width) => lineText(bigStatusLine(expired, width)!))).toEqual([
      "Claude 7d █░░░░░░░░░ 12% left · Sign in…",
      "Claude 7d █░░░░░░░░░ 12% le… ⚠",
    ]);
    expect(lineText(bigStatusLine(statusInput([ROUTER]), 8)!)).toBe("OpenR… ⚠");
  });

  it("cuts the first provider short when it does not fit, so the arrows stay", () => {
    const layout = statusLayout(statusInput(), 14, 0, "auto");
    expect([layout.shown.map(lineText), layout.hiddenAfter]).toEqual([["Clau… 12%"], 2]);
  });

  it("measures the status line in terminal columns", () => {
    const wide = provider("kimi", "月之暗面", [
      row("kimi.week", { window: "week", percentRemaining: 70 }),
    ]);
    const layout = statusLayout(statusInput([wide, CLAUDE]), 24, 0, "numbers");
    expect([layout.shown.map(lineText), layout.hiddenAfter]).toEqual([["月之暗面 70%"], 1]);
  });

  it.each([
    { room: 200, level: "full", first: "Claude █░░░░ 12% 3.2d", shown: 3 },
    { room: 75, level: "bar", first: "Claude █░░░░ 12%", shown: 3 },
    { room: 70, level: "numbers", first: "Claude 12%", shown: 3 },
    { room: 40, level: "numbers", first: "Claude 12%", shown: 1 },
  ])(
    "fits the status line in $room columns at the $level level",
    ({ room, level, first, shown }) => {
      const layout = statusLayout(statusInput(), room, 0, "auto");
      expect(layout.level).toBe(level);
      expect(layout.shown.map(lineText)[0]).toBe(first);
      // Every provider shows its least-left row; the rest wait behind "+N ›".
      expect([layout.shown.length, layout.hiddenAfter]).toEqual([shown, 3 - shown]);
    },
  );

  it("keeps the +N marker when no provider fits in the room", () => {
    // Seven providers in two columns: too narrow for even a cut name next to "+7 ›".
    const seven = [CLAUDE, ZEN, ROUTER, CLAUDE, ZEN, ROUTER, CLAUDE];
    const layout = statusLayout(statusInput(seven), 2, 0, "auto");
    expect([layout.shown, layout.hiddenAfter]).toEqual([[], 7]);
    expect(statusMarkers(layout)).toEqual({ before: "", after: "+7 ›" });
    // Scrolled: the back marker shows too.
    expect(statusMarkers(statusLayout(statusInput(seven), 2, 3, "auto"))).toEqual({
      before: "‹ ",
      after: "+4 ›",
    });
  });

  it("puts a space before the +N marker after the shown providers", () => {
    expect(statusMarkers(statusLayout(statusInput(), 40, 1, "auto"))).toEqual({
      before: "‹ ",
      after: " +1 ›",
    });
    expect(statusMarkers(statusLayout(statusInput(), 200, 0, "auto"))).toEqual({
      before: "",
      after: "",
    });
  });

  it("measures the whole status line at one level", () => {
    const input = statusInput();
    for (const level of ["full", "bar", "reset", "numbers"] as const) {
      const whole = statusLayout(input, 1000, 0, level)
        .shown.map(lineText)
        .join(input.layout.separator);
      expect(statusLineWidth(input, level)).toBe(whole.length);
    }
  });

  it("scrolls the status line, keeping room for the markers", () => {
    const layout = statusLayout(statusInput(), 40, 1, "auto");
    expect([layout.start, layout.shown.map(lineText), layout.hiddenAfter]).toEqual([
      1,
      ["OpenCode Zen $1,240.50 left"],
      1,
    ]);
  });

  it("names a provider's account on the status line only when it shows several", () => {
    const copilot = (account: string, percentRemaining: number) =>
      row("copilot.allowance", { account, label: "Plan", percentRemaining });
    const segments = (rows: QuotaRow[]) =>
      statusLayout(statusInput([provider("copilot", "Copilot", rows)]), 200, 0, "auto").shown.map(
        lineText,
      );
    expect(segments([copilot("work", 40)])).toEqual(["Copilot ██░░░ 40%"]);
    expect(segments([copilot("work", 40), copilot("home", 90)])).toEqual([
      "Copilot (work) ██░░░ 40%",
      "Copilot (home) █████ 90%",
    ]);
  });

  it("draws the one-provider status line with a big bar", () => {
    expect(lineText(bigStatusLine(statusInput())!)).toBe("Claude 7d █░░░░░░░░░ 12% left · 3.2d");
    // Without a percent row it shows the error (or value) instead of a bar.
    expect(lineText(bigStatusLine(statusInput([ROUTER]))!)).toBe("OpenRouter Sign in again");
    expect(bigStatusLine(statusInput([]))).toBeUndefined();
  });

  it("adds runs out in each place only where it is on, for a limit used faster than it refills", () => {
    // The weekly limit has 12% left with 45% of its week still to come; the 5h one has spare.
    const base = { layout: display.layout, words: DEFAULT_WORDS, nowMs: NOW, window: {} };
    const sidebar = (runsOut: boolean) =>
      sidebarLines({ ...base, groups: groups("sidebar", [CLAUDE]), width: 40, runsOut });
    const status = { ...statusInput([CLAUDE]), runsOut: true };
    expect({
      sidebar: sidebar(true).map(lineText),
      off: sidebar(false).length,
      collapsed: collapsedLines({
        ...base,
        groups: groups("collapsed", [CLAUDE]),
        width: 40,
        runsOut: true,
      }).map(lineText),
      status: lineText(statusLayout(status, 200, 0, "full").shown[0]!),
      big: lineText(bigStatusLine(status)!),
      plain: plainLines({ ...base, groups: groups("toast", [CLAUDE]), runsOut: true }),
    }).toEqual({
      sidebar: [
        "Claude",
        " 5h ████████████░░░░░░░░  58% 2h 14m",
        " 7d ██░░░░░░░░░░░░░░░░░░  12%   3.2d",
        "    runs out in 13h",
      ],
      off: 3,
      collapsed: ["Claude    7d   █░░░░░░░░░  12%    3.2d", "          runs out in 13h"],
      status: "Claude █░░░░ 12% 3.2d (runs out in 13h)",
      big: "Claude 7d █░░░░░░░░░ 12% left · 3.2d · runs out in 13h",
      plain: [
        "Claude 5h           58% left      2h 14m",
        "Claude Weekly       12% left      3.2d  runs out in 13h",
      ],
    });
  });

  it("with used words, fills every bar by the share used and says the word wherever no title says it", () => {
    const used = words({ percent: "used" });
    const base = { layout: display.layout, words: used, nowMs: NOW, window: {} };
    const status = { ...statusInput([CLAUDE]), words: used };
    const toastOf = (toastLayout: ToastLayout) =>
      toastLines({ ...base, groups: groups("toast", [CLAUDE]), toastLayout, room: 54 }).map(
        lineText,
      );
    expect({
      // The expanded panel's title says "used", so its rows stay bare.
      title: sidebarTitle(used),
      sidebar: sidebarLines({ ...base, groups: groups("sidebar", [CLAUDE]), width: 40 }).map(
        lineText,
      ),
      collapsedTitle: collapsedTitle(groups("collapsed", [CLAUDE])),
      collapsed: collapsedLines({ ...base, groups: groups("collapsed", [CLAUDE]), width: 40 }).map(
        lineText,
      ),
      status: lineText(statusLayout(status, 200, 0, "full").shown[0]!),
      big: lineText(bigStatusLine(status)!),
      grouped: toastOf("grouped"),
      detailed: toastOf("detailed"),
      plain: plainLines({ ...base, groups: groups("toast", [CLAUDE]) }),
    }).toMatchInlineSnapshot(`
      {
        "big": "Claude 7d █████████░ 88% used · 3.2d",
        "collapsed": [
          "Claude    7d   ██████░  88% used    3.2d",
        ],
        "collapsedTitle": "▶ Quota (1 provider)",
        "detailed": [
          "Claude",
          "5h                                              2h 14m",
          "██████████████████░░░░░░░░░░░░░░░░░░░░░░░░░░  42% used",
          "7d                                                3.2d",
          "███████████████████████████████████████░░░░░  88% used",
        ],
        "grouped": [
          "Claude",
          "  5h ████████░░░░░░░░░░░░  42% used  2h 14m",
          "  7d ██████████████████░░  88% used  3.2d",
        ],
        "plain": [
          "Claude 5h           42% used      2h 14m",
          "Claude Weekly       88% used      3.2d",
        ],
        "sidebar": [
          "Claude",
          " 5h ████████░░░░░░░░░░░░  42% 2h 14m",
          " 7d ██████████████████░░  88%   3.2d",
        ],
        "status": "Claude ████░ 88% used 3.2d",
        "title": "▼ Quota used",
      }
    `);
  });

  /** A toast of `providers` `room` columns wide, with runs out in, as plain lines. */
  const toast = (
    toastLayout: ToastLayout,
    room: number,
    providers = [CLAUDE],
    change: Partial<ToastInput> = {},
  ) =>
    toastLines({
      groups: groups("toast", providers),
      words: DEFAULT_WORDS,
      nowMs: NOW,
      layout: display.layout,
      colors: display.colors,
      toastLayout,
      room,
      runsOut: true,
      ...change,
    }).map(lineText);
  const tokens = { sessionTokens: { input: 12_300, cachedInput: 0, output: 2_100 } };
  /** A row without a window and a long name. */
  const PREMIUM = provider("copilot", "Copilot", [
    row("copilot.premium", {
      label: "Premium requests",
      percentRemaining: 80,
      resetsAt: at((18 * 24 * 60 + 10 * 60 + 33) * MINUTE),
    }),
  ]);
  const widest = (lines: string[]) => Math.max(...lines.map(columnsOf));

  it("groups a toast's rows under each provider, by their short window names, with wide bars", () => {
    const lines = toast("grouped", 54, [CLAUDE, ZEN, ROUTER, TWO_ACCOUNTS], tokens);
    expect(lines).toEqual([
      "Claude",
      "  5h  ████████████░░░░░░░░  58% left  2h 14m",
      "  7d  ██░░░░░░░░░░░░░░░░░░  12% left  3.2d",
      "      runs out in 13h",
      "OpenCode Zen",
      // A row without a bar: its value 2 columns after a name longer than the name column.
      "  Balance  $1,240.50 left",
      "OpenRouter  Sign in again",
      "Copilot (work)  Timed out",
      "  30d ████████░░░░░░░░░░░░  40% left",
      "Copilot (home)",
      "  30d ██████████████████░░  90% left",
      "Session  12.3K in · 2.10K out",
    ]);
    expect(widest(lines)).toBeLessThanOrEqual(54);
  });

  it("lays a detailed toast out like v5: two lines per row and a bar as wide as the toast", () => {
    const lines = toast("detailed", 54, [CLAUDE, ZEN, ROUTER, TWO_ACCOUNTS], tokens);
    expect(lines).toEqual([
      "Claude",
      `5h${" ".repeat(46)}2h 14m`,
      `${"█".repeat(26)}${"░".repeat(18)}  58% left`,
      `7d${" ".repeat(48)}3.2d`,
      `${"█".repeat(5)}${"░".repeat(39)}  12% left`,
      "runs out in 13h",
      "",
      "OpenCode Zen",
      `Balance${" ".repeat(33)}$1,240.50 left`,
      "",
      "OpenRouter",
      "Sign in again",
      "",
      "Copilot (work)",
      "Timed out",
      "30d",
      `${"█".repeat(18)}${"░".repeat(26)}  40% left`,
      "",
      "Copilot (home)",
      "30d",
      `${"█".repeat(40)}${"░".repeat(4)}  90% left`,
      "",
      `Session${" ".repeat(27)}12.3K in · 2.10K out`,
    ]);
    expect(lines.map(columnsOf).filter((width) => width !== 54 && width > 20)).toEqual([]);
  });

  it("fits both toast layouts in a narrow toast, cutting long names with …", () => {
    const narrow = {
      grouped: toast("grouped", 38, [PREMIUM, CLAUDE]),
      detailed: toast("detailed", 38, [PREMIUM, CLAUDE]),
    };
    expect(narrow).toEqual({
      grouped: [
        "Copilot",
        "  Premium…  ██████░░  80% left  18.4d",
        "Claude",
        "  5h        █████░░░  58% left  2h 14m",
        "  7d        █░░░░░░░  12% left  3.2d",
        "            runs out in 13h",
      ],
      detailed: [
        "Copilot",
        `Premium requests${" ".repeat(17)}18.4d`,
        `${"█".repeat(22)}${"░".repeat(6)}  80% left`,
        "",
        "Claude",
        `5h${" ".repeat(30)}2h 14m`,
        `${"█".repeat(16)}${"░".repeat(12)}  58% left`,
        `7d${" ".repeat(32)}3.2d`,
        `${"█".repeat(3)}${"░".repeat(25)}  12% left`,
        "runs out in 13h",
      ],
    });
    for (const room of [38, 30, 22]) {
      for (const layout of ["grouped", "detailed"] as const) {
        const lines = toast(layout, room, [PREMIUM, CLAUDE, ROUTER]);
        expect(widest(lines), `${layout} ${room}`).toBeLessThanOrEqual(room);
        expect(lines.filter((line) => line !== line.trimEnd())).toEqual([]);
      }
    }
    // Without room for 3 cells, a grouped row has no bar.
    expect(toast("grouped", 24, [CLAUDE])).toEqual([
      "Claude",
      "  5h  58% left  2h 14m",
      "  7d  12% left  3.2d",
      "     runs out in 13h",
    ]);
  });

  it("shows no toast bar with bars off: the percent alone, at the right in a detailed toast", () => {
    const barsOff = { layout: { ...display.layout, bar: "none" as const }, runsOut: false };
    expect({
      grouped: toast("grouped", 54, [CLAUDE], barsOff),
      detailed: toast("detailed", 54, [CLAUDE], barsOff),
    }).toEqual({
      grouped: ["Claude", "  5h  58% left  2h 14m", "  7d  12% left  3.2d"],
      detailed: [
        "Claude",
        `5h${" ".repeat(46)}2h 14m`,
        "58% left".padStart(54),
        `7d${" ".repeat(48)}3.2d`,
        "12% left".padStart(54),
      ],
    });
  });

  it("lays full row names out in every place with rowNames full", () => {
    const full = { ...drawn, words: words({ rowNames: "full" }) };
    const of = (surface: Surface) => groups(surface, [CLAUDE]);
    const toastOf = (toastLayout: ToastLayout) =>
      toast(toastLayout, 30, [CLAUDE], { words: full.words, runsOut: false });
    expect({
      sidebar: sidebarLines({ ...full, groups: of("sidebar"), width: 40 }).map(lineText),
      collapsed: collapsedLines({ ...full, groups: of("collapsed"), width: 40, window: {} }).map(
        lineText,
      ),
      statusLine: lineText(bigStatusLine({ ...full, groups: of("statusLine"), window: {} })!),
      grouped: toastOf("grouped"),
      detailed: toastOf("detailed"),
    }).toEqual({
      sidebar: [
        "Claude",
        " 5h     ████████████░░░░░░░░  58% 2h 14m",
        " Weekly ██░░░░░░░░░░░░░░░░░░  12%   3.2d",
      ],
      collapsed: ["Claude    Wee… █░░░░░░░░░  12%    3.2d"],
      statusLine: "Claude Weekly █░░░░░░░░░ 12% left · 3.2d",
      grouped: ["Claude", "  5h     ██░  58% left  2h 14m", "  Weekly ░░░  12% left  3.2d"],
      detailed: [
        "Claude",
        `5h${" ".repeat(22)}2h 14m`,
        `${"█".repeat(12)}${"░".repeat(8)}  58% left`,
        `Weekly${" ".repeat(20)}3.2d`,
        `${"█".repeat(2)}${"░".repeat(18)}  12% left`,
      ],
    });
  });

  it.each([
    ["Academic Researchers Plus", "OpenAI (Academic Researchers Plus)"],
    ["a".repeat(60), `OpenAI (${"a".repeat(32)}…`],
  ])("keeps the 5h and weekly labels distinct after %s in plain text", (account, title) => {
    const openai = provider("openai", "OpenAI", [
      row("openai.five_hour", { account, label: "5h", window: "five_hour", percentRemaining: 67 }),
      row("openai.weekly", { account, label: "Weekly", window: "week", percentRemaining: 85 }),
    ]);
    expect(
      plainLines({ groups: groups("toast", [openai]), words: DEFAULT_WORDS, nowMs: NOW }),
    ).toEqual([`${title} 5h     67% left`, `${title} Weekly 85% left`]);
  });

  it("writes plain lines for the Web and terminal /quota text, errors and session tokens last", () => {
    expect(
      plainLines({
        groups: groups("toast"),
        words: DEFAULT_WORDS,
        nowMs: NOW,
        sessionTokens: { input: 12_300, cachedInput: 0, output: 2_100 },
      }),
    ).toEqual([
      "Claude 5h           58% left      2h 14m",
      "Claude Weekly       12% left      3.2d",
      "OpenCode Zen Balan… $1,240.50 left",
      "OpenRouter          Sign in again",
      "Session  12.3K in · 2.10K out",
    ]);
  });
});

describe("rounded quota bars", () => {
  it.each(["rounded-blocks", "rounded-shades"] as const)(
    "keeps %s caps inside the column budget and colors each cell by its share",
    (shape) => {
      const glyph = shape === "rounded-blocks" ? "█" : "▓";
      for (const width of [0, 1, 2, 3, 5, 10, 20]) {
        for (const remaining of [0, 30, 70, 100]) {
          for (const percent of ["left", "used"] as const) {
            const words = { ...DEFAULT_WORDS, percent };
            const share = percent === "used" ? 100 - remaining : remaining;
            const filled = Math.round((width * share) / 100);
            const segments = barSegments(shape, remaining, width, undefined, words);
            const cells = segments.flatMap(({ text, role, percent }) =>
              [...text].map((char) => ({ char, role, percent })),
            );
            expect(columnsOf(lineText({ id: "", segments }))).toBe(width);
            expect(cells).toEqual(
              Array.from({ length: width }, (_, i) => ({
                char:
                  width >= 2 && i === 0
                    ? "\uE0B6"
                    : width >= 2 && i === width - 1
                      ? "\uE0B4"
                      : i < filled
                        ? glyph
                        : "░",
                role: i < filled ? "bar" : "empty",
                percent: remaining,
              })),
            );
          }
        }
      }
    },
  );

  it.each(["rounded-blocks", "rounded-shades"] as const)(
    "turns the %s marker around with used and protects both caps",
    (shape) => {
      for (const width of [0, 1, 2, 3, 5, 10, 20]) {
        for (const percent of ["left", "used"] as const) {
          for (const even of [0, 30, 100]) {
            const segments = barSegments(shape, 70, width, even, { ...DEFAULT_WORDS, percent });
            const text = lineText({ id: "", segments });
            expect(columnsOf(text)).toBe(width);
            if (width < 3) expect(text).not.toContain("┃");
            else {
              const mark = Math.round(((percent === "used" ? 100 - even : even) * width) / 100);
              expect(text.indexOf("┃")).toBe(Math.max(1, Math.min(width - 2, mark)));
              expect(text).toMatch(/^\uE0B6[^┃]*┃[^┃]*\uE0B4$/u);
            }
          }
        }
      }
    },
  );
});

describe("expanded sidebar dividers", () => {
  const view = { nowMs: NOW, width: 40, open: true };
  const rule = "─".repeat(view.width);
  it("puts a lone divider immediately below the header with no blank rows", () => {
    const display = defaultSettings();
    display.sidebar.providerOrder = ["---"];
    const { title, lines } = sidebarPanel(snapshot([CLAUDE]), display, view);
    expect([title, ...lines.slice(0, 2).map(lineText)]).toEqual(["▼ Quota left", rule, "Claude"]);
    expect(lines[0].segments).toEqual([{ role: "separator", text: rule }]);
  });

  it("replaces gaps, collapses hidden, filtered and offline sections and suppresses trailing rules", () => {
    const display = defaultSettings();
    display.layout.providerGap = 2;
    display.sidebar.providerOrder = [
      "---",
      "anthropic",
      "---",
      "---",
      "away",
      "---",
      "openrouter",
      "---",
      "copilot",
      "---",
      "opencode",
      "---",
    ];
    display.sidebar.hidden = ["openrouter"];
    display.words.onlyCurrentModel = true;
    const data = snapshot([ZEN, TWO_ACCOUNTS, ROUTER, CLAUDE], {
      currentModelProviderIds: ["anthropic", "openrouter", "opencode"],
    });
    const { lines } = sidebarPanel(data, display, view);
    expect(lines.map((line) => line.id || lineText(line))).toEqual([
      rule,
      "anthropic",
      "anthropic.five_hour",
      "anthropic.weekly",
      "anthropic.weekly", // The pace warning belongs above the divider too.
      rule,
      "opencode",
      "opencode.balance",
    ]);
    expect(lineText(lines[4])).toContain("runs out in 13h");
    display.sidebar.hidden.push("anthropic", "opencode");
    expect(sidebarPanel(data, display, view).lines).toEqual([]);
  });

  it("keeps accounts together and leaves other surfaces and CLI output alone", () => {
    const display = defaultSettings();
    const data = snapshot([TWO_ACCOUNTS, ZEN]);
    display.sidebar.providerOrder = ["copilot", "---"];
    const lines = sidebarPanel(data, display, view).lines.map(lineText);
    expect(lines.filter((line) => line === rule)).toHaveLength(1);
    expect(lines.slice(-3, -1)).toEqual([rule, "OpenCode Zen"]);
    const text = [
      ...sidebarPanel(data, display, { ...view, open: false }).lines.map(lineText),
      ...statusLayout(statusLineInput(data, display, NOW), 200, 0, "full").shown.map(lineText),
      ...toastLines(toastInput(data, display, view)).map(lineText),
      ...plainLines({
        groups: visibleGroups(data, display, "sidebar", display.words),
        words: display.words,
        nowMs: NOW,
      }),
    ];
    for (const line of text) expect(line).not.toMatch(/---|─{3}/u);
  });
});

describe("subscription plan labels", () => {
  const PLANS = provider("openai", "OpenAI", [
    row("openai.personal", {
      account: "Personal (Plus)",
      accountWithoutPlan: "Personal",
      label: "5h",
      window: "five_hour",
      percentRemaining: 40,
    }),
    row("openai.work", {
      account: "Work (Plus)",
      accountWithoutPlan: "Work",
      label: "5h",
      window: "five_hour",
      percentRemaining: 82,
    }),
    row("openai.backup", {
      account: "Backup (Plus)",
      accountWithoutPlan: "Backup",
      label: "5h",
      window: "five_hour",
      percentRemaining: 96,
    }),
  ]);

  it("hides the repeated plan on the sidebar only, keeping aliases and the Limits tab", () => {
    const display = defaultSettings();
    const data = snapshot([PLANS]);
    const sidebar = () => sidebarPanel(data, display, { nowMs: NOW, width: 40, open: true });
    expect(sidebar().lines.map(lineText)).toContain("OpenAI (Personal (Plus))");
    expect(sidebar().lines.map(lineText)).toContain("OpenAI (Work (Plus))");
    display.sidebar.showPlan = false;
    const lines = sidebar().lines.map(lineText);
    expect(lines).toEqual(
      expect.arrayContaining(["OpenAI (Personal)", "OpenAI (Work)", "OpenAI (Backup)"]),
    );
    expect(lines.join("\n")).not.toMatch(/Plus|\(Plus\)/u);
    // The status line has its own switch and keeps its plan.
    const status = statusLayout(statusLineInput(data, display, NOW), 200, 0, "full").shown.map(
      lineText,
    );
    expect(status.join("\n")).toContain("Personal (Plus)");
    // The Limits tab always names the plan.
    const limits = limitsLines({ snapshot: data, display, nowMs: NOW, width: 80 })
      .map(lineText)
      .join("\n");
    expect(limits).toContain("Personal (Plus)");
  });

  it("hides the repeated plan on the status line only, keeping aliases", () => {
    const display = defaultSettings();
    const data = snapshot([PLANS]);
    display.statusLine.showPlan = false;
    const status = statusLayout(statusLineInput(data, display, NOW), 200, 0, "full").shown.map(
      lineText,
    );
    const text = status.join(" · ");
    expect(text).toContain("OpenAI (Personal)");
    expect(text).toContain("OpenAI (Work)");
    expect(text).not.toMatch(/Plus/u);
    expect(
      sidebarPanel(data, display, { nowMs: NOW, width: 40, open: true }).lines.map(lineText),
    ).toContain("OpenAI (Personal (Plus))");
  });

  it("keeps parenthesized aliases and the Codex CLI source when hiding plans", () => {
    const names = [
      "[OpenAI Work (EU)]",
      "[OpenAI Personal (Team)] (Plus)",
      "[OpenAI Office] (Codex CLI, Plus)",
      "[OpenAI] (Codex CLI, Pro)",
    ];
    const { rows } = rowsFromProviderResult(
      "openai",
      answer(...names.map((name) => ({ name, rows: [percentRow("five_hour", "5h", 50)] }))),
    );
    const data = snapshot([provider("openai", "OpenAI", rows)]);
    const display = defaultSettings();
    display.sidebar.showPlan = false;
    const lines = sidebarPanel(data, display, { nowMs: NOW, width: 48, open: true }).lines.map(
      lineText,
    );
    expect(lines).toEqual(
      expect.arrayContaining([
        "OpenAI (Work (EU))",
        "OpenAI (Personal (Team))",
        "OpenAI (Office (Codex CLI))",
        "OpenAI (Codex CLI)",
      ]),
    );
  });

  it("keeps both account titles when hiding their plans would make them identical", () => {
    const data = snapshot([
      provider("openai", "OpenAI", [
        row("openai.five_hour", {
          account: "Work (Plus)",
          accountWithoutPlan: "Work",
          percentRemaining: 25,
        }),
        row("openai.five_hour", {
          account: "Work (Pro)",
          accountWithoutPlan: "Work",
          percentRemaining: 70,
        }),
      ]),
    ]);
    const display = defaultSettings();
    display.sidebar.showPlan = false;
    display.statusLine.showPlan = false;
    const sidebar = sidebarPanel(data, display, { nowMs: NOW, width: 40, open: true });
    const status = statusLayout(statusLineInput(data, display, NOW), 200, 0, "full");
    for (const title of ["OpenAI (Work (Plus))", "OpenAI (Work (Pro))"]) {
      expect(sidebar.lines.map(lineText)).toContain(title);
      expect(status.shown.map(lineText).join(" ")).toContain(title);
    }
  });

  it("hides the plan on an error heading even when all its rows are hidden", () => {
    const data = snapshot([{ ...PLANS, rows: PLANS.rows.slice(0, 1), error: { code: "timeout" } }]);
    const display = defaultSettings();
    display.sidebar.showPlan = false;
    display.sidebar.hidden = ["openai.personal"];
    expect(visibleGroups(data, display, "sidebar", display.words)[0]?.title).toBe(
      "OpenAI (Personal)",
    );
  });

  it("keeps custom provider account labels untouched", () => {
    const custom = provider("quota-providers", "Custom providers", [
      row("quota-providers.custom.team.balance", {
        account: "Team (EU)",
        label: "Balance",
        type: "balance",
        percentRemaining: 50,
      }),
    ]);
    const display = defaultSettings();
    display.sidebar.showPlan = false;
    const lines = sidebarPanel(snapshot([custom]), display, {
      nowMs: NOW,
      width: 40,
      open: true,
    }).lines.map(lineText);
    expect(lines.join("\n")).toContain("Team (EU)");
  });
});
