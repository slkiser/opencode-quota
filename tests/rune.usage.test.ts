import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import {
  answer,
  first,
  host,
  keyed,
  named,
  nodes,
  props,
  settle,
  type Tree,
} from "./helpers/rune-host.js";
import { REPORT } from "./helpers/usage-report.js";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});
const text = (tree: Tree) =>
  nodes(tree)
    .map((node) => node.text)
    .join(" ");
async function loaded(report = REPORT) {
  const h = host();
  h.calls[0].finish(answer("OpenAI"));
  await settle();
  h.commands.usage.run();
  h.call("usage").reply({ report });
  await settle();
  return h;
}
describe("Rune usage dialog", () => {
  it("renders three text tabs and changes the pressed tab without reloading the active one", async () => {
    const h = await loaded();
    const tabs = () => keyed(h.status(), "views").children!;
    expect(tabs().map(({ text, pressed }) => [text, pressed])).toEqual([
      ["Limits", false],
      ["Cost", true],
      ["Tokens", false],
    ]);
    const count = h.calls.length;
    keyed(h.status(), "view.cost").onPress!();
    expect(h.calls).toHaveLength(count);
    keyed(h.status(), "view.tokens").onPress!();
    expect(tabs().map((tab) => tab.pressed)).toEqual([false, false, true]);
    keyed(h.status(), "view.limits").onPress!();
    expect(tabs().map((tab) => tab.pressed)).toEqual([true, false, false]);
    h.dispose();
  });
  it("keeps sibling keys unique throughout the dialog including Rune's default pill key", async () => {
    const h = await loaded();
    const usage = h.status();
    h.commands.quota.run();
    for (const tree of [usage, h.status()]) {
      for (const node of nodes(tree)) {
        const keys = (node.children ?? []).map((child) => child.key).filter(Boolean);
        expect(new Set(keys).size, keys.join(", ")).toBe(keys.length);
        expect(keys).not.toContain("pill");
      }
    }
    h.dispose();
  });
  it("scrolls the date row below the bars as a single column with space for the labels", async () => {
    const h = await loaded();
    const plot = keyed(h.status(), "plot");
    expect(plot.scrollX).toBe(true);
    expect(plot.children).toHaveLength(1);
    const inner = keyed(plot, "plot.inner");
    expect(inner).toMatchObject({ kind: "col", gap: 4 });
    const [bars, ticks] = inner.children!;
    expect(bars).toMatchObject({ kind: "row", w: inner.w });
    expect(ticks).toMatchObject({ kind: "row", w: inner.w });
    expect(ticks.children?.map((node) => node.text)).toEqual(["Oct 25", "Oct 26", "Oct 27"]);
    expect(Number(plot.h)).toBeGreaterThanOrEqual(Number(bars.h) + 22);
    h.dispose();
  });
  it("rounds floating-point costs in both the daily tooltip and selected summary", async () => {
    const report = structuredClone(REPORT);
    report.models[0].days[0].costUsd = 0.24150000000000002;
    report.models[1].days[0].date = "2026-10-25";
    report.models[1].days[0].costUsd = 0.046799999999999994;
    const h = await loaded(report);
    const bar = keyed(h.status(), "day.2026-10-25");
    const summary = "2026-10-25 · Anthropic $0.2415 · OpenAI $0.0468 · Total $0.2883";
    expect(bar.help).toBe(summary);
    expect(bar.label).toBe(summary);
    bar.onPress!();
    expect(named(h.status(), summary)).toBeDefined();
    h.dispose();
  });
  it("opens Cost directly, refreshes both sources and opens the native Settings page", async () => {
    const h = await loaded();
    expect(h.open).toHaveBeenCalledWith("quota");
    expect(h.call("usage")).toMatchObject({
      input: { range: "7d" },
      options: { directory: "/one", server: "local" },
    });
    expect(keyed(h.status(), "view.cost").pressed).toBe(true);
    expect(text(h.status())).toMatch(
      /\$8.00.*5 sessions.*20.0%.*no price.*Requests\s+1,234.*Cache savings.*\$1.50/u,
    );
    named(h.status(), "Refresh").onPress!();
    expect(h.call("refresh").input).toEqual({ sessionID: "a", reason: "manual" });
    expect(h.calls.filter((c) => c.method === "usage")).toHaveLength(2);
    expect(text(h.status())).toMatch(/Reading OpenCode.*7 days.*\$8.00/u);
    h.call("usage").fail("history unavailable");
    await settle();
    expect(text(h.status())).toContain("history unavailable");
    named(h.status(), "Settings").onPress!();
    expect(h.close).toHaveBeenCalled();
    expect(h.openSettings).toHaveBeenCalledWith("quota");
    h.commands.quota.run();
    expect(keyed(h.status(), "view.limits").pressed).toBe(true);
    h.dispose();
  });
  it("drops earlier tab, scope, range and route answers including late errors", async () => {
    const h = await loaded();
    keyed(h.status(), "range.30d").onPress!();
    const a = h.call("usage");
    expect(a.input).toEqual({ range: "30d" });
    keyed(h.status(), "scope.session").onPress!();
    const b = h.call("usage");
    expect(b.input).toEqual({ range: "session", sessionID: "a", subagents: false });
    expect(text(h.status())).toContain("The whole session");
    keyed(h.status(), "scope.tree").onPress!();
    const c = h.call("usage");
    expect(c.input).toEqual({ range: "session", sessionID: "a" });
    keyed(h.status(), "view.tokens").onPress!();
    const d = h.call("usage");
    expect(d).not.toBe(c);
    d.reply({ report: REPORT });
    c.fail("stale");
    b.fail("stale");
    a.reply({ report: { ...REPORT, models: [] } });
    await settle();
    expect(text(h.status())).toMatch(/5.00K.*processed tokens/u);
    expect(text(h.status())).not.toContain("stale");
    keyed(h.status(), "scope.all").onPress!();
    const old = h.call("usage");
    h.route({ ...first, id: "b", directory: "/two" });
    expect(h.call("usage").options).toMatchObject({ directory: "/two" });
    old.reply({ report: REPORT });
    await settle();
    expect(text(h.status())).not.toContain("5.00K");
    h.commands.quota.run();
    h.call("usage").fail("late");
    await settle();
    expect(text(h.status())).not.toContain("late");
    h.commands.usage.run();
    h.dispose();
    const count = h.redraw.mock.calls.length;
    h.call("usage").reply({ report: REPORT });
    await settle();
    expect(h.redraw).toHaveBeenCalledTimes(count);
  });
  it("rejects invalid calendar dates, reversed ranges and missing sessions without issuing requests", async () => {
    const h = host(null);
    h.commands.usage.run();
    keyed(h.status(), "scope.session").onPress!();
    expect(text(h.status())).toContain("Open a session");
    keyed(h.status(), "scope.all").onPress!();
    for (const range of ["today", "24h", "7d", "30d", "90d", "all"]) {
      keyed(h.status(), "range." + range).onPress!();
      expect(h.call("usage").input).toEqual({ range });
    }
    const last = h.call("usage");
    keyed(h.status(), "range.between").onPress!();
    const from = keyed(h.status(), "range.from").editor!,
      to = keyed(h.status(), "range.to").editor!;
    from.type("2026-02-29");
    to.type("2026-03-02");
    expect(keyed(h.status(), "range.from").invalid).toBe(true);
    from.type("2026-03-03");
    expect(text(h.status())).toContain("Pick two dates");
    expect(h.call("usage")).toBe(last);
    from.type("2026-03-01");
    const request = h.call("usage");
    expect(request.input).toEqual({ range: "between", from: "2026-03-01", to: "2026-03-02" });
    to.type("");
    request.reply({ report: REPORT });
    await settle();
    expect(text(h.status())).not.toContain("$8.00");
    expect(h.editors).toHaveLength(2);
    h.dispose();
  });
  it("stacks proportional daily series, selects exact day totals, and resizes the plot in both directions", async () => {
    const report = structuredClone(REPORT);
    report.models[1].days[0].date = "2026-10-25";
    const h = await loaded(report);
    const widths = [];
    for (const width of [1280, 640, 1280]) {
      h.strip({ ...props, width });
      const plot = keyed(h.status(), "plot");
      widths.push(plot.w);
      expect(Number(plot.w)).toBeLessThan(width - 64);
      const bar = keyed(plot, "day.2026-10-25");
      expect(bar.children?.map((n) => n.h)).toEqual([52.8, 52.8]);
      expect(bar.children![0].fill).not.toEqual(bar.children![1].fill);
      expect(bar.help).toMatch(/Anthropic \$2.*OpenAI \$2.*Total \$4/u);
      bar.onPress!();
      expect(text(h.status())).toMatch(/Oct 25.*Oct 26.*Oct 27.*2026-10-25.*Total \$4/u);
    }
    expect(widths[0]).toEqual(widths[2]);
    expect(Number(widths[0])).toBeGreaterThan(Number(widths[1]));
    h.dispose();
  });
  it("filters provider totals and opens a model's daily chart, token and cost bars, cache hit and per-million price", async () => {
    const h = await loaded();
    keyed(h.status(), "filter.openai").onPress!();
    expect(text(h.status())).toMatch(/\$2.00.*4 sessions.*Requests\s+234/u);
    expect(text(h.status())).not.toContain("Cache savings");
    named(h.status(), "Provider").onPress!();
    expect(keyed(h.status(), "breakdown.openai")).toBeDefined();
    named(h.status(), "Day").onPress!();
    expect(keyed(h.status(), "breakdown.2026-10-27")).toBeDefined();
    named(h.status(), "Model").onPress!();
    keyed(h.status(), "breakdown.openai\nsol").onPress!();
    expect(text(h.status())).toMatch(
      /Back.*sol.*Cost per 1M tokens.*\$666.67.*Cache hit.*Daily cost.*Tokens by type.*Cost by type/u,
    );
    named(h.status(), "Back").onPress!();
    expect(text(h.status())).toContain("Breakdown");
    h.dispose();
  });
  it("keeps exact request counts without tokens, including a picked provider, and the one-day note", async () => {
    const h = await loaded({ ...REPORT, models: [], days: REPORT.days.slice(0, 1) });
    expect(text(h.status())).toMatch(/two or more days.*Requests\s+1,234/u);
    keyed(h.status(), "filter.openai").onPress!();
    expect(text(h.status())).toMatch(/Requests\s+234/u);
    h.dispose();
  });
  it("shows the empty state only without tokens or requests", async () => {
    const h = await loaded({ ...REPORT, models: [], totals: { ...REPORT.totals, requests: 0 } });
    expect(text(h.status())).toContain("No tokens used in this range.");
    h.dispose();
  });
  it("caps model rows at 40 and flags low cache hits", async () => {
    const models = Array.from({ length: 43 }, (_, index) => ({
      ...REPORT.models[0],
      modelID: "model-" + index,
      tokensByType: { ...REPORT.models[0].tokensByType, input: 400000 },
    }));
    const h = await loaded({ ...REPORT, models });
    expect(nodes(h.status()).filter((n) => n.key?.startsWith("breakdown."))).toHaveLength(40);
    expect(text(h.status())).toContain("⚠");
    h.dispose();
  });
});
