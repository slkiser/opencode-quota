import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vite-plus/test";

const repo = new URL("../", import.meta.url);
const text = (path: string) => readFileSync(new URL(path, repo), "utf8");
const json = <T = unknown>(path: string): T => JSON.parse(text(path)) as T;

const pkg = json<{ exports: Record<string, unknown>; files: string[] }>("package.json");
const manifestText = text("gui-experimental/plugin.toml");
const en = json<Record<string, string>>("gui-experimental/locales/en.json");
const initSource = text("gui-experimental/init.js");
const modelSource = text("gui-experimental/gui-model.js");

function tomlValue(key: string): string | undefined {
  const match = new RegExp(`^${key}\\s*=\\s*"([^"]*)"`, "mu").exec(manifestText);
  return match?.[1];
}

function loadCommonJs(source: string): Record<string, any> {
  const module = { exports: {} as Record<string, any> };
  runInNewContext(source, { module, exports: module.exports }, { filename: "gui-model.js" });
  return module.exports;
}

const model = loadCommonJs(modelSource);

function makeSnapshot(overrides: Record<string, unknown> = {}): Record<string, any> {
  const now = Date.now();
  return {
    version: 6,
    serverId: "server-1",
    revision: 1,
    generatedAtMs: now,
    providers: [
      {
        providerId: "anthropic",
        label: "Claude",
        checkedAtMs: now,
        rows: [
          {
            id: "anthropic.five_hour",
            providerId: "anthropic",
            label: "5h",
            type: "quota",
            method: "remote_api",
            authority: "provider_reported",
            window: "five_hour",
            prominence: "primary",
            percentRemaining: 65,
            resetsAt: new Date(now + 2 * 3600000).toISOString(),
            windowStartedAt: new Date(now - 3 * 3600000).toISOString(),
          },
          {
            id: "anthropic.weekly",
            providerId: "anthropic",
            label: "Weekly",
            type: "quota",
            method: "remote_api",
            authority: "provider_reported",
            window: "week",
            prominence: "primary",
            percentRemaining: 20,
            resetsAt: new Date(now + 4 * 86400000).toISOString(),
          },
        ],
      },
      {
        providerId: "openai",
        label: "OpenAI",
        checkedAtMs: now,
        rows: [
          {
            id: "openai.codex_credits",
            providerId: "openai",
            label: "Credits",
            type: "balance",
            method: "remote_api",
            authority: "provider_reported",
            prominence: "primary",
            amount: { decimal: "12.50", unit: { kind: "count", unit: "credit" } },
          },
        ],
        error: { code: "login_expired" },
      },
    ],
    currentModelProviderIds: ["anthropic"],
    sessionTokens: {
      input: 12300,
      cachedInput: 5000,
      output: 2100,
      models: [{ modelID: "claude-sonnet", input: 10, cacheRead: 190000, cacheWrite: 0 }],
    },
    settings: {
      values: { "toast.resetNotice": "all" },
      fromFile: ["toast.resetNotice"],
      providers: [],
      custom: [],
    },
    resetNotices: [
      {
        id: "n1",
        rowId: "anthropic.weekly",
        providerId: "anthropic",
        label: "Weekly",
        window: "week",
        percentRemaining: 100,
        atMs: now,
      },
    ],
    ...overrides,
  };
}

function makeReport(): Record<string, any> {
  return {
    range: "7d",
    totals: {
      costUsd: 1.5,
      sessions: 2,
      requests: 10,
      tokens: { processed: 1000, cachedInput: 100, uncachedInput: 500, output: 400 },
      tokensByType: { input: 400, cacheRead: 100, cacheWrite: 100, output: 400 },
      costByType: { input: 0.5, cacheRead: 0.1, cacheWrite: 0.2, output: 0.7 },
      cacheSavingsUsd: 0.3,
      unpricedTokens: 0,
      unpricedShare: 0,
    },
    providers: [
      {
        providerID: "anthropic",
        costUsd: 1.5,
        tokens: 1000,
        costShare: 1,
        tokenShare: 1,
        unpricedTokens: 0,
        sessions: 2,
        requests: 10,
      },
    ],
    models: [
      {
        providerID: "anthropic",
        modelID: "claude",
        costUsd: 1.5,
        tokens: 1000,
        costShare: 1,
        tokenShare: 1,
        unpricedTokens: 0,
        priced: true,
        costByType: { input: 0.5, cacheRead: 0.1, cacheWrite: 0.2, output: 0.7 },
        tokensByType: { input: 400, cacheRead: 100, cacheWrite: 100, output: 400 },
        days: [{ date: "2026-12-17", costUsd: 1.5, tokens: 1000, priced: true }],
      },
    ],
    days: [
      {
        date: "2026-12-17",
        costUsd: 1.5,
        tokens: 1000,
        costShare: 1,
        tokenShare: 1,
        unpricedTokens: 0,
      },
    ],
    providerNames: { anthropic: "Anthropic (Claude)" },
  };
}

describe("PsychoScript Desktop GUI package", () => {
  it("exports plugin.toml and ships every file the manifest names", () => {
    expect(pkg.exports["./gui-experimental"]).toBe("./gui-experimental/plugin.toml");
    expect(pkg.files).toContain("gui-experimental");
    expect(manifestText).toContain("#:schema");
    expect(tomlValue("id")).toMatch(/^[a-z][a-z0-9-]{0,63}$/u);
    expect(tomlValue("contract")).toMatch(/^\d+\.\d+$/u);
    expect(manifestText).toContain('entry = "init.js"');
    expect(manifestText).toContain('capabilities = ["server-write", "windows"]');
    expect(text("gui-experimental/init.js").length).toBeGreaterThan(0);
  });

  it("has a catalog entry for every literal t() key and every local require", () => {
    const keys = new Set<string>();
    for (const match of initSource.matchAll(/\bt\("([^"]+)"\s*[,)]/gu)) keys.add(match[1]);
    const missing = [...keys].filter((key) => !(key in en) && !(`${key}.one` in en));
    expect(missing).toEqual([]);
    for (const match of initSource.matchAll(/require\("(\.[^"]+)"\)/gu)) {
      const file = match[1].replace(/^\.\//u, "");
      expect(text(`gui-experimental/${file}.js`).length).toBeGreaterThan(0);
    }
  });
});

describe("gui-model", () => {
  it("formats amounts, tokens and durations without Intl", () => {
    expect(model.formatTokens(950)).toBe("950");
    expect(model.formatTokens(12345)).toBe("12.3K");
    expect(model.formatTokens(8_000_000)).toBe("8.00M");
    expect(model.formatUsd(1234.5)).toBe("$1,234.50");
    expect(model.formatUsd(0.001)).toBe("<$0.01");
    expect(model.formatDuration(4.5 * 86400000, "smart", 1)).toBe("4.5d");
    expect(model.formatDuration(2 * 3600000 + 14 * 60000, "exact", 1)).toBe("2h 14m");
    expect(model.amountText({ decimal: "12.5", unit: { kind: "currency", code: "USD" } })).toBe(
      "$12.50",
    );
    expect(model.amountText({ decimal: "2", unit: { kind: "count", unit: "request" } })).toBe(
      "2 requests",
    );
    expect(
      model.rowValueText(
        {
          id: "openai.codex_credits",
          type: "balance",
          amount: { decimal: "12.345", unit: { kind: "count", unit: "credit" } },
        },
        "compact",
      ),
    ).toBe("12.35");
  });

  it("computes the panel, picked rows, status strip and tones from settings", () => {
    const snapshot = makeSnapshot();
    const settings = model.settingsOf(snapshot);
    const now = Date.now();
    const panel = model.panelView(snapshot, settings, now);
    expect(panel.session).toBe("12.3K (5.00K) in · 2.10K out");
    expect(panel.groups.map((group: any) => group.title)).toEqual(["Claude", "OpenAI"]);
    expect(panel.groups[0].rows.map((row: any) => row.value)).toEqual(["65%", "20%"]);
    const collapsed = model.pickedGroups(snapshot, settings, "collapsed", now);
    expect(model.pickedText(collapsed[0], "not checked")).toBe("Claude 20%");
    expect(collapsed[1].row.value).toBe("12.50");
    expect(model.pickedText(collapsed[1], "not checked")).toBe("OpenAI 12.50 (Sign in again)");
    const pick = model.currentModelPick(snapshot, settings, now);
    expect(pick?.providerId).toBe("anthropic");
    expect(model.groupTone(pick)).toBe("warning");
    expect(model.groupTone(collapsed[1])).toBe("danger");
    expect(model.statusStripShows(settings, { home: true, panelOnScreen: false })).toBe(false);
    expect(model.statusStripShows(settings, { home: false, panelOnScreen: true })).toBe(true);
    expect(model.composerPillShows(settings)).toBe(true);
  });

  it("honours hiding, ordering, custom names and current-model filtering", () => {
    const snapshot = makeSnapshot({
      providers: [
        ...makeSnapshot().providers,
        {
          providerId: "demo",
          label: "Demo",
          checkedAtMs: Date.now(),
          rows: [
            {
              id: "demo.month",
              providerId: "demo",
              label: "Monthly",
              type: "quota",
              method: "remote_api",
              authority: "provider_reported",
              window: "month",
              prominence: "primary",
              percentRemaining: 42,
            },
          ],
        },
      ],
    });
    const settings = model.settingsOf(snapshot);
    settings.collapsed.hidden = ["openai"];
    settings.collapsed.providerOrder = ["demo", "anthropic"];
    settings.sidebar.names = { "demo.month": "Plan" };
    settings.words.onlyCurrentModel = true;
    const groups = model.pickedGroups(snapshot, settings, "collapsed", Date.now());
    expect(groups.map((group: any) => group.providerId)).toEqual(["anthropic"]);
    settings.words.onlyCurrentModel = false;
    const ordered = model.pickedGroups(snapshot, settings, "collapsed", Date.now());
    expect(ordered.map((group: any) => group.providerId)).toEqual(["demo", "anthropic"]);
    const panel = model.panelView(snapshot, settings, Date.now());
    expect(panel.groups.flatMap((group: any) => group.rows.map((row: any) => row.name))).toContain(
      "Plan",
    );
  });

  it("computes pace, reset text and even-use marks", () => {
    const snapshot = makeSnapshot();
    const settings = model.settingsOf(snapshot);
    settings.sidebar.runsOut = true;
    const now = Date.now();
    const view = model.panelView(snapshot, settings, now);
    const row = view.groups[0].rows[0];
    expect(row.percent).toBe(65);
    expect(row.evenLeft).toBeGreaterThan(0);
    expect(row.reset).toMatch(/\d/);
    expect(row.pace).toBeUndefined();
    const pick = model.currentModelPick(snapshot, settings, now);
    expect(pick?.row?.pace?.words).toBe("runs out in 18h");
    expect(model.levelOf(19, { warningBelow: 50, lowBelow: 20 })).toBe("low");
    expect(model.levelOf(50, { warningBelow: 50, lowBelow: 20 })).toBe("good");
  });

  it("limits, reset notices and usage reports", () => {
    const snapshot = makeSnapshot();
    const display = model.displayOf(snapshot);
    const settings = model.settingsOf(snapshot);
    const cards = model.limitCards(snapshot, display, Date.now());
    expect(cards.map((card: any) => card.name)).toEqual(["Claude", "OpenAI"]);
    expect(cards[0].rows.map((row: any) => row.value)).toEqual(["65% left", "20% left"]);
    const notice = snapshot.resetNotices[0];
    expect(model.wantsResetNotice(settings, notice)).toBe(true);
    expect(model.resetMessage(notice, snapshot, settings, Date.now())).toContain(
      "Weekly quota reset: Claude Weekly is available again (100% left).",
    );
    const off = model.settingsOf(snapshot);
    off.toast.resetNotice = "off";
    expect(model.wantsResetNotice(off, notice)).toBe(false);

    const report = makeReport();
    const view = model.usageView(report, "cost", undefined, snapshot);
    expect(view.total).toBe(1.5);
    expect(view.providers[0].name).toBe("Anthropic (Claude)");
    const rows = model.breakdownRows(report, "cost", "model", undefined, snapshot);
    expect(rows[0].name).toBe("claude");
    expect(model.formatShare(rows[0].share)).toBe("100.0%");
    expect(
      model.usageQueryFor({ range: "between", scope: "all", from: "2026-02-01", to: "2026-01-01" }),
    ).toBeUndefined();
    expect(model.usageQueryFor({ range: "session", scope: "session", sessionID: "s1" })).toEqual({
      range: "session",
      sessionID: "s1",
      subagents: false,
    });
  });

  it("lays out status-strip detail and paging", () => {
    const grouped = model.stripLayout({
      widths: { full: [100, 120], bar: [80, 80], reset: [60, 60], numbers: [40, 40] },
      separator: 10,
      previous: 20,
      next: 30,
      room: 150,
      start: 0,
      detail: "auto",
    });
    expect(grouped).toEqual({ detail: "reset", start: 0, count: 2, hiddenAfter: 0 });
    const paged = model.stripLayout({
      widths: { full: [100, 120], bar: [80, 80], reset: [60, 60], numbers: [40, 40] },
      separator: 10,
      previous: 20,
      next: 30,
      room: 80,
      start: 0,
      detail: "auto",
    });
    expect(paged).toMatchObject({ detail: "numbers", start: 0, count: 1, hiddenAfter: 1 });
  });
});

describe("PsychoScript window half", () => {
  function harness() {
    const calls: Array<{ method: string; input: unknown; options: unknown }> = [];
    const toasts: Array<Record<string, unknown>> = [];
    const deferred: Array<() => void> = [];
    const contributions: Array<Record<string, any>> = [];
    const signal = () => {
      let version = 0;
      const listeners: Array<() => void> = [];
      return {
        Fire: (...args: unknown[]) => {
          version += 1;
          for (const listener of listeners.slice()) listener();
          void args;
        },
        Version: () => version,
        Connect: (callback: () => void) => {
          listeners.push(callback);
          return { Disconnect: () => {} };
        },
        Once: () => ({ Disconnect: () => {} }),
        Wait: () => new Promise(() => {}),
      };
    };
    const editor = (initial: string) => {
      let value = initial;
      let version = 0;
      return {
        Text: () => value,
        SetText: (next: string) => {
          value = String(next);
          version += 1;
        },
        Version: () => version,
        Focus: () => {},
        Blur: () => {},
        SelectAll: () => {},
        Focused: () => false,
        Selection: () => ({ start: 0, stop: 0 }),
        SetSelection: () => {},
        Insert: (next: string) => {
          value += next;
          version += 1;
        },
      };
    };
    const node = (kind: string, props: Record<string, unknown> = {}, children: unknown[] = []) => ({
      kind,
      props,
      children: children
        .flat()
        .filter((child) => child !== null && child !== undefined && child !== false),
    });
    const ui = {
      box: (props: Record<string, unknown>, children: unknown[]) => node("box", props, children),
      row: (props: Record<string, unknown>, children: unknown[]) => node("row", props, children),
      col: (props: Record<string, unknown>, children: unknown[]) => node("col", props, children),
      frame: (props: Record<string, unknown>, children: unknown[]) =>
        node("frame", props, children),
      spacer: (props: Record<string, unknown>) => node("spacer", props),
      divider: (props: Record<string, unknown>) => node("divider", props),
      text: (content: string | number, props: Record<string, unknown> = {}) =>
        node("text", { ...props, content: String(content) }),
      shimmer: (content: string | number, props: Record<string, unknown> = {}) =>
        node("shimmer", { ...props, content: String(content) }),
      button: (props: Record<string, unknown>) => node("button", props),
      switch: (props: Record<string, unknown>) => node("switch", props),
      select: (props: Record<string, unknown>) => node("select", props),
      field: (props: Record<string, unknown>) => node("field", props),
      settingsRow: (props: Record<string, unknown>, control: unknown) =>
        node("settingsRow", props, [control]),
      settingsList: (props: Record<string, unknown>, rows: unknown[]) =>
        node("settingsList", props, rows),
      icon: (name: string, props: Record<string, unknown> = {}) => node("icon", { ...props, name }),
      badge: (props: Record<string, unknown>) => node("badge", props),
      pill: (props: Record<string, unknown>) => node("pill", props),
      hex: (color: string) => color,
    };
    const translate = (key: string, args?: Record<string, any>): string => {
      let template = en[key];
      if (template === undefined && args && typeof args.count === "number") {
        template = en[`${key}${args.count === 1 ? ".one" : ".other"}`] ?? en[key];
      }
      if (template === undefined) return key;
      return template.replace(/\{\{(\w+)\}\}/g, (match, name: string) =>
        args && args[name] !== undefined ? String(args[name]) : "",
      );
    };
    const session = {
      id: "s1",
      serverId: "local",
      directory: "/tmp/project",
      title: "Test",
      busy: false,
      version: 1,
    };
    let windowsOpen = false;
    const windowsChanged = signal();
    const routedChanged = signal();
    const services: Record<string, any> = {
      Server: {
        OnEvent: () => signal(),
        RpcAsync: async (
          id: string,
          method: string,
          input: unknown,
          options: unknown,
        ): Promise<{ ok: boolean; status: number; json?: unknown }> => {
          calls.push({ method, input, options });
          if (id !== "slkiser.opencode-quota") return { ok: false, status: 404, json: {} };
          if (method === "snapshot" || method === "refresh") {
            return { ok: true, status: 200, json: { output: { snapshot: makeSnapshot() } } };
          }
          if (method === "usage")
            return { ok: true, status: 200, json: { output: { report: makeReport() } } };
          if (method === "settings") {
            return {
              ok: true,
              status: 200,
              json: {
                output: {
                  values: { "toast.resetNotice": "all" },
                  fromFile: ["toast.resetNotice"],
                  providers: [{ id: "anthropic", label: "Claude" }],
                  custom: [],
                },
              },
            };
          }
          if (method === "settingsSchema") {
            return {
              ok: true,
              status: 200,
              json: {
                output: {
                  rules: {
                    "toast.show": { kind: "boolean", default: true },
                    "toast.resetNotice": {
                      kind: "choice",
                      values: ["off", "weekly", "all"],
                      default: "off",
                    },
                    "providers.off": { kind: "providers", default: [] },
                  },
                  path: "/tmp/project/opencode-quota/settings.jsonc",
                },
              },
            };
          }
          if (method === "saveSettings")
            return { ok: true, status: 200, json: { output: { ok: true, issues: [] } } };
          return { ok: false, status: 400, json: { _tag: "RpcError", message: "bad" } };
        },
      },
      Sessions: {
        Routed: () => session,
        Get: (id: string) => (id === session.id ? session : null),
        List: () => [session],
        RoutedChanged: routedChanged,
        Changed: signal(),
      },
      Windows: {
        Open: () => {
          windowsOpen = true;
          windowsChanged.Fire("usage");
        },
        Close: () => {
          windowsOpen = false;
          windowsChanged.Fire("usage");
        },
        IsOpen: () => windowsOpen,
        Changed: windowsChanged,
      },
      Toast: {
        Show: (spec: Record<string, unknown>) => {
          toasts.push(spec);
          return { Dismiss: () => {}, Update: () => {} };
        },
      },
      Layout: { PanelState: () => "closed" },
      Store: {
        Value: (name: string, initial: unknown) => {
          let value = initial;
          let version = 0;
          const changed = signal();
          return {
            Get: () => value,
            Set: (next: unknown) => {
              value = next;
              version += 1;
              changed.Fire(next);
            },
            Version: () => version,
            Changed: changed,
          };
        },
      },
      I18n: {
        T: translate,
        Has: (key: string) => Object.prototype.hasOwnProperty.call(en, key),
      },
    };
    const ctx = {
      id: "slkiser-opencode-quota",
      half: "window",
      contract: "1.21",
      options: {},
      CreateSignal: signal,
      CreateEditor: editor,
      BindHotState: () => {},
      GetService: (name: string) => services[name],
      AddCommand: (spec: Record<string, any>) => {
        const entry = { type: "command", ...spec };
        contributions.push(entry);
        return { Refresh: () => {}, Withdraw: () => {} };
      },
      AddPanel: (spec: Record<string, any>) => {
        const entry = { type: "panel", ...spec };
        contributions.push(entry);
        return { Refresh: () => {}, Withdraw: () => {} };
      },
      AddTitlebarItem: (spec: Record<string, any>) => {
        const entry = { type: "titlebar", ...spec };
        contributions.push(entry);
        return { Refresh: () => {}, Withdraw: () => {} };
      },
      AddComposerPill: (spec: Record<string, any>) => {
        const entry = { type: "composer", ...spec };
        contributions.push(entry);
        return { Refresh: () => {}, Withdraw: () => {} };
      },
      AddSlot: (spec: Record<string, any>) => {
        const entry = { type: "slot", ...spec };
        contributions.push(entry);
        return { Refresh: () => {}, Withdraw: () => {} };
      },
      AddWindow: (spec: Record<string, any>) => {
        const entry = { type: "window", ...spec };
        contributions.push(entry);
        return { Refresh: () => {}, Withdraw: () => {} };
      },
      AddSettingsPage: (spec: Record<string, any>) => {
        const entry = { type: "settingsPage", ...spec };
        contributions.push(entry);
        return { Refresh: () => {}, Withdraw: () => {} };
      },
      Disposing: signal(),
    };
    const task = {
      spawn: () => ({ cancel: () => {} }),
      defer: (callback: () => void) => {
        deferred.push(callback);
        return { cancel: () => {} };
      },
      delay: () => ({ cancel: () => {} }),
      wait: () => new Promise(() => {}),
      cancel: () => {},
      signal: { aborted: false },
    };
    const module = { exports: {} as Record<string, any> };
    runInNewContext(
      initSource,
      {
        module,
        exports: module.exports,
        require: (id: string) => {
          if (id === "@opencode/plugin")
            return { defineWindow: (setup: (context: any) => void) => ({ setup }) };
          if (id === "@opencode/ui") return ui;
          if (id === "./gui-model") return model;
          throw new Error(`unexpected require ${id}`);
        },
        task,
        setInterval: () => 0,
        clearInterval: () => {},
        console,
      },
      { filename: "init.js" },
    );
    module.exports.setup(ctx);
    const view = {
      dark: true,
      reducedMotion: false,
      Memo: (_key: string, _version: unknown, build: () => unknown) => build(),
      Handler: (callback: unknown) => callback,
    };
    const settle = async () => {
      for (let index = 0; index < 4; index++) {
        while (deferred.length > 0) deferred.shift()?.();
        await new Promise((resolve) => setImmediate(resolve));
      }
    };
    const collectText = (input: unknown, out: string[] = []): string[] => {
      if (!input || typeof input === "string") return out;
      const current = input as {
        kind?: string;
        props?: Record<string, unknown>;
        children?: unknown[];
      };
      if (current.kind === "text" || current.kind === "shimmer")
        out.push(String(current.props?.content));
      for (const child of current.children ?? []) collectText(child, out);
      return out;
    };
    const findNodes = (
      input: unknown,
      predicate: (node: Record<string, any>) => boolean,
      out: Array<Record<string, any>> = [],
    ): Array<Record<string, any>> => {
      if (!input || typeof input === "string") return out;
      const current = input as Record<string, any>;
      if (predicate(current)) out.push(current);
      for (const child of current.children ?? []) findNodes(child, predicate, out);
      return out;
    };
    const find = (type: string) => contributions.find((entry) => entry.type === type);
    return {
      calls,
      toasts,
      contributions,
      view,
      settle,
      collectText,
      findNodes,
      find,
    };
  }

  it("registers all Desktop contributions and renders them with a live snapshot", async () => {
    const fixture = harness();
    expect(fixture.contributions.map((entry) => entry.type).sort()).toEqual(
      ["command", "composer", "panel", "settingsPage", "slot", "slot", "titlebar", "window"].sort(),
    );
    const panel = fixture.find("panel");
    expect(panel?.list?.("s1", [])).toEqual([{ instance: "main", title: "Quota", pinned: true }]);
    panel?.render(fixture.view, {
      sessionId: "s1",
      directory: "/tmp/project",
      active: true,
      width: 320,
      height: 600,
    });
    await fixture.settle();
    const panelNode = panel?.render(fixture.view, {
      sessionId: "s1",
      directory: "/tmp/project",
      active: true,
      width: 320,
      height: 600,
    });
    expect(fixture.collectText(panelNode)).toEqual(
      expect.arrayContaining(["Claude", "65%", "OpenAI", "Session"]),
    );
    expect(fixture.find("titlebar")?.show()).toMatchObject({
      icon: "warning",
      label: expect.stringContaining("Claude 20%"),
    });
    expect(
      fixture.find("composer")?.show({ sessionId: "s1", directory: "/tmp/project" }),
    ).toMatchObject({ icon: "status", tone: "warning" });
    const strip = fixture.contributions.find(
      (entry) => entry.type === "slot" && entry.at === "window.bottom",
    );
    expect(fixture.collectText(strip?.render(fixture.view, { width: 800 }))).toEqual(
      expect.arrayContaining(["Claude", "20%", "Credits 12.50 (Sign in again)"]),
    );
    expect(fixture.toasts[0]).toMatchObject({
      title: "Quota available",
      description: "Weekly quota reset: Claude Weekly is available again (100% left).",
    });
  });

  it("opens the usage window on Limits and fetches Cost, and saves settings", async () => {
    const fixture = harness();
    const panel = fixture.find("panel");
    panel?.render(fixture.view, {
      sessionId: "s1",
      directory: "/tmp/project",
      active: true,
      width: 320,
      height: 600,
    });
    await fixture.settle();
    fixture.find("command")?.run();
    await fixture.settle();
    const windowSpec = fixture.find("window");
    let windowNode = windowSpec?.render(fixture.view, {
      id: "usage",
      title: "OpenCode Quota",
      focused: true,
      width: 620,
      height: 720,
    });
    expect(fixture.collectText(windowNode)).toEqual(
      expect.arrayContaining(["OpenCode Quota", "Claude", "65% left"]),
    );
    const cost = fixture
      .findNodes(windowNode, (node) => node.kind === "button" && node.props.text === "Cost")
      .at(0);
    cost?.props.onPress?.({});
    await fixture.settle();
    windowNode = windowSpec?.render(fixture.view, {
      id: "usage",
      title: "OpenCode Quota",
      focused: true,
      width: 620,
      height: 720,
    });
    expect(fixture.collectText(windowNode)).toEqual(expect.arrayContaining(["$1.50", "Totals"]));
    expect(fixture.calls.some((call) => call.method === "usage")).toBe(true);

    const settingsPage = fixture.find("settingsPage");
    settingsPage?.render(fixture.view, {});
    await fixture.settle();
    const settingsNode = settingsPage?.render(fixture.view, {});
    expect(fixture.collectText(settingsNode)).toEqual(
      expect.arrayContaining(["Saved in settings.jsonc.", "Where quota shows", "Toasts"]),
    );
    const toggle = fixture.findNodes(settingsNode, (node) => node.kind === "switch").at(0);
    toggle?.props.onChange?.({ checked: false });
    const dirtyNode = settingsPage?.render(fixture.view, {});
    const save = fixture
      .findNodes(dirtyNode, (node) => node.kind === "button" && node.props.text === "Save")
      .at(0);
    expect(save?.props.disabled).toBe(false);
    save?.props.onPress?.({});
    await fixture.settle();
    expect(fixture.calls.find((call) => call.method === "saveSettings")?.input).toEqual({
      patch: { toast: { show: false } },
    });
  });
});
