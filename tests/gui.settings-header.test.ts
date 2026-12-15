import { createRoot } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import {
  createSearchScrollState,
  handleSearchShortcut,
  isBlockedByModal,
  isTextEditableTarget,
  PageHeader,
} from "../src/gui/settings-page.js";
import { STYLE } from "../src/gui/style.js";
import { stubJsx } from "./helpers/fake-tui-host.js";

class FakeElement {
  readonly tagName: string;
  readonly attrs: Record<string, string>;
  readonly classes: Set<string>;
  parentElement: FakeElement | null = null;
  isContentEditable = false;
  isConnected = true;
  scrollTop = 0;
  scrollHeight = 100;
  clientHeight = 100;
  overflowY = "visible";
  visible = true;
  focusedWith: FocusOptions | undefined;
  blurred = false;
  scrolledIntoView: ScrollIntoViewOptions | undefined;

  constructor(
    tagName: string,
    options: {
      attrs?: Record<string, string>;
      classes?: string[];
      parent?: FakeElement;
      isContentEditable?: boolean;
      overflowY?: string;
      scrollTop?: number;
      scrollHeight?: number;
      clientHeight?: number;
      visible?: boolean;
    } = {},
  ) {
    this.tagName = tagName.toLowerCase();
    this.attrs = options.attrs ?? {};
    this.classes = new Set(options.classes ?? []);
    this.parentElement = options.parent ?? null;
    this.isContentEditable = options.isContentEditable ?? false;
    this.overflowY = options.overflowY ?? "visible";
    this.scrollTop = options.scrollTop ?? 0;
    this.scrollHeight = options.scrollHeight ?? 100;
    this.clientHeight = options.clientHeight ?? 100;
    this.visible = options.visible ?? true;
  }

  getAttribute(name: string) {
    return this.attrs[name] ?? null;
  }

  contains(other: FakeElement | null): boolean {
    for (let current = other; current; current = current.parentElement) {
      if (current === this) return true;
    }
    return false;
  }

  matches(selector: string): boolean {
    return selector.split(",").some((part) => {
      const trimmed = part.trim();
      if (trimmed.startsWith(".")) return this.classes.has(trimmed.slice(1));
      return this.tagName === trimmed.toLowerCase();
    });
  }

  closest(selector: string): FakeElement | null {
    if (this.matches(selector)) return this;
    return this.parentElement?.closest(selector) ?? null;
  }

  getClientRects() {
    return this.visible ? [{ width: 100, height: 24 }] : [];
  }

  focus(options?: FocusOptions) {
    this.focusedWith = options;
  }

  blur() {
    this.blurred = true;
  }

  scrollIntoView(options?: ScrollIntoViewOptions) {
    this.scrolledIntoView = options;
  }
}

function stubDom(options: { modals?: FakeElement[]; activeElement?: FakeElement | null } = {}) {
  vi.stubGlobal("Node", FakeElement);
  vi.stubGlobal("Element", FakeElement);
  vi.stubGlobal("HTMLElement", FakeElement);
  vi.stubGlobal("document", {
    activeElement: options.activeElement ?? null,
    scrollingElement: null,
    querySelectorAll: () => options.modals ?? [],
  });
  vi.stubGlobal("getComputedStyle", (el: FakeElement) => ({ overflowY: el.overflowY }));
}

function keyEvent(key: string, target: FakeElement | null) {
  let prevented = false;
  let stopped = false;
  return {
    key,
    target,
    defaultPrevented: false,
    isComposing: false,
    ctrlKey: false,
    altKey: false,
    metaKey: false,
    preventDefault() {
      prevented = true;
    },
    stopPropagation() {
      stopped = true;
    },
    get prevented() {
      return prevented;
    },
    get stopped() {
      return stopped;
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

it("keeps the intro outside the non-wrapping title and save status row", () => {
  stubJsx();
  createRoot((dispose) => {
    const header = PageHeader({
      ctx: { t: (key: string) => key } as never,
      actions: "actions",
    });
    expect(header).toMatchObject({
      props: {
        children: [
          { props: { class: "settings-tab-header-row", children: [{ type: "h2" }, "actions"] } },
          { props: { children: "settings.intro" } },
          undefined,
        ],
      },
    });
    dispose();
  });
  expect(STYLE).toMatch(
    /\.oq-settings \.settings-tab-header\.settings-tab-header--stacked \{[^}]*gap: 8px/u,
  );
  expect(STYLE).toMatch(/\.oq-shead-actions \{[^}]*flex-wrap: nowrap/u);
  expect(STYLE).toMatch(/\.oq-shead-actions > span \{[^}]*white-space: nowrap/u);
  expect(STYLE).toMatch(/\.oq-ssearch \{[^}]*gap: 0/u);
  expect(STYLE).toMatch(/\.oq-ssearch button \{[^}]*margin-left: -32px/u);
  expect(STYLE).toMatch(/\.oq-ssearch > span\.oq-ssearch-active \{[^}]*margin-left: 12px/u);
});

describe("Desktop settings search shortcuts and scroll", () => {
  it("allows / from non-text inputs and blocks it from text fields and external modals", () => {
    const settingsDialog = new FakeElement("div", { attrs: { role: "dialog" } });
    const container = new FakeElement("div", {
      classes: ["oq-settings"],
      parent: settingsDialog,
    });
    const searchInput = new FakeElement("input", {
      attrs: { type: "search" },
      parent: container,
    });
    const checkbox = new FakeElement("input", { attrs: { type: "checkbox" }, parent: container });
    const textInput = new FakeElement("input", { attrs: { type: "text" }, parent: container });
    const plainInput = new FakeElement("input", { parent: container });
    const editable = new FakeElement("div", { parent: container, isContentEditable: true });
    const nativeModal = new FakeElement("dialog", { attrs: { open: "" } });

    stubDom({ modals: [settingsDialog] });

    expect(isTextEditableTarget(checkbox)).toBe(false);
    expect(isTextEditableTarget(textInput)).toBe(true);
    expect(isTextEditableTarget(plainInput)).toBe(true);
    expect(isTextEditableTarget(editable)).toBe(true);
    expect(isBlockedByModal(searchInput as never)).toBe(false);

    const slashOnCheckbox = keyEvent("/", checkbox);
    expect(
      handleSearchShortcut(slashOnCheckbox as never, {
        input: searchInput as never,
        query: "",
        clear: vi.fn(),
      }),
    ).toBe(true);
    expect(slashOnCheckbox.prevented).toBe(true);
    expect(searchInput.focusedWith).toEqual({ preventScroll: true });

    const slashOnText = keyEvent("/", textInput);
    expect(
      handleSearchShortcut(slashOnText as never, {
        input: searchInput as never,
        query: "",
        clear: vi.fn(),
      }),
    ).toBe(false);

    stubDom({ modals: [settingsDialog, nativeModal] });
    expect(isBlockedByModal(searchInput as never)).toBe(true);
    const slashBehindDialog = keyEvent("/", checkbox);
    expect(
      handleSearchShortcut(slashBehindDialog as never, {
        input: searchInput as never,
        query: "",
        clear: vi.fn(),
      }),
    ).toBe(false);
  });

  it("clears an active search on Escape from filtered controls while leaving select and sidebar alone", () => {
    const screen = new FakeElement("div", { classes: ["settings-screen"] });
    const sidebarSearch = new FakeElement("input", { attrs: { type: "search" }, parent: screen });
    const container = new FakeElement("div", { classes: ["oq-settings"], parent: screen });
    const searchInput = new FakeElement("input", {
      attrs: { type: "search" },
      parent: container,
    });
    const toggle = new FakeElement("button", { parent: container });
    const select = new FakeElement("select", { parent: container });

    stubDom({ activeElement: toggle });

    const clear = vi.fn();
    const escOnToggle = keyEvent("Escape", toggle);
    expect(
      handleSearchShortcut(escOnToggle as never, {
        input: searchInput as never,
        query: "codex",
        clear,
      }),
    ).toBe(true);
    expect(escOnToggle.prevented).toBe(true);
    expect(escOnToggle.stopped).toBe(true);
    expect(clear).toHaveBeenCalledTimes(1);

    const escOnScreen = keyEvent("Escape", screen);
    expect(
      handleSearchShortcut(escOnScreen as never, {
        input: searchInput as never,
        query: "codex",
        clear,
      }),
    ).toBe(true);
    expect(clear).toHaveBeenCalledTimes(2);

    const escOnSelect = keyEvent("Escape", select);
    expect(
      handleSearchShortcut(escOnSelect as never, {
        input: searchInput as never,
        query: "codex",
        clear,
      }),
    ).toBe(false);

    const escOnSidebar = keyEvent("Escape", sidebarSearch);
    expect(
      handleSearchShortcut(escOnSidebar as never, {
        input: searchInput as never,
        query: "codex",
        clear,
      }),
    ).toBe(false);

    const escWhenEmpty = keyEvent("Escape", toggle);
    expect(
      handleSearchShortcut(escWhenEmpty as never, {
        input: searchInput as never,
        query: "",
        clear,
      }),
    ).toBe(false);
  });

  it("preserves scroll on whitespace-only input and restores scroll when clearing a filter", async () => {
    const scroller = new FakeElement("div", {
      overflowY: "auto",
      scrollTop: 720,
      scrollHeight: 2000,
      clientHeight: 600,
    });
    const container = new FakeElement("div", { classes: ["oq-settings"], parent: scroller });
    stubDom();

    const scroll = createSearchScrollState();

    // Whitespace-only when unfiltered must not scroll.
    scroll.beforeChange(false, false, container as never);
    scroll.afterChange(false, false, () => container as never);
    await Promise.resolve();
    expect(container.scrolledIntoView).toBeUndefined();
    expect(scroller.scrollTop).toBe(720);

    // Entering a filter saves 720 and jumps to top.
    scroll.beforeChange(false, true, container as never);
    scroll.afterChange(false, true, () => container as never);
    await Promise.resolve();
    expect(container.scrolledIntoView).toEqual({ block: "start" });
    scroller.scrollTop = 0;

    // Refining keeps the original saved scroll position.
    scroll.beforeChange(true, true, container as never);
    scroll.afterChange(true, true, () => container as never);
    await Promise.resolve();

    // Clearing restores 720.
    scroll.beforeChange(true, false, container as never);
    scroll.afterChange(true, false, () => container as never);
    await Promise.resolve();
    expect(scroller.scrollTop).toBe(720);
  });
});
