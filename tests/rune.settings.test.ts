import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { SECTIONS } from "../src/gui/settings-model.js";
import { clientSettings, defaultSettings, SETTINGS_SCHEMA } from "../src/settings/schema.js";
import { CHANGED_SINCE_REVIEW } from "../src/settings/shared.js";
import { quotaRow } from "./helpers/fake-answers.js";
import {
  answer,
  changed,
  first,
  host,
  keyed,
  named,
  nodes,
  props,
  settle,
} from "./helpers/rune-host.js";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});
const path = "/home/example/opencode-quota/settings.jsonc";
async function loaded(values: Record<string, unknown> = {}, file = path) {
  const h = host();
  const saved = clientSettings({
    settings: defaultSettings(),
    fromFile: Object.keys(values),
    issues: [],
  });
  Object.assign(saved.values, values);
  saved.custom.push({
    id: "sample",
    label: "Team Cursor",
    enabled: false,
    fingerprint: "reviewed",
    request: { key: "SAMPLE_KEY", url: "http://example.test/quota", insecure: true },
  });
  const snapshot = answer("OpenAI");
  snapshot.settings = saved;
  snapshot.providers[0].rows.push(
    quotaRow("openai.short", { window: "five_hour", percentRemaining: 20 }),
  );
  h.calls[0].finish(snapshot);
  await settle();
  expect(h.page().text).toContain("Loading settings");
  await settle();
  h.call("settingsSchema").reply({
    rules: JSON.parse(JSON.stringify(SETTINGS_SCHEMA)),
    path: file,
  });
  await settle();
  h.call("settings").reply(saved);
  await settle();
  h.call("status").reply({ text: "Local setup report" });
  h.call("noticeList").reply({ notices: [{ id: "test", message: "Current notice" }] });
  await settle();
  const control = (key: string) =>
    nodes(h.page()).find((node) => node.key === key) ??
    keyed(h.page(key.replace(/\.hex$/u, "")), key);
  const save = () => named(h.actions(), "Save").onPress!();
  const patch = () => h.call("saveSettings").input;
  return { ...h, saved, control, save, patch };
}

describe("Rune settings", () => {
  it("registers the server schema and reveals host search hits across all sections", async () => {
    const h = await loaded();
    h.commands.settings.run();
    expect(h.openSettings).toHaveBeenCalledWith("quota");
    expect(h.settings.id).toBe("quota");
    // The host supplies the search target before looking for its row in the active inspector.
    for (const section of SECTIONS) {
      const rows = new Set(nodes(h.page("section." + section.id)).map((item) => item.id));
      expect(rows.has("section." + section.id)).toBe(true);
    }
    for (const entry of h.settings.entries) {
      const rows = new Set(nodes(h.page(entry.id)).map((item) => item.id));
      expect(typeof entry.keywords).toBe("string");
      expect(rows.has(entry.id), entry.id).toBe(true);
    }
    expect(h.settings.entries.find((entry) => entry.id === "editor.toast")?.keywords).toContain(
      "toast.names",
    );
    h.control("provider.openai").onChange!({ checked: false });
    const key = "providers.openai.codexCliSource";
    expect(nodes(h.page()).some((n) => n.id === key)).toBe(false);
    expect(keyed(h.page(key), key)).toBeDefined();
    h.dispose();
  });
  it("filters provider names and IDs, counting providers without their nested settings", async () => {
    const h = await loaded();
    const search = h.control("providers.search").editor!;
    const rows = () => nodes(h.page()).filter((node) => node.id);
    const ids = () => rows().map((node) => node.id);
    const count = () => rows().find((node) => node.id === "providers.search")?.description;
    const all = ids();
    search.type("  CuRSoR ");
    expect(count()).toBe("2 matches");
    expect(ids()).toContain("provider.cursor");
    expect(ids()).toContain("providers.cursor.plan");
    expect(ids()).toContain("custom.sample");
    expect(ids()).not.toContain("provider.openai");
    expect(ids()).not.toContain("providers.openai.codexCliSource");
    search.type("SaMpLe");
    expect(count()).toBe("1 match");
    expect(ids()).toContain("custom.sample");
    expect(ids()).not.toContain("provider.cursor");
    search.type("   ");
    expect(ids()).toEqual(all);
    expect(named(h.actions(), "Save").disabled).toBe(true);
    h.dispose();
  });
  it("clears an empty result while preserving provider switches and unsaved edits", async () => {
    const h = await loaded();
    h.control("provider.openai").onChange!({ checked: false });
    h.control("providers.cursor.plan").onChange!({ value: "pro-plus" });
    const ids = () =>
      nodes(h.page())
        .map((node) => node.id)
        .filter(Boolean);
    const before = ids();
    const search = h.control("providers.search").editor!;
    search.type("no-such-provider");
    expect(nodes(h.page())).toContainEqual(
      expect.objectContaining({ title: "No matching providers" }),
    );
    expect(ids()).not.toContain("custom.sample");
    expect(ids()).not.toContain("provider.cursor");
    named(h.page(), "Clear search").onPress!();
    expect(ids()).toEqual(before);
    expect(search.Text()).toBe("");
    expect(h.control("provider.openai").checked).toBe(false);
    expect(h.control("providers.cursor.plan").value).toBe("pro-plus");
    expect(named(h.actions(), "2 unsaved changes")).toBeDefined();
    h.dispose();
  });
  it("reveals provider targets hidden by search, including disabled nested settings", async () => {
    const h = await loaded();
    h.control("provider.openai").onChange!({ checked: false });
    const search = h.control("providers.search").editor!;
    for (const target of ["provider.openai", "custom.sample", "providers.openai.codexCliSource"]) {
      search.type("copilot");
      expect(nodes(h.page()).some((node) => node.id === target)).toBe(false);
      expect(keyed(h.page(target), target)).toBeDefined();
      expect(search.Text()).toBe("");
    }
    h.dispose();
  });
  it("previews unsaved edits and restores them only after a confirmed discard", async () => {
    const h = await loaded();
    h.control("collapsed.show").onChange!({ checked: false });
    expect(h.title.show()).toBeNull();
    expect(named(h.actions(), "1 unsaved change")).toBeDefined();
    named(h.actions(), "Discard").onPress!();
    named(h.actions(), "Cancel").onPress!();
    expect(h.title.show()).toBeNull();
    named(h.actions(), "Discard").onPress!();
    named(h.actions(), "Discard").onPress!();
    expect(h.title.show()?.label).toContain("OpenAI");
    expect(named(h.actions(), "Save").disabled).toBe(true);
    h.dispose();
  });
  it("hides only the bottom strip from Desktop settings and saves its own switch", async () => {
    const h = await loaded();
    expect(h.strip()).not.toBeNull();
    expect(h.composer.show(props)?.label).toContain("OpenAI");
    expect(h.control("statusLine.strip").checked).toBe(true);
    h.control("statusLine.strip").onChange!({ checked: false });
    expect(h.strip()).toBeNull();
    expect(h.composer.show(props)?.label).toContain("OpenAI");
    expect(JSON.stringify(h.render())).toContain("OpenAI");
    h.save();
    expect(h.patch()).toEqual({ patch: { statusLine: { strip: false } } });
    h.dispose();
  });
  it("preserves an edit made during save, shows refusal and retries only the pending edit", async () => {
    const h = await loaded();
    h.control("words.percent").onChange!({ value: "used" });
    h.save();
    expect(h.patch()).toEqual({ patch: { words: { percent: "used" } } });
    h.control("words.percent").onChange!({ value: "left" });
    h.call("saveSettings").reply({ ok: true, issues: [] });
    await settle();
    h.call("settings").reply({
      ...h.saved,
      values: { ...h.saved.values, "words.percent": "used" },
    });
    await settle();
    expect(h.control("words.percent").value).toBe("left");
    expect(named(h.actions(), "1 unsaved change")).toBeDefined();
    h.save();
    expect(h.patch()).toEqual({ patch: { words: { percent: "left" } } });
    h.call("saveSettings").fail("write refused");
    await settle();
    expect(JSON.stringify(h.page())).toContain("write refused");
    expect(named(h.actions(), "Save").disabled).toBe(false);
    h.dispose();
  });
  it("retains invalid numbers and colors, previews a corrected swatch and disposes editor subscriptions", async () => {
    const h = await loaded();
    const day = h.control("providers.cursor.billingCycleStartDay").editor!;
    const color = h.control("colors.good.hex").editor!;
    const count = h.editors.length;
    day.type("29");
    color.type("#abc");
    day.blur();
    color.blur();
    expect(h.control("providers.cursor.billingCycleStartDay")).toMatchObject({
      invalid: true,
      editor: day,
    });
    expect(h.control("colors.good.hex").invalid).toBe(true);
    expect(day.Text()).toBe("29");
    expect(color.Text()).toBe("#abc");
    expect(named(h.actions(), "Save").disabled).toBe(true);
    h.save();
    expect(h.calls.some((item) => item.method === "saveSettings")).toBe(false);
    day.type("07");
    color.type("#0044ff");
    expect(h.control("colors.good.hex").invalid).toBe(false);
    expect(day.Text()).toBe("07");
    expect(JSON.stringify(h.page())).toContain('"hex":"#0044ff"');
    expect(JSON.stringify(h.render())).toContain("#0044ff");
    expect(h.editors).toHaveLength(count);
    h.save();
    expect(h.patch()).toEqual({
      patch: { providers: { cursor: { billingCycleStartDay: 7 } }, colors: { good: "#0044ff" } },
    });
    h.dispose();
    for (const editor of h.editors)
      expect(editor.Changed.size() + editor.Submitted.size() + editor.FocusChanged.size()).toBe(0);
  });
  it("bounds editor allocations and subscriptions when quota rows are replaced", async () => {
    const h = await loaded();
    const focused = h.control("colors.good.hex").editor!;
    focused.type("#123456");
    const count = h.editors.length;
    const subscriptions = () =>
      h.editors.reduce(
        (sum, editor) =>
          sum + editor.Changed.size() + editor.Submitted.size() + editor.FocusChanged.size(),
        0,
      );
    for (let revision = 2; revision <= 11; revision++) {
      const snapshot = answer("OpenAI", revision);
      snapshot.settings = h.saved;
      const id = "openai.row" + revision;
      snapshot.providers[0].rows[0].id = id;
      h.emit(changed, { snapshot }, { directory: "/one" });
      const page = h.page();
      expect(keyed(page, "inspect.label." + id).onPress).toBeDefined();
      expect(keyed(page, "colors.good.hex").editor).toBe(focused);
      expect(focused.Focused()).toBe(true);
      expect(focused.Text()).toBe("#123456");
      expect(h.editors.length).toBeLessThanOrEqual(count + 2);
      expect(subscriptions()).toBe(nodes(page).filter((node) => node.editor).length * 3);
    }
    for (let revision = 12; revision <= 21; revision++) {
      const snapshot = answer("OpenAI", revision);
      snapshot.settings = h.saved;
      const id = "openai.row" + revision;
      snapshot.providers[0].rows[0].id = id;
      h.emit(changed, { snapshot }, { directory: "/one" });
      keyed(h.page(), "inspect.label." + id).onPress!();
      const page = h.page();
      expect(keyed(page, "editor.sidebar." + id + ".name").editor).toBeDefined();
      expect(h.editors.length).toBeLessThanOrEqual(count + 2);
      expect(subscriptions()).toBe(nodes(page).filter((node) => node.editor).length * 3);
    }
    h.dispose();
    expect(subscriptions()).toBe(0);
  });
  it("distinguishes inherited timeouts from explicit defaults and retains custom intervals", async () => {
    const h = await loaded({
      "providers.checking.minIntervalMs": 91000,
      "providers.checking.requestTimeoutMs": 7000,
    });
    const timeout = "providers.checking.requestTimeoutMs";
    expect(h.control(timeout).value).toBe("7000");
    expect(
      h.control("providers.checking.minIntervalMs").options?.some((o) => o.value === "91000"),
    ).toBe(true);
    h.control(timeout).onChange!({ value: "null" });
    expect(h.control(timeout).value).toBe("null");
    h.save();
    expect(h.patch()).toEqual({ patch: { providers: { checking: { requestTimeoutMs: null } } } });
    h.dispose();
    const fresh = await loaded();
    expect(fresh.control(timeout).value).toBe("null");
    fresh.control(timeout).onChange!({ value: "5000" });
    fresh.save();
    expect(fresh.patch()).toEqual({
      patch: { providers: { checking: { requestTimeoutMs: 5000 } } },
    });
    fresh.dispose();
  });
  it("saves Plugin immediately without committing other edits and downloads prices", async () => {
    const h = await loaded();
    h.control("words.detail").onChange!({ value: "detailed" });
    h.control("system.telemetry").onChange!({ checked: true });
    expect(h.patch()).toEqual({ patch: { system: { telemetry: true } } });
    h.call("saveSettings").reply({ ok: true, issues: [] });
    await settle();
    h.call("settings").reply({
      ...h.saved,
      values: { ...h.saved.values, "system.telemetry": true },
    });
    await settle();
    expect(h.control("system.telemetry").checked).toBe(true);
    named(h.page(), "Refresh prices").onPress!();
    h.call("downloadPrices").reply({ ok: true, message: "Prices updated" });
    await settle();
    expect(JSON.stringify(h.page())).toContain("Prices updated");
    h.save();
    expect(h.patch()).toEqual({ patch: { words: { detail: "detailed" } } });
    h.dispose();
  });
  it("discloses the request and binds the switch to the reviewed definition", async () => {
    const h = await loaded();
    const description = nodes(h.page()).find((n) => n.id === "custom.sample")?.description;
    expect(description).toMatch(/SAMPLE_KEY.*http:\/\/example.test\/quota.*unencrypted/u);
    h.control("custom.sample").onChange!({ checked: true });
    const latest = { ...h.saved, custom: [{ ...h.saved.custom[0], fingerprint: "replacement" }] };
    h.emit(
      changed,
      { snapshot: { ...answer("OpenAI", 2), settings: latest } },
      { directory: "/one" },
    );
    h.save();
    expect(h.patch()).toEqual({
      patch: {},
      customEnabled: { sample: { enabled: true, fingerprint: "reviewed" } },
    });
    h.call("saveSettings").reply({
      ok: false,
      issues: [{ key: "providers.custom.sample", message: CHANGED_SINCE_REVIEW }],
    });
    await settle();
    h.call("settings").reply(latest);
    await settle();
    expect(h.control("custom.sample").checked).toBe(false);
    expect(JSON.stringify(h.page())).toContain("Changed since your review");
    h.dispose();
  });
  it("moves and hides rows, keeps custom names on reset, picks provider windows and applies presets", async () => {
    const h = await loaded();
    h.control("inspect.label.openai.week").onPress!();
    h.control("editor.sidebar.openai.week.down").onPress!();
    expect(
      nodes(h.page())
        .filter((n) => n.kind === "dragItem" && n.group === "row:openai")
        .map((n) => "editor.sidebar." + n.data!.slice("row:".length)),
    ).toEqual(["editor.sidebar.openai.short", "editor.sidebar.openai.week"]);
    h.control("editor.sidebar.openai.week.name").editor!.type("Weekly cap");
    h.control("inspect.label.openai.short").onPress!();
    h.control("editor.sidebar.openai.short").onChange!({ checked: false });
    expect(h.control("editor.sidebar.openai.short").checked).toBe(false);
    h.control("reset.sidebar").onPress!();
    h.control("inspect.label.openai.short").onPress!();
    expect(h.control("editor.sidebar.openai.short").checked).toBe(true);
    h.control("flip").onPress!();
    h.control("inspect.provider.openai").onPress!();
    h.control("editor.collapsed.openai.window").onChange!({ value: "week" });
    h.control("surface.statusLine").onPress!();
    h.control("editor.statusLine.all").onChange!({ value: "five_hour" });
    h.control("preset.words").onChange!({ value: "short" });
    h.save();
    expect(h.patch()).toMatchObject({
      patch: {
        sidebar: { names: { "openai.week": "Weekly cap" } },
        collapsed: { window: { openai: "week" } },
        statusLine: { window: expect.anything() },
        words: { percent: "bare" },
      },
    });
    h.dispose();
  });
  it("copies validated paths and setup text, displays notices and uses the host's session panel", async () => {
    const h = await loaded();
    named(h.page(), "Copy path").onPress!();
    expect(h.copy).toHaveBeenCalledWith(path);
    named(h.page(), "Copy").onPress!();
    expect(h.copy).toHaveBeenCalledWith("Local setup report");
    expect(JSON.stringify(h.page())).toContain("Current notice");
    h.control("opencode.panel").onChange!({ checked: false });
    expect(h.togglePanel).toHaveBeenCalledWith("quota");
    expect(
      nodes(h.page("opencode.theme")).find((n) => n.id === "opencode.theme")?.description,
    ).toContain("Appearance");
    h.dispose();
    const bad = await loaded({}, "./settings.jsonc");
    expect(JSON.stringify(bad.page())).not.toContain("Copy path");
    bad.dispose();
  });
  it("previews scroll timing and turn notifications, then reverts both on discard", async () => {
    const h = await loaded();
    const timers = vi.getTimerCount();
    h.control("toast.afterReply").onChange!({ value: "always" });
    expect(vi.getTimerCount()).toBe(timers + 1);
    h.control("statusLine.autoScrollSeconds").editor!.type("4");
    expect(vi.getTimerCount()).toBe(timers + 2);
    h.emit("session.execution.succeeded", { sessionID: "a" });
    h.call("refresh").finish({ ...answer("OpenAI", 2), settings: h.saved });
    await settle();
    expect(h.show).toHaveBeenCalledTimes(1);
    named(h.actions(), "Discard").onPress!();
    named(h.actions(), "Discard").onPress!();
    await vi.advanceTimersByTimeAsync(10000);
    expect(vi.getTimerCount()).toBe(timers);
    h.emit("session.execution.succeeded", { sessionID: "a" });
    h.call("refresh").finish({ ...answer("OpenAI", 3), settings: h.saved });
    await settle();
    expect(h.show).toHaveBeenCalledTimes(1);
    h.dispose();
  });
  it("sends the nested provider and pricing controls through one typed patch", async () => {
    const h = await loaded();
    h.control("providers.cursor.plan").onChange!({ value: "pro-plus" });
    h.control("providers.cursor.includedApiUsd").editor!.type("$12.50");
    h.control("providers.opencode.monthlyLimitUsd").editor!.type("40");
    h.control("providers.openai.codexCliSource").onChange!({ checked: true });
    h.control("providers.pricing.source").onChange!({ value: "runtime" });
    h.control("providers.pricing.autoRefreshDays").editor!.type("3");
    h.control("providers.pricing.refreshConnectedProviders").onChange!({ checked: true });
    h.control("provider.copilot").onChange!({ checked: false });
    h.save();
    expect(h.patch()).toEqual({
      patch: {
        providers: {
          cursor: { plan: "pro-plus", includedApiUsd: 12.5 },
          opencode: { monthlyLimitUsd: 40 },
          openai: { codexCliSource: true },
          pricing: { source: "runtime", autoRefreshDays: 3, refreshConnectedProviders: true },
          off: ["copilot"],
        },
      },
    });
    h.dispose();
  });
  it("rejects an event from a superseded custom provider disclosure", async () => {
    const h = await loaded();
    const old = h.control("custom.sample");
    const saved = { ...h.saved, custom: [{ ...h.saved.custom[0], fingerprint: "updated" }] };
    h.emit(
      changed,
      { snapshot: { ...answer("OpenAI", 2), settings: saved } },
      { directory: "/one" },
    );
    old.onChange!({ checked: true });
    expect(h.control("custom.sample").checked).toBe(false);
    expect(named(h.actions(), "Save").disabled).toBe(true);
    h.dispose();
  });
  it("drops stale schema requests across routes and retries failures", async () => {
    const h = host();
    h.page();
    await settle();
    const old = h.call("settingsSchema");
    h.route({ ...first, id: "next", directory: "/two" });
    h.page();
    await settle();
    h.call("settingsSchema").fail("offline");
    await settle();
    old.reply({ rules: SETTINGS_SCHEMA, path });
    await settle();
    expect(JSON.stringify(h.page())).toContain("offline");
    expect(h.calls.some((c) => c.method === "settings")).toBe(false);
    named(h.page(), "Retry").onPress!();
    expect(h.call("settingsSchema").options).toMatchObject({ directory: "/two" });
    h.dispose();
  });
});
