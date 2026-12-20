/**
 * The Toast page of the quota window's Settings (`src/tui/window/settings.tsx`): leaving it
 * closes the preview toast. These tests run Solid's browser build, as OpenCode does, so the
 * page's effects run and its props change; the other window tests run the server build, where
 * effects never run.
 */
import { createRoot, createSignal } from "solid-js";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { SettingsTab } from "../src/tui/display.js";
import { createFileDisplay } from "../src/tui/display.js";
import { createServerSettings } from "../src/tui/server-settings.js";
import { createSettingsEditor } from "../src/tui/window/settings.tsx";
import { createQuotaWindow } from "../src/tui/window/shell.tsx";
import { createFakeTuiHost, stubJsx } from "./helpers/fake-tui-host.js";
import { activeLabels, findAll, type Node, settingLine, THEME } from "./helpers/jsx-tree.js";

vi.mock("solid-js", () => import("../node_modules/solid-js/dist/solid.js"));

/** Read the browser build's Show and For accessors as the renderer would. */
function rendered(node: unknown): unknown {
  if (typeof node === "function") return rendered(node());
  if (Array.isArray(node)) return node.map(rendered);
  if (!node || typeof node !== "object" || !("props" in node)) return node;
  const { type, props } = node as Node;
  return { type, props: { ...props, children: rendered(props.children) } };
}

/** The Settings editor on a fake host, with the toasts' preview calls counted. */
function startEditor() {
  const tui = createFakeTuiHost({ route: { type: "session", sessionID: "ses_1" }, theme: THEME });
  const values: Record<string, unknown> = {};
  const display = createFileDisplay(
    createServerSettings({
      settings: async () => ({ values: { ...values }, fromFile: [], providers: [], custom: [] }),
      saveSettings: async () => ({ ok: true, issues: [] }),
    }),
  );
  const toasts = { preview: vi.fn(), closePreview: vi.fn() };
  const settings = createSettingsEditor(tui.context as never, display, toasts);
  return { settings, toasts, tui, display, values };
}

/** A window's Settings body on `tab`; `show` shows another page, `dispose` takes it away. */
function drawBody(settings: ReturnType<typeof startEditor>["settings"], tab: SettingsTab) {
  return createRoot((dispose) => {
    const [page, show] = createSignal<SettingsTab>(tab);
    settings.Body({
      get tab() {
        return page();
      },
      showPage: show,
      host: { quota: { snapshot: () => undefined } } as never,
      sessionID: "ses_1",
      box: () => undefined,
      scroll: () => undefined,
      width: 80,
      nowMs: Date.now(),
    });
    return { show, dispose };
  });
}

describe("the Settings window's Toast page", () => {
  beforeEach(() => {
    stubJsx();
  });

  async function startWindow() {
    const { settings, toasts, tui, display, values } = startEditor();
    const host = {
      theme: () => THEME,
      display: display.shown,
      quota: { watch: () => () => {}, snapshot: () => undefined },
    };
    const window = createQuotaWindow(tui.context as never, host as never, settings);
    await settings.loadSaved();
    const hide = settings.sidebarShown();
    window.open("settings");
    hide();
    const redraw = () =>
      createRoot((dispose) => ({ tree: rendered(window.Slot({ sessionID: "ses_1" })), dispose }));
    const receive = (menu: string) => {
      values["system.settingsMenu"] = menu;
      display.server.receive({ values: { ...values }, fromFile: [], providers: [], custom: [] });
    };
    return { settings, toasts, tui, display, window, redraw, receive };
  }

  it("keeps keyboard focus when the sidebar hides after a live switch", async () => {
    vi.useFakeTimers();
    const { settings, tui, redraw, receive } = await startWindow();
    const view = redraw();
    try {
      const box = tui.box();
      findAll(view.tree, (node) => node.props?.focusable === true)[0]!.props.ref(box);
      receive("classic");
      const hide = settings.sidebarShown();
      await vi.advanceTimersByTimeAsync(100);
      receive("new");
      await vi.advanceTimersByTimeAsync(100);
      expect(tui.keyboard.current).toBe(box);
      // The host redraw can run after the command's own delayed focus.
      tui.box().focus();
      hide();
      await vi.advanceTimersByTimeAsync(0);
      expect(tui.keyboard.current).toBe(box);
    } finally {
      view.dispose();
      vi.useRealTimers();
    }
  });

  it("closes Classic's automatic preview when a live change returns to Customize on Toast", async () => {
    const { settings, toasts, window, redraw, receive } = await startWindow();
    const view = redraw();
    settingLine(view.tree, "tab:toast")[0]!.props.onMouseUp({ button: 0 });
    expect(settings.studioSurface()).toBe("toast");
    receive("classic");
    window.open("toast");
    const classic = redraw();
    expect(toasts.preview).toHaveBeenCalledExactlyOnceWith("ses_1");
    toasts.closePreview.mockClear();
    receive("new");
    expect(settings.studioSurface()).toBe("toast");
    expect(toasts.closePreview).toHaveBeenCalledOnce();
    expect(toasts.preview).toHaveBeenCalledOnce();
    classic.dispose();
    view.dispose();
  });

  it("follows live menu changes without losing the draft or leaving a preview behind", async () => {
    const { settings, toasts, tui, display, window, redraw, receive } = await startWindow();
    const view = redraw();
    settingLine(view.tree, "tab:toast")[0]!.props.onMouseUp({ button: 0 });
    const toast = redraw();
    settingLine(toast.tree, "test")[0]!.props.onMouseUp({ button: 0 });
    expect(toasts.preview).toHaveBeenCalledWith("ses_1", "test");
    display.server.set("layout.indent", 3);
    receive("classic");
    expect(settings.studioSurface()).toBeUndefined();
    expect(toasts.closePreview).toHaveBeenCalled();
    expect(tui.dispatch.mock.calls).toEqual([
      ["session.sidebar.toggle"],
      ["session.sidebar.toggle"],
    ]);
    const classic = redraw();
    expect(activeLabels(classic.tree)).toEqual(expect.arrayContaining(["Layout", "All places"]));
    for (const page of [
      "layout",
      "sidebar",
      "collapsed",
      "statusLine",
      "toast",
      "colors",
    ] as const) {
      window.open(page);
      receive("new");
      expect(settings.studioSurface()).toBeDefined();
      receive("classic");
    }
    await settings.loadSaved();
    expect(display.server.dirty()).toBe(true);
    expect(display.shown().layout.indent).toBe(3);
    classic.dispose();
    toast.dispose();
    view.dispose();
  });

  it("shows the preview, and closes it once when the window shows another page", () => {
    const { settings, toasts } = startEditor();
    const body = drawBody(settings, "toast");
    expect(toasts.preview).toHaveBeenCalledWith("ses_1");
    expect(toasts.closePreview).not.toHaveBeenCalled();
    body.show("colors");
    expect(toasts.closePreview).toHaveBeenCalledTimes(1);
    body.dispose();
    expect(toasts.closePreview).toHaveBeenCalledTimes(1);
  });

  it("closes the preview when the window closes on the Toast page", () => {
    const { settings, toasts } = startEditor();
    drawBody(settings, "toast").dispose();
    expect(toasts.closePreview).toHaveBeenCalledTimes(1);
  });

  it("keeps the preview open while a window OpenCode drew again still shows the page", () => {
    const { settings, toasts } = startEditor();
    const old = drawBody(settings, "toast");
    const drawnAgain = drawBody(settings, "toast");
    old.dispose();
    expect(toasts.closePreview).not.toHaveBeenCalled();
    drawnAgain.show("colors");
    expect(toasts.closePreview).toHaveBeenCalledTimes(1);
  });
});
