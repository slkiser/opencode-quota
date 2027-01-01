import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { expect, vi } from "vite-plus/test";
import type { QuotaSnapshot } from "../../src/core/types.js";
import type {
  RuneSession,
  RuneEvent,
  RuneContribution,
  RuneNode,
  RuneView,
  RuneBox,
  RuneDrop,
  RuneUI,
  RuneProps,
  RuneServices,
  RuneContext,
} from "../../src/rune/host-types.js";
import { providerSnapshot, quotaRow } from "./fake-answers.js";

const source = readFileSync(
  new URL("../../dist/gui-experimental/init.js", import.meta.url),
  "utf8",
);
export const changed = "rpc.slkiser.opencode-quota.changed";
export const first = { serverId: "local", id: "a", directory: "/one" };
export const props = { sessionId: "a", directory: "/one" };
export const settle = () => vi.advanceTimersByTimeAsync(0);

export function answer(
  label: string,
  revision = 1,
  values: Record<string, unknown> = {},
): QuotaSnapshot {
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
  reply(output: unknown): void;
  finish(snapshot: QuotaSnapshot): void;
  fail(reason: unknown): void;
};
export type Tree = RuneBox & {
  kind?: string;
  data?: string;
  group?: string;
  onDrop?(event: RuneDrop): void;
  onKey?(event: { keyName?: string }): void;
  id?: string;
  title?: string;
  description?: string;
  color?: string | object;
  weight?: string;
  value?: string;
  options?: { value: string; label: string }[];
  checked?: boolean;
  pressed?: boolean;
  disabled?: boolean;
  invalid?: boolean;
  editor?: ReturnType<typeof editor>;
  onChange?: (event: { value?: string; checked?: boolean }) => void;
  text?: string;
  children?: Tree[];
};
export function nodes(tree: Tree | null): Tree[] {
  return tree ? [tree, ...(tree.children ?? []).flatMap(nodes)] : [];
}

export function named(tree: Tree, text: string) {
  const node = nodes(tree).find((item) => item.text === text);
  if (!node) throw new Error("Missing " + text);
  return node;
}

export function tracks(tree: Tree | null, h = 6) {
  return nodes(tree).filter((node) => node.kind === "box" && node.h === h && !node.pin);
}

function editor(initial = "") {
  let text = initial;
  let focused = false;
  const Changed = signal<string>();
  const Submitted = signal<string>();
  const FocusChanged = signal<boolean>();
  return {
    Changed,
    Submitted,
    FocusChanged,
    Text: () => text,
    Focused: () => focused,
    Focus() {
      focused = true;
      FocusChanged.emit(true);
    },
    Version: () => text.length,
    SetText(next: string) {
      text = next;
      Changed.emit(text);
    },
    type(next: string) {
      focused = true;
      text = next;
      Changed.emit(text);
    },
    Blur() {
      focused = false;
      FocusChanged.emit(false);
    },
    blur() {
      this.Blur();
    },
  };
}
export function keyed(tree: Tree, key: string) {
  const found = nodes(tree).find((node) => node.key === key);
  if (!found) throw new Error("Missing control " + key);
  return found;
}
export function host(
  initial: RuneSession | null = first,
  initialSelectedServer: string | null = null,
  initialComposerDirectory = "",
) {
  let session = initial;
  let selectedServer = initialSelectedServer;
  let composerDirectory = initialComposerDirectory;
  const routed = signal<RuneSession | undefined>();
  const updated = signal<RuneSession>();
  const serversChanged = signal<[]>();
  const connected = signal<boolean>();
  const disposing = signal();
  const events: {
    server: string;
    type: string;
    channel: ReturnType<typeof signal<RuneEvent>>;
  }[] = [];
  const calls: Call[] = [];
  const compact = vi.fn();
  const side = {
    width: 0,
    narrow: false,
    open: true,
    resize: vi.fn<(width: number) => void>(),
    tabs: new Map<string, ReturnType<RuneServices["Layout"]["PanelState"]>>([
      ["opencode-quota:quota", "visible"],
    ]),
  };
  const openSettings = vi.fn(),
    copy = vi.fn(),
    togglePanel = vi.fn(),
    refreshDialog = vi.fn();
  const editors: ReturnType<typeof editor>[] = [];
  let settingsOpen = false;
  let settings!: Spec<"AddSettingsPage">;
  const show = vi.fn((_spec: Parameters<RuneServices["Toast"]["Show"]>[0]) => ({
    Dismiss: vi.fn(),
  }));
  const open = vi.fn();
  const close = vi.fn();
  const redraw = vi.fn();
  const withdrawn = vi.fn();
  const contribution = { Refresh: redraw, Withdraw: withdrawn };
  const visibility = signal<boolean>();
  const services: RuneServices = {
    Composer: { Directory: () => composerDirectory },
    App: { VisibilityChanged: visibility },
    Servers: { Current: () => session?.serverId ?? selectedServer, Changed: serversChanged },
    Sessions: { Routed: () => session, RoutedChanged: routed, Changed: updated },
    Server: {
      Connected: connected,
      OnEvent(type, options) {
        const server = options.server ?? "local";
        expect(events.some((entry) => entry.server === server && entry.type === type)).toBe(false);
        const channel = signal<RuneEvent>();
        events.push({ server, type, channel });
        return channel;
      },
      RpcAsync(id, method, input, options) {
        return new Promise((resolve, reject) =>
          calls.push({
            id,
            method,
            input,
            options,
            reply: (output) => resolve({ ok: true, status: 200, json: { output } }),
            finish: (snapshot) =>
              resolve({ ok: true, status: 200, json: { output: { snapshot } } }),
            fail: (reason) => reject(typeof reason === "string" ? new Error(reason) : reason),
          }),
        );
      },
    },
    Dialog: { Open: open, Close: close, IsOpen: () => open.mock.calls.length > 0 },
    I18n: { Date: (ms, style) => style + " " + ms },
    System: { CopyText: copy },
    Layout: {
      OpenSettings: openSettings,
      TogglePanel: togglePanel,
      Narrow: () => side.narrow,
      RegionOpen: () => side.open,
      SideWidth: () => side.width,
      ResizeSide: side.resize,
      StoredPanels: () => [...side.tabs.keys()],
      SetPanelCompact: compact,
      PanelState: (id) => side.tabs.get(id === "quota" ? "opencode-quota:quota" : id) ?? "closed",
    },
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
    id: "opencode-quota",
    GetService: (key) => services[key],
    Disposing: disposing,
    CreateEditor(initial) {
      const field = editor(initial);
      editors.push(field);
      return field;
    },
    AddSettingsPage(spec) {
      settings = spec;
      return {
        ...contribution,
        Refresh() {
          redraw();
          if (settingsOpen)
            void Promise.resolve().then(() => {
              if (settingsOpen && settings === spec) spec.render(view, {});
            });
        },
      };
    },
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
      return { ...contribution, Refresh: refreshDialog };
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
    dragItem: (options, children) => ({ ...options, children, kind: "dragItem" }),
    dropZone: (options, children) => ({ ...options, children, kind: "dropZone" }),
    frame: (options, children) => ({ ...options, children, kind: "frame" }),
    box: (options, children = []) => ({ ...box(options, children), kind: "box" }),
    divider: (options) => ({ ...options, kind: "divider" }),
    row: (options, children) => ({ ...box(options, children), kind: "row" }),
    col: (options, children) => ({ ...box(options, children), kind: "col" }),
    button: (options) => options,
    pill: (options) => ({ ...options, key: options.key ?? "pill" }),
    select: (options) => options,
    switch: (options) => options,
    field: (options) => options,
    settingsRow: (options, control) => ({
      ...box(options, control ? [control] : []),
      kind: "settingsRow",
    }),
    settingsList: (options, rows) => ({ ...box(options, rows), kind: "settingsList" }),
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
    for (const { type: prefix, channel } of events) {
      if (type.startsWith(prefix)) channel.emit({ type, data, serverId: "local", ...overrides });
    }
  }
  return {
    ui,
    panel,
    title,
    composer,
    bottom,
    dialog,
    commands,
    get settings() {
      return settings;
    },
    editors,
    copy,
    openSettings,
    togglePanel,
    refreshDialog,
    page(target?: string) {
      settingsOpen = true;
      return settings.render(view, { target }) as Tree;
    },
    closeSettings() {
      settingsOpen = false;
    },
    visibility,
    actions: () => keyed(settings.render(view, {}) as Tree, "studio.actions"),
    call(method: string) {
      const call = calls.filter((item) => item.method === method).at(-1);
      if (!call) throw new Error("Missing RPC " + method);
      return call;
    },
    open,
    close,
    compact,
    side,
    show,
    calls,
    redraw,
    withdrawn,
    view,
    emit,
    connected,
    render: (input: RuneProps = props) => panel.render(view, input) as Tree | null,
    status: () => dialog.render(view) as Tree,
    strip: (input: RuneProps = props) => bottom.render(view, input) as Tree | null,
    route(next: RuneSession | null, beforeSignal?: () => void) {
      session = next;
      beforeSignal?.();
      routed.emit(next ?? undefined);
    },
    select(server: string | null, directory = composerDirectory) {
      selectedServer = server;
      composerDirectory = directory;
      serversChanged.emit([]);
    },
    listeners: () =>
      [
        routed,
        updated,
        serversChanged,
        connected,
        disposing,
        ...events.map((entry) => entry.channel),
      ].reduce((n, item) => n + item.size(), 0),
    dispose: () => disposing.emit(),
  };
}
