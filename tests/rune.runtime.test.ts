import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { QuotaSnapshot } from "../src/core/types.js";
import type {
  RuneSession,
  RuneEvent,
  RuneContribution,
  RuneNode,
  RuneView,
  RuneBox,
  RuneUI,
  RuneProps,
  RuneServices,
  RuneContext,
} from "../src/rune/host-types.js";
import { providerSnapshot, quotaRow } from "./helpers/fake-answers.js";

const source = readFileSync(new URL("../dist/gui-experimental/init.js", import.meta.url), "utf8");
const changed = "rpc.slkiser.opencode-quota.changed";
const first = { serverId: "local", id: "a", directory: "/one" };
const props = { sessionId: "a", directory: "/one" };
const settle = () => vi.advanceTimersByTimeAsync(0);

function answer(label: string, revision = 1, values: Record<string, unknown> = {}): QuotaSnapshot {
  return {
    version: 6,
    serverId: "initial",
    revision,
    generatedAtMs: Date.now(),
    providers: [
      providerSnapshot(
        "openai",
        label,
        [quotaRow("openai.week", { label: "Weekly", window: "week", percentRemaining: 74 })],
        { checkedAtMs: Date.now() },
      ),
    ],
    settings: { values, fromFile: [], custom: [], providers: [] },
    sessionTokens: { input: 1200, cachedInput: 0, output: 3100 },
    currentModelProviderIds: ["openai"],
    resetNotices: [],
  };
}

function signal<T = void>() {
  const listeners = new Set<(value: T) => void>();
  return {
    Connect(fn: (value: T) => void) {
      listeners.add(fn);
      return { Disconnect: () => listeners.delete(fn) };
    },
    emit(value: T) {
      for (const fn of listeners) fn(value);
    },
    size: () => listeners.size,
  };
}
type Spec<K extends keyof RuneContext> = RuneContext[K] extends (spec: infer S) => RuneContribution
  ? S
  : never;
type Call = {
  id: string;
  method: string;
  input: unknown;
  options: unknown;
  finish(snapshot: QuotaSnapshot): void;
  fail(message: string): void;
};
type Tree = { text?: string; onPress?: () => void; children?: Tree[] };

function host(initial: RuneSession | null = first, selectedServer: string | null = null) {
  let session = initial;
  const routed = signal<RuneSession | undefined>();
  const updated = signal<RuneSession>();
  const connected = signal<boolean>();
  const disposing = signal();
  const events = new Map<string, ReturnType<typeof signal<RuneEvent>>>();
  const calls: Call[] = [];
  const compact = vi.fn();
  const show = vi.fn((_spec: Parameters<RuneServices["Toast"]["Show"]>[0]) => ({
    Dismiss: vi.fn(),
  }));
  const open = vi.fn();
  const close = vi.fn();
  const redraw = vi.fn();
  const withdrawn = vi.fn();
  const contribution = { Refresh: redraw, Withdraw: withdrawn };
  const services: RuneServices = {
    Servers: { Current: () => session?.serverId ?? selectedServer },
    Sessions: { Routed: () => session, RoutedChanged: routed, Changed: updated },
    Server: {
      Connected: connected,
      OnEvent(type, options) {
        expect(options).toEqual({ server: "local" });
        const next = signal<RuneEvent>();
        expect(events.has(type)).toBe(false);
        events.set(type, next);
        return next;
      },
      RpcAsync(id, method, input, options) {
        return new Promise((resolve, reject) =>
          calls.push({
            id,
            method,
            input,
            options,
            finish: (snapshot) =>
              resolve({ ok: true, status: 200, json: { output: { snapshot } } }),
            fail: (message) => reject(new Error(message)),
          }),
        );
      },
    },
    Dialog: { Open: open, Close: close, IsOpen: () => open.mock.calls.length > 0 },
    Layout: { SetPanelCompact: compact, PanelState: () => "visible" },
    Theme: { Current: () => ({ id: "dark" }) },
    Toast: { Show: show },
  };
  let panel!: Spec<"AddPanel">;
  let title!: Spec<"AddTitlebarItem">;
  let composer!: Spec<"AddComposerPill">;
  let bottom!: Spec<"AddSlot">;
  let dialog!: Spec<"AddDialog">;
  const commands: Record<string, Spec<"AddCommand">> = {};
  const ctx: RuneContext = {
    GetService: (key) => services[key],
    Disposing: disposing,
    AddPanel(spec) {
      panel = spec;
      return contribution;
    },
    AddTitlebarItem(spec) {
      title = spec;
      return contribution;
    },
    AddComposerPill(spec) {
      composer = spec;
      return contribution;
    },
    AddSlot(spec) {
      bottom = spec;
      return contribution;
    },
    AddDialog(spec) {
      dialog = spec;
      return contribution;
    },
    AddCommand(spec) {
      commands[spec.id] = spec;
      return contribution;
    },
  };
  const cache = new Map<string, RuneNode | null>();
  const view: RuneView = {
    Handler: (fn) => fn,
    Memo(key, version, build) {
      const address = JSON.stringify([key, version]);
      if (!cache.has(address)) cache.set(address, build());
      return cache.get(address) ?? null;
    },
  };
  const box = (options: RuneBox, children: RuneNode[]) => ({ ...options, children });
  const ui: RuneUI = {
    row: box,
    col: box,
    button: (options) => options,
    text: (text, options) => ({ text, ...options }),
    hex: (color) => ({ hex: color }),
  };
  const module = {
    exports: {
      setup: (_ctx: RuneContext) => {
        throw new Error("No window half");
      },
    },
  };
  const limitedSymbol = Object.assign(
    () => {
      throw new Error("No arbitrary symbols");
    },
    {
      iterator: Symbol.iterator,
      asyncIterator: Symbol.asyncIterator,
      toPrimitive: Symbol.toPrimitive,
      toStringTag: Symbol.toStringTag,
    },
  );
  runInNewContext(
    source,
    {
      module,
      Intl: undefined,
      Symbol: limitedSymbol,
      Date,
      AbortController,
      AbortSignal: undefined,
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
      require(id: string) {
        if (id === "@opencode/plugin") return { defineWindow: (setup: unknown) => ({ setup }) };
        if (id === "@opencode/ui") return ui;
        throw new Error("Unknown host module " + id);
      },
    },
    { codeGeneration: { strings: false, wasm: false } },
  );
  module.exports.setup(ctx);
  function emit(type: string, data: Record<string, unknown>, overrides: Partial<RuneEvent> = {}) {
    for (const [prefix, channel] of events) {
      if (type.startsWith(prefix)) channel.emit({ type, data, serverId: "local", ...overrides });
    }
  }
  return {
    panel,
    title,
    composer,
    bottom,
    dialog,
    commands,
    open,
    close,
    compact,
    show,
    calls,
    redraw,
    withdrawn,
    view,
    emit,
    connected,
    render: (input: RuneProps = props) => panel.render(view, input) as Tree | null,
    status: () => dialog.render(view) as Tree,
    strip: (input: RuneProps = props) => bottom.render(view, input),
    route(next: RuneSession | null) {
      session = next;
      routed.emit(next ?? undefined);
    },
    listeners: () =>
      [routed, updated, connected, disposing, ...events.values()].reduce(
        (n, item) => n + item.size(),
        0,
      ),
    dispose: () => disposing.emit(),
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("shipped Rune window in a restricted VM", () => {
  it("registers native controls, opens status, and refreshes only the scoped local RPC", async () => {
    const h = host();
    expect(h.calls[0]).toMatchObject({
      id: "slkiser.opencode-quota",
      method: "snapshot",
      input: { sessionID: "a" },
      options: { server: "local", directory: "/one", timeout: 60 },
    });
    expect(h.bottom.at).toBe("window.bottom");
    expect(h.commands.quota.title).toBe("Quota");
    h.commands.quota.run();
    expect(h.open).toHaveBeenCalledWith("quota");
    expect(JSON.stringify(h.status())).toContain("Asking the server");
    h.calls[0].finish(answer("Orchid", 1, { "colors.good": "#112233" }));
    await settle();
    expect(vi.getTimerCount()).toBe(2);
    expect(JSON.stringify(h.status())).toContain("Orchid");
    expect(JSON.stringify(h.render())).toContain("#112233");
    expect(h.title.show()?.label).toContain("Orchid");
    expect(h.composer.show(props)?.label).toContain("74%");
    expect(JSON.stringify(h.strip())).toContain("Orchid");
    h.status().children![0].onPress!();
    h.commands.refresh.run();
    expect(h.calls).toHaveLength(2);
    expect(h.calls[1]).toMatchObject({
      method: "refresh",
      input: { reason: "manual", sessionID: "a" },
      options: { server: "local", directory: "/one", timeout: 60 },
    });
    h.calls[1].finish(answer("Updated", 2));
    await settle();
    expect(JSON.stringify(h.status())).toContain("Updated");
    h.dispose();
  });

  it("renders local window.bottom slot keys and rejects remote keys even for matching sessions", async () => {
    const h = host();
    h.calls[0].finish(answer("Local"));
    await settle();
    for (const server of ["sidecar", "local"]) {
      expect(JSON.stringify(h.strip({ server, ...props }))).toContain("Local");
    }
    for (const server of ["http://remote:4096", "https://remote:4096", "ssh:other"]) {
      expect(h.strip({ server, ...props })).toBeNull();
    }
    expect(h.strip({ server: "sidecar", ...props, directory: "/other" })).toBeNull();
    h.dispose();
  });

  it("shows the Home strip for selected projects and drafts without sending their directory", async () => {
    const h = host(null);
    h.calls[0].finish(answer("Home", 1, { "statusLine.home": true }));
    await settle();
    expect(h.calls[0].options).toEqual({ server: "local", timeout: 60 });
    expect(JSON.stringify(h.strip({ server: "sidecar", directory: "/selected" }))).toContain(
      "Home",
    );
    expect(h.strip({ server: "http://remote:4096", directory: "/selected" })).toBeNull();
    expect(h.strip({ server: "sidecar", ...props })).toBeNull();
    h.dispose();
  });

  it.each(["session", "draft"])(
    "keeps local quota active when a remote %s disconnects",
    async (kind) => {
      const remote = "http://remote:4096";
      const h = host(kind === "session" ? { ...first, serverId: remote } : null, remote);
      h.calls[0].finish(answer("Local"));
      await settle();
      h.connected.emit(false);
      expect(h.title.show()?.label).toContain("Local");
      h.commands.quota.run();
      expect(h.open).toHaveBeenCalledWith("quota");
      await vi.advanceTimersByTimeAsync(60_000);
      expect(h.calls[1]).toMatchObject({
        method: "snapshot",
        input: {},
        options: { server: "local", timeout: 60 },
      });
      h.connected.emit(true);
      expect(h.calls).toHaveLength(2);
      h.dispose();
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it("sends neither remote session nor remote folder to the local server", async () => {
    const h = host({ ...first, serverId: "ssh:remote", directory: "/private" });
    h.commands.refresh.run();
    for (const call of h.calls) {
      expect(call.options).toEqual({ server: "local", timeout: 60 });
      expect(call.input).not.toHaveProperty("sessionID");
    }
    h.calls[0].finish(answer("Local"));
    await settle();
    expect(h.panel.enabled("a")).toBe(false);
    expect(h.render()).toBeNull();
    expect(h.composer.show(props)).toBeNull();
    expect(h.strip({ ...props, server: "ssh:remote" })).toBeNull();
    h.dispose();
  });

  it.each(["/one", "/two"])(
    "drops out-of-order session replies after a switch to %s",
    async (directory) => {
      const h = host();
      const old = h.status();
      h.route({ ...first, id: "b", directory });
      old.children![0].onPress!();
      expect(h.calls).toHaveLength(2);
      const next = { sessionId: "b", directory };
      h.calls[1].finish({ ...answer("Second"), sessionID: "b" });
      await settle();
      h.calls[0].finish({ ...answer("Stale", 999), sessionID: "a" });
      await settle();
      expect(h.render()).toBeNull();
      expect(h.composer.show(props)).toBeNull();
      expect(h.strip()).toBeNull();
      expect(h.render({ ...next, directory: "/other" })).toBeNull();
      for (const surface of [
        h.render(next),
        h.status(),
        h.strip(next),
        h.composer.show(next),
        h.title.show(),
      ]) {
        expect(JSON.stringify(surface)).toContain("Second");
        expect(JSON.stringify(surface)).not.toContain("Stale");
      }
      h.dispose();
    },
  );

  it("resets the revision on reconnect and ignores the old connection's failure", async () => {
    const h = host();
    h.calls[0].finish(answer("Before", 93));
    await settle();
    h.commands.refresh.run();
    h.connected.emit(false);
    expect(h.title.show()).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
    h.connected.emit(true);
    h.calls[2].finish({ ...answer("After"), serverId: "restart" });
    await settle();
    h.calls[1].fail("expired transport");
    await settle();
    expect(JSON.stringify(h.status())).not.toContain("expired transport");
    expect(h.title.show()?.label).toContain("After");
    h.dispose();
  });

  it("drops an old request failure when a new server announces itself before Connected", async () => {
    const h = host();
    h.calls[0].finish(answer("Before", 85));
    await settle();
    h.commands.refresh.run();
    h.emit(changed, {
      snapshot: { ...answer("After"), serverId: "replacement" },
      eventLocation: { directory: "/one" },
    });
    h.calls[1].fail("stale error");
    await settle();
    expect(JSON.stringify(h.status())).toContain("After");
    expect(JSON.stringify(h.status())).not.toContain("stale error");
    h.dispose();
  });

  it("filters exact event names, session, server and both directory fields before invalidating memoized views", async () => {
    const h = host();
    const loading = h.render();
    h.calls[0].finish(answer("Before"));
    await settle();
    const panel = h.render();
    expect(panel).not.toBe(loading);
    expect(h.render()).toBe(panel);
    const data = { snapshot: answer("Wrong", 99), eventLocation: { directory: "/one" } };
    h.emit(changed + ".other", data);
    h.emit(changed, data, { serverId: "remote" });
    h.emit(changed, data, { directory: "/two" });
    h.emit(changed, { ...data, eventLocation: { directory: "/two" } }, { directory: "/one" });
    h.emit(changed, { snapshot: data.snapshot });
    h.emit(changed, { ...data, snapshot: { ...data.snapshot, sessionID: "b" } });
    expect(h.render()).toBe(panel);
    h.emit(changed, { ...data, snapshot: answer("New", 2) });
    expect(JSON.stringify(h.render())).toContain("New");
    h.emit(changed, { snapshot: answer("Outer", 3) }, { directory: "/one" });
    expect(JSON.stringify(h.render())).toContain("Outer");
    h.emit(changed, { ...data, snapshot: { ...answer("Restart"), serverId: "next" } });
    h.emit(changed, data);
    expect(JSON.stringify(h.render())).toContain("Restart");
    h.dispose();
  });

  it("uses native compact mode and invalidates the panel memo on each toggle", async () => {
    const h = host();
    h.calls[0].finish(answer("Active"));
    await settle();
    const full = h.render()!;
    expect(JSON.stringify(full)).toContain("1.20K");
    full.children![0].children![0].onPress!();
    expect(h.compact).toHaveBeenCalledWith("quota", true);
    const folded = h.render({ ...props, compact: true })!;
    expect(JSON.stringify(folded)).toContain("Active");
    expect(JSON.stringify(folded)).not.toContain("1.20K");
    folded.children![0].onPress!();
    expect(h.compact).toHaveBeenLastCalledWith("quota", false);
    h.dispose();
  });

  it("withdraws contributions, cancels timers and subscriptions, and ignores late results", async () => {
    const h = host();
    h.commands.quota.run();
    h.calls[0].finish(answer("Ready", 1, { "statusLine.autoScrollSeconds": 2 }));
    await settle();
    expect(h.listeners()).toBe(11);
    h.commands.refresh.run();
    h.dispose();
    expect(h.listeners()).toBe(0);
    expect(h.withdrawn).toHaveBeenCalledTimes(7);
    expect(h.close).toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    const redraws = h.redraw.mock.calls.length;
    h.calls[1].finish(answer("Late", 2));
    await vi.advanceTimersByTimeAsync(120000);
    expect(h.redraw).toHaveBeenCalledTimes(redraws);
    expect(h.calls).toHaveLength(2);
    expect(h.show).not.toHaveBeenCalled();
  });

  it.each(["flat", "nested"])(
    "shows an actionable reply toast for %s folderless local turns",
    async (kind) => {
      const h = host();
      const options = { "toast.afterReply": "always", "toast.seconds": 3 };
      h.calls[0].finish(answer("Before", 1, options));
      await settle();
      const type = "session.execution.succeeded";
      const wrong = { directory: "/other" };
      const turn = { sessionID: "a" };
      h.emit(type, { sessionID: "b" });
      h.emit(type, { data: { sessionID: "b" } });
      h.emit(type, { sessionID: "b", data: turn });
      h.emit(type, turn, { serverId: "remote" });
      h.emit(type, { data: turn }, wrong);
      h.emit(type, { data: turn, eventLocation: wrong });
      h.emit(type, { data: { ...turn, eventLocation: wrong } }, { directory: "/one" });
      expect(h.calls).toHaveLength(1);
      h.emit(type, kind === "flat" ? turn : { data: turn });
      expect(h.calls).toHaveLength(2);
      expect(h.calls[1].input).toEqual({ reason: "turn", sessionID: "a" });
      const reply = answer("Orchid", 2, options);
      reply.providers[0].rows[0].resetsAt = new Date(Date.now() + 3600000).toISOString();
      h.calls[1].finish(reply);
      await settle();
      expect(h.show).toHaveBeenCalledTimes(1);
      expect(h.show).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "Quota",
          description: expect.stringMatching(/Orchid: .*74% left.*1h/),
          actions: [expect.objectContaining({ label: "Open quota", run: expect.any(Function) })],
        }),
      );
      const [toast] = h.show.mock.calls[0];
      toast.actions![0].run();
      expect(h.open).toHaveBeenCalledWith("quota");
      await vi.advanceTimersByTimeAsync(3000);
      expect(h.show.mock.results[0].value.Dismiss).toHaveBeenCalledTimes(1);
      h.dispose();
      toast.actions![0].run();
      expect(h.open).toHaveBeenCalledTimes(1);
    },
  );

  it("dismisses a persistent all-provider error after the configured seconds", async () => {
    const h = host();
    const snapshot = answer("Offline", 1, { "toast.seconds": 2, "toast.afterReply": "off" });
    snapshot.providers[0].error = { code: "network" };
    h.calls[0].finish(snapshot);
    await settle();
    h.emit("session.execution.succeeded", { sessionID: "a", eventLocation: { directory: "/one" } });
    h.calls[1].finish(snapshot);
    await settle();
    expect(h.show).toHaveBeenCalledWith(expect.objectContaining({ variant: "error", duration: 2 }));
    const dismiss = h.show.mock.results[0].value.Dismiss;
    await vi.advanceTimersByTimeAsync(1999);
    expect(dismiss).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(dismiss).toHaveBeenCalledTimes(1);
    h.dispose();
    expect(dismiss).toHaveBeenCalledTimes(1);
  });

  it("keeps queued reset notices and visible toasts across routes without showing stale turns", async () => {
    const h = host();
    const values = { "toast.resetNotice": "all", "toast.afterReply": "always" };
    h.calls[0].finish(answer("First", 1, values));
    await settle();
    const eventLocation = { directory: "/one" };
    h.emit("session.execution.succeeded", { sessionID: "a", eventLocation });
    const snapshot = answer("First", 2, values);
    snapshot.resetNotices.push({
      id: "waiting",
      atMs: Date.now(),
      rowId: "openai.week",
      providerId: "openai",
      label: "Weekly",
      window: "week",
      percentRemaining: 100,
    });
    h.emit(changed, { snapshot, eventLocation });
    expect(h.show).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(100);
    h.route({ ...first, id: "b", directory: "/two" });
    h.calls[2].finish(answer("Second", 1, values));
    await settle();
    expect(h.show).toHaveBeenCalledTimes(1);
    h.calls[1].finish(snapshot);
    await settle();
    expect(h.show).toHaveBeenCalledTimes(1);
    expect(h.show).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Quota available",
        description: expect.stringContaining("First"),
      }),
    );
    const dismiss = h.show.mock.results[0].value.Dismiss;
    h.route(first);
    h.calls[3].finish(snapshot);
    await settle();
    expect(h.show).toHaveBeenCalledTimes(1);
    expect(dismiss).not.toHaveBeenCalled();
    expect(h.listeners()).toBe(11);
    h.dispose();
    expect(dismiss).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("uses shared turn triggers and announces a reset once, after the pending turn", async () => {
    const h = host();
    const options = {
      "toast.afterQuestion": true,
      "toast.afterReply": "always",
      "toast.resetNotice": "all",
    };
    h.calls[0].finish(answer("QuotaTest", 1, options));
    await settle();
    const turn = {
      sessionID: "a",
      eventLocation: { directory: "/one" },
      id: "question",
      name: "question",
    };
    h.emit("session.execution.succeeded", { ...turn, sessionID: "b" });
    h.emit("session.compaction.ended", { ...turn, eventLocation: { directory: "/two" } });
    h.emit("session.tool.input.started", turn);
    h.emit("session.tool.failed", turn);
    h.emit("session.tool.success", turn);
    expect(h.calls).toHaveLength(1);
    h.emit("session.step.ended", turn);
    h.calls[1].finish(answer("QuotaTest", 2, options));
    await settle();
    expect(h.show).not.toHaveBeenCalled();
    h.emit("session.tool.input.started", turn);
    h.emit("session.tool.success", turn);
    const snapshot = answer("QuotaTest", 3, options);
    snapshot.resetNotices.push({
      id: "reset",
      atMs: Date.now(),
      rowId: "openai.week",
      providerId: "openai",
      label: "Weekly",
      window: "week",
      percentRemaining: 100,
    });
    h.emit(changed, { snapshot, eventLocation: turn.eventLocation });
    expect(h.show).not.toHaveBeenCalled();
    h.calls[2].finish(snapshot);
    await settle();
    expect(h.show).toHaveBeenCalledTimes(2);
    expect(h.show).toHaveBeenLastCalledWith(
      expect.objectContaining({
        title: "Quota available",
        description: expect.stringContaining("100%"),
      }),
    );
    h.emit(changed, { snapshot, eventLocation: turn.eventLocation });
    expect(h.show).toHaveBeenCalledTimes(2);
    for (const type of ["session.execution.succeeded", "session.compaction.ended"]) {
      h.emit(type, turn);
      expect(h.calls.at(-1)?.input).toEqual({ reason: "turn", sessionID: "a" });
      h.calls.at(-1)!.finish(snapshot);
      await settle();
    }
    expect(h.show).toHaveBeenCalledTimes(4);
    h.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });
});
