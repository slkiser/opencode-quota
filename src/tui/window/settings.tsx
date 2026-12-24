/** @jsxImportSource @opentui/solid */
/**
 * The Settings tabs edit settings.jsonc; surfaces preview saved settings with draft changes.
 * Customize opens the live studio. The keyboard index has a list left of the body (`Pages`), like Usage's ranges. When a page shows,
 * the list has the keyboard: ↑↓ change the page, → or enter go to the page's first line, and ↑
 * on that line goes back to the list.
 */
import {
  type BoxRenderable,
  type MouseEvent,
  type Renderable,
  RGBA,
  type ScrollBoxRenderable,
  TextAttributes,
} from "@opentui/core";
import type { JSX } from "@opentui/solid";
import { createEffect, createMemo, createSignal, For, on, onCleanup, Show } from "solid-js";
import type { QuotaSnapshot } from "../../core/types.js";
import { pluginSearchItem, searchSettings } from "../../settings/search.js";
import { columnsOf } from "../../view/columns.js";
import { DEFAULT_WORDS, fit } from "../../view/format.js";
import type { Surface, WindowChoice } from "../../view/select.js";
import { barSegments } from "../../view/text.js";
import { rpcErrorMessage } from "../client.js";
import {
  type DisplaySettings,
  type DisplayStore,
  isSurfaceTab,
  type SettingsTab,
} from "../display.js";
import { KEY_LAYERS } from "../key-layers.js";
import type { SurfaceHost } from "../sidebar.js";
import { segmentColor } from "../theme.js";
import type { Toasts } from "../toasts.js";
import { type OptionLine, stepSelection, type Typed } from "./option-line.js";
import { Rail, railRoom } from "./rail.js";
import {
  lineKey,
  pageSearchItems,
  type SettingTarget,
  resetPage,
  type SettingsPage,
  SWITCH_ID,
  settingsPage,
  windowTitle,
} from "./settings-page.js";
import type { WindowHost, WindowTheme } from "./shell.js";
import { type Interaction, resume, searchStudio, studioFor } from "./studio-model.js";
import { createStudio } from "./studio.js";
import {
  type SettingsEdit,
  type SurfaceEditor,
  showsRows,
  surfaceEditor,
  type TreeLine,
} from "./surface-editor.js";

export type { OptionLine } from "./option-line.js";

export const SETTINGS_TABS: ReadonlyArray<{
  tab: SettingsTab;
  title: string;
  /** A surface tab's switch on top. */
  switchTitle?: string;
  /** Its changes show in the sidebar, so it says when the sidebar is hidden. */
  watchesSidebar: boolean;
}> = [
  {
    tab: "layout",
    title: "All places",
    watchesSidebar: true,
  },
  {
    tab: "sidebar",
    title: "Sidebar",
    switchTitle: "Show the Quota panel in the session sidebar",
    watchesSidebar: true,
  },
  {
    tab: "collapsed",
    title: "Collapsed",
    switchTitle: "When the panel is collapsed, show one line per provider",
    watchesSidebar: true,
  },
  {
    tab: "statusLine",
    title: "Status line",
    switchTitle: "Show the quota status line",
    watchesSidebar: false,
  },
  {
    tab: "toast",
    title: "Toast",
    switchTitle: "Show quota toasts",
    watchesSidebar: false,
  },
  {
    tab: "colors",
    title: "Colors",
    watchesSidebar: true,
  },
  {
    tab: "providers",
    title: "Providers",
    watchesSidebar: true,
  },
];

/**
 * The Settings tabs of the window's tab bar, each with its pages: Layout has All places, then one
 * per place; the others are one page each.
 */
export const SETTINGS_GROUPS: ReadonlyArray<{ title: string; pages: readonly SettingsTab[] }> = [
  { title: "Customize", pages: ["studio"] },
  { title: "Layout", pages: ["layout", "sidebar", "collapsed", "statusLine", "toast"] },
  { title: "Colors", pages: ["colors"] },
  { title: "Providers", pages: ["providers"] },
];

export function isSettingsTab(tab: string | undefined): tab is SettingsTab {
  return tab === "studio" || SETTINGS_TABS.some((item) => item.tab === tab);
}

/** The pages of `tab`'s Settings tab when it has more than one, for the list left of the body. */
function pagesOf(tab: SettingsTab): readonly SettingsTab[] | undefined {
  const pages = SETTINGS_GROUPS.find((group) => group.pages.includes(tab))?.pages ?? [];
  return pages.length > 1 ? pages : undefined;
}

function pageTitle(tab: SettingsTab): string {
  return SETTINGS_TABS.find((item) => item.tab === tab)?.title ?? tab;
}

/** What the window keeps left of a Settings tab's body: Layout's page list, else nothing. */
export function pagesRoom(tab: string | undefined): number {
  const pages = isSettingsTab(tab) ? pagesOf(tab) : undefined;
  return pages ? railRoom(PAGE_LIST_GAP) : 0;
}

/** "Reset page" on Layout's pages, which reset only their own lines; "Reset tab" elsewhere. */
function resetLabel(tab: SettingsTab): string {
  return pagesOf(tab) ? "Reset page" : "Reset tab";
}

type Click = (run: () => void) => () => void;

const KEYS = "Quota window";
const TRANSPARENT = RGBA.fromInts(0, 0, 0, 0);
/** The selection id of Layout's page list: the list has the keyboard. */
const PAGES_ID = "pages";
/** The body starts right after the page list's line: its lines carry their own indent. */
const PAGE_LIST_GAP = 0;
const DOUBLE_CLICK_MS = 400;
/** A line's columns besides its title and value: the 3 spaces, the title's space, "‹ " and " ›". */
const LINE_FRAME = 8;
const TITLE_WIDTH = 26;
const TITLE_MIN = 12;
const VALUE_WIDTH = 24;
const VALUE_MIN = 6;

/**
 * A line's title and value widths in `width` columns: 26 and the value's own width when both
 * fit; else the title gives way first (down to 12 columns), then the value (down to 6).
 */
export function lineColumns(
  width: number | undefined,
  valueWidth = VALUE_WIDTH,
): { title: number; value: number } {
  if (width === undefined) return { title: TITLE_WIDTH, value: valueWidth };
  const room = width - LINE_FRAME;
  const title = Math.max(TITLE_MIN, Math.min(TITLE_WIDTH, room - valueWidth));
  const value = Math.max(Math.min(VALUE_MIN, valueWidth), Math.min(valueWidth, room - title));
  return { title, value };
}

/** Renderable id of a line, so the list can scroll it into view. */
function boxId(id: string): string {
  return `quota-settings.${id}`;
}

/** A tab jump mounts a fresh scrollbox. Resolve the row after layout, once the refreshed
 * settings have supplied the current rows. Older OpenTUI versions only have the direct call. */
export function scrollToSetting(scroll: ScrollBoxRenderable | undefined, id: string): void {
  if (!scroll || scroll.isDestroyed) return;
  const reveal = () => scroll.scrollChildIntoView(boxId(id));
  if (typeof scroll.afterLayout === "function") scroll.afterLayout(reveal);
  else reveal();
}

/** Renderable id of a page in Layout's page list. */
function pageId(tab: SettingsTab): string {
  return `quota-layout-page-${tab}`;
}

/**
 * One-line text that keeps its width, unless `shrink` lets it give way. With `wrap` (notes,
 * details) it goes on to more lines between words instead of being cut.
 */
export function Cell(props: {
  fg?: RGBA;
  bold?: boolean;
  shrink?: boolean;
  wrap?: boolean;
  onUp?: () => void;
  children: JSX.Element;
}): JSX.Element {
  return (
    <text
      fg={props.fg}
      attributes={props.bold ? TextAttributes.BOLD : TextAttributes.NONE}
      wrapMode={props.wrap ? "word" : "none"}
      flexShrink={props.shrink ? 1 : 0}
      selectable={false}
      onMouseUp={props.onUp}
    >
      {props.children}
    </text>
  );
}

/** A window tab's option line: title, ‹ value ›, value ▸ or a tick, color swatches, then a note. */
export function OptionRow(props: {
  line: OptionLine;
  theme: WindowTheme;
  active: boolean;
  click: Click;
  /** A press anywhere on the line. */
  press: (event: MouseEvent) => void;
  /** A click on the value or on › / ▸. */
  use: () => void;
  /** The first line of a list has no gap above its group heading. */
  first?: boolean;
  valueWidth?: number;
  /** Bar shape shows a sample in the draft's quota colors before the shape name. */
  barPreview?: DisplaySettings;
  /**
   * The line's room: the title, then the value, narrow to fit it (`lineColumns`); a note that
   * doesn't fit after the value goes on a line under it.
   */
  width?: number;
  /** The input that replaces the value while the line takes typing, `width` columns wide. */
  input?: (width: number) => JSX.Element;
}): JSX.Element {
  const line = props.line;
  const fg = () => (props.active ? props.theme.text.action.primary.focused : props.theme.text.base);
  const arrow = () => (props.active ? fg() : props.theme.text.action.primary.selected);
  const note = () => line.note?.() ?? "";
  const columns = () => lineColumns(props.width, props.valueWidth);
  function value(): JSX.Element {
    const width = columns().value;
    const display = props.barPreview;
    if (!display || display.layout.bar === "none") return fit(line.value(), width);
    const cells = 5;
    const sample = barSegments(display.layout.bar, 60, cells, undefined, DEFAULT_WORDS);
    return [
      ...sample.map((part) => (
        <span style={{ fg: segmentColor(props.theme, display, part) }}>{part.text}</span>
      )),
      fit(` ${line.value()}`, width - cells),
    ];
  }
  /** Where the value starts: past the 3 spaces, the title, its space and the "‹ ". */
  const valueColumn = () => 3 + columns().title + 1 + 2;
  const noteInline = () => {
    if (props.width === undefined) return true;
    const swatches = 3 * (line.swatches?.() ?? []).length;
    const end = valueColumn() + columns().value + 2 + swatches;
    return end + 3 + columnsOf(note()) <= props.width;
  };
  const indent = "  ".repeat(line.depth ?? 0);
  // A tick without a word has the value's room too, so a long name shows whole.
  const titleWidth = () =>
    line.tick && !line.value() ? columns().title + 2 + columns().value : columns().title;
  /** On the selected line's highlight, the highlight's text color; under it, its own color. */
  const noteColor = (onHighlight: boolean) =>
    props.active && onHighlight
      ? fg()
      : line.warning
        ? props.theme.text.feedback.warning.base
        : props.theme.text.muted;
  return (
    <>
      <Show when={line.group}>
        <box paddingTop={props.first ? 0 : 1}>
          <Cell fg={props.theme.text.action.primary.selected} bold>{` ${line.group}`}</Cell>
        </box>
      </Show>
      <Show when={line.gap}>
        <box height={1} />
      </Show>
      <box
        id={boxId(line.id)}
        flexDirection="row"
        backgroundColor={props.active ? props.theme.background.action.primary.focused : TRANSPARENT}
        onMouseDown={props.press}
      >
        <Cell fg={fg()} onUp={line.tick ? props.click(props.use) : undefined}>
          {`   ${indent}${fit(line.title, titleWidth() - indent.length)} `}
        </Cell>
        <Cell fg={arrow()} onUp={props.click(() => line.cycle?.(-1))}>
          {line.cycle && !line.tick ? "‹ " : "  "}
        </Cell>
        <Show
          when={props.input}
          fallback={
            <Cell fg={line.tick ? noteColor(true) : fg()} onUp={props.click(props.use)}>
              {value()}
            </Cell>
          }
        >
          {props.input?.(columns().value)}
        </Show>
        <Cell fg={arrow()} onUp={props.click(props.use)}>
          {line.run ? " ▸" : line.cycle && !line.tick ? " ›" : "  "}
        </Cell>
        <Show when={line.swatches}>
          <Cell>
            {(line.swatches?.() ?? []).map((color) => (
              <span style={{ fg: color }}>{" ██"}</span>
            ))}
          </Cell>
        </Show>
        <Show when={note() && noteInline()}>
          <box paddingLeft={3} flexShrink={1}>
            <Cell fg={noteColor(true)} shrink wrap>
              {note()}
            </Cell>
          </box>
        </Show>
      </box>
      <Show when={note() && !noteInline()}>
        <box paddingLeft={valueColumn()} width={props.width}>
          <Cell fg={noteColor(false)} shrink wrap>
            {note()}
          </Cell>
        </box>
      </Show>
      <Show when={line.detail}>
        <box paddingLeft={valueColumn()} width={props.width}>
          <Cell fg={props.theme.text.muted} shrink wrap>
            {line.detail}
          </Cell>
        </box>
      </Show>
    </>
  );
}

export type SettingsEditor = ReturnType<typeof createSettingsEditor>;

type SidebarState = { state: "idle" } | { state: "unchanged" } | { state: "hidden-by-settings" };

export function createSettingsEditor(
  api: WindowHost,
  display: DisplayStore,
  toasts: Pick<Toasts, "preview" | "closePreview">,
) {
  const [tab, setTabNow] = createSignal<SettingsTab>();
  const [selected, setSelected] = createSignal("");
  const [mode, enter] = createSignal<Interaction>({ state: "browse" });
  const [studio, updateStudio] = createSignal(studioFor());
  const [measured, setMeasured] = createSignal({ sidebar: 36, statusLine: 0, above: 0 });
  const currentSurface = () => (tab() === "studio" ? studio().surface : tab());
  const typing = () => {
    const current = mode();
    return current.state === "rename" ? current.input : undefined;
  };
  const setTyping = (input: NonNullable<ReturnType<typeof typing>> | undefined) => {
    const current = mode();
    const back = current.state === "rename" ? current.back : current;
    enter(input ? { state: "rename", input, back } : back);
  };
  const search = () => {
    const current = mode();
    return current.state === "search" ? current : undefined;
  };
  const setSearch = (input: { query: string; cursor: number } | undefined) => {
    const current = mode();
    const back = current.state === "search" ? current.back : current;
    enter(input ? { state: "search", ...input, back } : back);
  };
  const confirming = () => mode().state === "confirm";
  const setConfirming = (ask: boolean) => {
    if (ask && !confirming()) enter({ state: "confirm", back: mode() });
    if (!ask && confirming()) enter(resume(mode()));
  };
  const [revealed, setRevealed] = createSignal<string>();
  let searchInput: Renderable | undefined;
  const [sidebars, setSidebars] = createSignal(0);
  const [sidebar, setSidebar] = createSignal<SidebarState>({ state: "idle" });

  function toggleSidebar(): boolean {
    try {
      api.keymap.dispatch("session.sidebar.toggle");
      return true;
    } catch {
      // Hosts without this command can still show the editing note in the sidebar.
      return false;
    }
  }

  function restoreSidebar(): void {
    const restore = sidebar().state === "hidden-by-settings" && sidebars() === 0;
    setSidebar({ state: "idle" });
    if (restore) toggleSidebar();
  }

  let lastPress = { id: "", atMs: 0 };
  /** Windows showing the Toast page: OpenCode can draw the window again before the old one goes. */
  let toastPages = 0;
  /** The inline input while a line takes typing; its keys work only while it has the keyboard. */
  let typingInput: Renderable | undefined;
  const theme = () => api.theme;
  const shown = () => display.shown();
  const server = display.server;
  const settingsMenu = () =>
    server.value("system.settingsMenu") === "classic" ? "classic" : "new";
  const dirty = server.dirty;
  const discard = server.discard;

  /** `tab`'s page over this window's draft. */
  function pageOf(
    settingsTab: SettingsTab,
    snapshot: QuotaSnapshot | undefined,
    refocus: () => void,
    reveal: string | true | undefined = revealed(),
  ): SettingsPage {
    return settingsPage({ tab: settingsTab, draft: display, snapshot, host: api, refocus, reveal });
  }

  /** `run` as a click handler that skips the click OpenCode sends right after a drag. */
  const click: Click = (run) => () => {
    if (mode().state !== "dropped" && mode().state !== "drag") run();
  };

  /** Two presses on the same line within 400 ms. */
  function isDoubleClick(id: string): boolean {
    const now = Date.now();
    const double = lastPress.id === id && now - lastPress.atMs < DOUBLE_CLICK_MS;
    lastPress = double ? { id: "", atMs: 0 } : { id, atMs: now };
    return double;
  }

  function firstLine(settingsTab: SettingsTab | undefined): string {
    if (settingsTab === undefined) return "";
    if (settingsTab === "studio")
      return studio().surface === "sidebar" || studio().surface === "collapsed"
        ? "title"
        : "tab:" + studio().surface;
    if (pagesOf(settingsTab)) return PAGES_ID;
    if (isSurfaceTab(settingsTab)) return SWITCH_ID;
    return pageOf(settingsTab, undefined, () => {}).options[0]?.id ?? "";
  }

  /** Read settings before the first menu choice, or refresh the page already on screen. */
  async function loadServer(settingsTab?: SettingsTab): Promise<boolean> {
    try {
      await server.load();
    } catch (error) {
      api.ui.toast.show({
        variant: "error",
        title: "Quota settings not loaded",
        message: rpcErrorMessage(error),
      });
      return false;
    }
    if (settingsTab && tab() === settingsTab && selected() === "")
      setSelected(firstLine(settingsTab));
    return server.saved() !== undefined;
  }

  function Button(props: { label: string; primary?: boolean; run: () => void }): JSX.Element {
    const { text, background } = theme();
    if (tab() === "studio")
      return (
        <text
          fg={props.primary ? text.action.primary.selected : text.muted}
          selectable={false}
          onMouseUp={click(props.run)}
        >
          {props.label}
        </text>
      );
    return (
      <box
        paddingLeft={2}
        paddingRight={2}
        flexShrink={0}
        alignSelf="flex-start"
        backgroundColor={props.primary ? background.action.primary.focused : background.raised.high}
        onMouseUp={click(props.run)}
      >
        <Cell fg={props.primary ? text.action.primary.focused : text.base}>{props.label}</Cell>
      </box>
    );
  }

  /**
   * Layout's pages, left of the body (`rail.tsx`). A click shows a page and gives the list the
   * keyboard.
   */
  function Pages(props: { tab: SettingsTab; showPage: (tab: SettingsTab) => void }): JSX.Element {
    return (
      <Show when={pagesOf(props.tab)}>
        {(pages: () => readonly SettingsTab[]) => (
          <Rail
            items={pages().map((page) => ({ key: page, label: pageTitle(page), id: pageId(page) }))}
            chosen={props.tab}
            theme={theme()}
            gap={PAGE_LIST_GAP}
            pick={(page) =>
              click(() => {
                props.showPage(page);
                setSelected(PAGES_ID);
              })()
            }
          />
        )}
      </Show>
    );
  }

  /**
   * Above a Settings tab's scrolling body: the surface switch under its "Enable/disable" heading,
   * and a warning when the sidebar is hidden.
   */
  function Header(props: { tab: SettingsTab; refocus: () => void }): JSX.Element {
    const info = () => SETTINGS_TABS.find((item) => item.tab === props.tab) ?? SETTINGS_TABS[0];
    const surface = () => (isSurfaceTab(props.tab) ? props.tab : undefined);
    const surfaceOn = () => {
      const current = surface();
      return current === undefined || shown()[current].show;
    };
    const sidebarHidden = () =>
      props.tab !== "studio" &&
      info().watchesSidebar &&
      sidebars() === 0 &&
      sidebar().state !== "hidden-by-settings";
    const active = () => selected() === SWITCH_ID;
    return (
      <Show when={surface() || sidebarHidden()}>
        <box flexDirection="column" flexShrink={0} marginBottom={1}>
          <Show when={surface()}>
            <Cell fg={theme().text.action.primary.selected} bold>
              {" Enable/disable"}
            </Cell>
          </Show>
          <Show when={surface()}>
            {(current: () => Surface) => (
              <box
                id={boxId(SWITCH_ID)}
                flexShrink={0}
                backgroundColor={active() ? theme().background.action.primary.focused : TRANSPARENT}
                onMouseDown={() => setSelected(SWITCH_ID)}
                onMouseUp={click(() => display.edit(surfaceEditor(current()).toggleSurface()))}
              >
                <Cell fg={active() ? theme().text.action.primary.focused : theme().text.base} bold>
                  {`   ${surfaceOn() ? "[x]" : "[ ]"} ${info().switchTitle}`}
                </Cell>
              </box>
            )}
          </Show>
          <Show when={sidebarHidden()}>
            <box paddingLeft={3} flexDirection="row" gap={2} flexShrink={0}>
              <text
                fg={theme().text.feedback.warning.base}
                wrapMode="word"
                selectable={false}
                flexShrink={1}
              >
                Sidebar hidden.
              </text>
              <Button
                label="Show sidebar"
                run={() => {
                  toggleSidebar();
                  setTimeout(props.refocus, 50);
                }}
              />
            </box>
          </Show>
        </box>
      </Show>
    );
  }

  /**
   * A Settings tab's lines: its options, then the surface's providers (and rows) as a tree.
   * `showPage` shows another of Layout's pages.
   */
  function Body(props: {
    tab: SettingsTab;
    showPage: (tab: SettingsTab) => void;
    close?: () => void;
    host: SurfaceHost;
    sessionID: string;
    box: () => BoxRenderable | undefined;
    scroll: () => ScrollBoxRenderable | undefined;
    /** The body's room: the scrollbar's column and a gap before it stay free. */
    width: number;
    /** The window's clock, so the tree's reset times count down. */
    nowMs: number;
  }): JSX.Element {
    const customizing = () => props.tab === "studio";
    const toastOpen = () =>
      props.tab === "toast" || (customizing() && studio().surface === "toast");
    const snapshot = () => props.host.quota.snapshot(props.sessionID);
    const page = createMemo(() => pageOf(props.tab, snapshot(), () => props.box()?.focus()));
    const surface = () => page().surface;
    const options = () => page().options;
    const lines = createMemo(() => page().tree(props.nowMs));
    const designer = createMemo(() =>
      customizing()
        ? createStudio({
            api,
            display,
            studio,
            update: updateStudio,
            mode,
            enter,
            select: setSelected,
            selected,
            page: (key) => pageOf(key, snapshot(), () => props.box()?.focus()),
            snapshot,
            scroll: props.scroll,
            width: () => props.width,
            measured,
            now: () => props.nowMs,
            testToast: () => toasts.preview(props.sessionID, "test"),
            commands: () => (
              <Buttons
                tab={props.tab}
                host={props.host}
                sessionID={props.sessionID}
                box={props.box}
                close={props.close ?? (() => {})}
              />
            ),
            double: isDoubleClick,
            type: (id, typed: Typed) => setTyping({ id, value: "", ...typed }),
            input: (width, placeholder) => <TypingInput width={width} placeholder={placeholder} />,
          })
        : undefined,
    );
    const selectedOption = () => options().find((line) => line.id === selected());
    const selectedLine = () => lines().find((line) => lineKey(line.id) === selected());

    /** Makes an edit of this page's surface; nothing on a page without one. */
    function editSurface(edit: (editor: SurfaceEditor) => SettingsEdit): void {
      const current = page().editor;
      if (current) display.edit(edit(current));
    }

    /**
     * ↑↓ select the next line; past the first or last one they scroll. In Layout's page list
     * they show the page above or below.
     */
    function select(delta: number): void {
      if (customizing()) return designer()?.step(delta);
      if (selected() === PAGES_ID) {
        stepPage(delta);
        return;
      }
      const ids = [...(pagesOf(props.tab) ? [PAGES_ID] : []), ...page().ids(lines())];
      const next = stepSelection(ids.length, ids.indexOf(selected()), delta);
      if (next === undefined) props.scroll()?.scrollBy(delta);
      else setSelected(ids[next] as string);
    }

    function move(delta: number): void {
      if (customizing()) return designer()?.move(delta);
      const line = selectedLine();
      if (line) editSurface((current) => current.move(line.id, delta));
    }

    /** e or a double-click: type a color, or rename a row. */
    function startTyping(): void {
      if (customizing()) return designer()?.type();
      const option = selectedOption();
      if (option?.typed) {
        setTyping({ id: option.id, value: "", ...option.typed });
        return;
      }
      const line = selectedLine();
      const rename = line && page().editor?.rename(line.id);
      if (!line || !rename) return;
      setTyping({
        id: lineKey(line.id),
        value: "",
        hint: rename.hint,
        apply: (text) => display.edit(rename.apply(text)),
      });
    }

    function stopTyping(): void {
      setTyping(undefined);
      props.box()?.focus();
    }

    function commitTyping(): void {
      const current = typing();
      current?.apply(current.value);
      stopTyping();
    }

    /** ↑↓ in Layout's page list: the page above or below this one, shown at once. */
    function stepPage(delta: number): void {
      const pages = pagesOf(props.tab) ?? [];
      const next = pages[pages.indexOf(props.tab) + delta];
      if (next) props.showPage(next);
    }

    /** →, enter or space in Layout's page list: the page's first line, its switch or first option. */
    function toFirstLine(): void {
      const first = surface() ? SWITCH_ID : options()[0]?.id;
      if (first) setSelected(first);
    }

    /**
     * Space or enter: to the page's lines from the page list, flip a switch, run a button, next
     * value, or show/hide a line.
     */
    function activate(): void {
      if (customizing()) return designer()?.activate();
      if (selected() === PAGES_ID) toFirstLine();
      else useLine(selected());
    }

    /** Space, enter or a click on a line's value; a line that takes typing starts it. */
    function useLine(id: string): void {
      if (page().activate(id) === "type") startTyping();
    }

    /** ←/→ change the selected line's value; → in the page list goes to the page's lines. */
    function sideways(delta: number): void {
      if (customizing()) return designer()?.sideways(delta);
      if (selected() === PAGES_ID) {
        if (delta > 0) toFirstLine();
      } else page().step(selected(), delta);
    }

    // Only the legacy list auto-previews. Studio starts a host toast on explicit request.
    createEffect(
      on(
        () => {
          if (props.tab !== "toast") return false;
          const { toast, layout, words, colors } = shown();
          return JSON.stringify({ toast, layout, words, colors });
        },
        (key, previous) => {
          // A menu-only update must not restart the preview as Classic leaves the screen.
          if (key && key !== previous) toasts.preview(props.sessionID);
        },
      ),
    );
    createEffect(
      on(toastOpen, (onToastPage) => {
        if (!onToastPage) return;
        toastPages += 1;
        onCleanup(() => {
          toastPages -= 1;
          if (toastPages === 0) toasts.closePreview();
        });
      }),
    );
    // Keep the selected line in view when the list is taller than its room.
    createEffect(
      on(selected, (id) => {
        queueMicrotask(() => scrollToSetting(props.scroll(), id));
      }),
    );

    // Keys work only while the window has the keyboard; they win over the window's own.
    api.keymap.layer(() => ({
      target: props.box,
      priority: KEY_LAYERS.tab,
      enabled: () => typing() === undefined && !confirming(),
      commands: [
        { bind: "up", title: "Previous line", group: KEYS, run: () => select(-1) },
        { bind: "down", title: "Next line", group: KEYS, run: () => select(1) },
        ...["x", "delete"].map((bind) => ({
          bind,
          title: "Hide selection",
          group: KEYS,
          run: () => (customizing() ? designer()?.remove() : false),
        })),
        { bind: "shift+left", title: "Move left", group: KEYS, run: () => move(-1) },
        { bind: "shift+right", title: "Move right", group: KEYS, run: () => move(1) },
        { bind: "shift+up", title: "Move up", group: KEYS, run: () => move(-1) },
        { bind: "shift+down", title: "Move down", group: KEYS, run: () => move(1) },
        { bind: "alt+up", title: "Move up", group: KEYS, run: () => move(-1) },
        { bind: "alt+down", title: "Move down", group: KEYS, run: () => move(1) },
        { bind: "space", title: "Use the line", group: KEYS, run: activate },
        { bind: "return", title: "Use the line", group: KEYS, run: activate },
        { bind: "e", title: "Type a value or rename a row", group: KEYS, run: startTyping },
        { bind: "left", title: "Previous value", group: KEYS, run: () => sideways(-1) },
        { bind: "right", title: "Next value", group: KEYS, run: () => sideways(1) },
        {
          bind: "ctrl+r",
          title: "Reset this tab or page",
          group: KEYS,
          run: () => (customizing() ? resetPage(server, studio().surface) : page().reset()),
        },
      ],
    }));
    // While typing, the input has the keyboard: Esc only stops typing, Enter keeps the text.
    api.keymap.layer(() => ({
      target: () => typingInput,
      priority: KEY_LAYERS.typing,
      enabled: () => typing() !== undefined,
      commands: [
        { bind: "escape", title: "Stop typing", group: KEYS, run: stopTyping },
        { bind: "return", title: "Keep it", group: KEYS, run: commitTyping },
      ],
    }));

    function TypingInput(inputProps: { width: number; placeholder: string }): JSX.Element {
      return (
        <input
          ref={(element: Renderable) => {
            typingInput = element;
          }}
          width={inputProps.width}
          flexShrink={0}
          value=""
          placeholder={inputProps.placeholder}
          focused
          onInput={(value: string) => {
            const current = typing();
            if (current) setTyping({ ...current, value });
          }}
          onSubmit={commitTyping}
        />
      );
    }

    /** A tree line; its id never changes, so <For> keeps its view while it moves. */
    function TreeRow(rowProps: { line: () => TreeLine }): JSX.Element {
      const line = rowProps.line;
      const { id, providerId, row } = line();
      const key = lineKey(id);
      const active = () => selected() === key;
      const lit = active;
      const { text } = theme();
      const fg = () =>
        lit() ? text.action.primary.focused : line().muted ? text.muted : text.base;
      const labelWidth = row ? 24 : 28;
      return (
        <box
          id={boxId(key)}
          flexDirection="row"
          backgroundColor={lit() ? theme().background.action.primary.focused : TRANSPARENT}
          onMouseDown={(event: MouseEvent) => {
            if (event.button !== 0 || typing()) return;
            setSelected(key);
            if (row && isDoubleClick(key)) startTyping();
          }}
        >
          <Cell fg={text.muted}>{row ? "     " : " "}</Cell>
          <Cell fg={fg()} onUp={click(() => editSurface((current) => current.toggleHidden(id)))}>
            {line().hidden ? "Show  " : "Hide  "}
          </Cell>
          <Show
            when={typing()?.id === key}
            fallback={
              <Cell fg={fg()} bold={!row}>
                {fit(line().label, labelWidth)}
              </Cell>
            }
          >
            <TypingInput width={labelWidth} placeholder={line().label} />
          </Show>
          {/* One-line-per-provider tabs keep the window column, so the details line up. */}
          <Show
            when={line().window}
            fallback={<Cell>{showsRows(props.tab) ? " " : " ".repeat(17)}</Cell>}
          >
            {(window: () => WindowChoice) => (
              <Cell
                fg={active() ? fg() : text.action.primary.selected}
                onUp={click(() => editSurface((current) => current.cycleWindow(providerId, 1)))}
              >
                {` ‹ ${fit(windowTitle(window()), 11)} › `}
              </Cell>
            )}
          </Show>
          <Cell fg={lit() ? fg() : text.muted} shrink>
            {fit(line().detail, 24)}
          </Cell>
        </box>
      );
    }

    return (
      <box flexDirection="column" width={props.width}>
        <Show when={designer()}>
          {(current: () => ReturnType<typeof createStudio>) => current().View()}
        </Show>
        <For each={options()}>
          {(line: OptionLine, index: () => number) => (
            <OptionRow
              line={line}
              theme={theme()}
              active={selected() === line.id}
              first={index() === 0}
              barPreview={line.id === "layout.bar" ? shown() : undefined}
              width={props.width}
              click={click}
              press={(event) => {
                if (event.button !== 0 || typing()) return;
                setSelected(line.id);
                if (line.typed && isDoubleClick(line.id)) startTyping();
              }}
              use={() => useLine(line.id)}
              input={
                typing()?.id === line.id
                  ? (width: number) => (
                      <TypingInput width={width} placeholder={line.typed?.placeholder ?? ""} />
                    )
                  : undefined
              }
            />
          )}
        </For>
        <Show when={surface() && !snapshot()}>
          <Cell fg={theme().text.muted}>{"   Loading quota…"}</Cell>
        </Show>
        <Show when={!server.saved()}>
          <Cell fg={theme().text.muted}>{"   Loading settings…"}</Cell>
        </Show>
        <Show when={options().length > 0 && lines().length > 0}>
          <box height={1} />
        </Show>
        <box flexDirection="column">
          <For each={lines().map((line) => line.id)}>
            {(id: string) => (
              <Show when={lines().find((line) => line.id === id)}>
                {(line: () => TreeLine) => <TreeRow line={line} />}
              </Show>
            )}
          </For>
        </box>
      </box>
    );
  }

  function stopSearch(): void {
    setSearch(undefined);
    searchInput = undefined;
  }

  function canSearch(current: string | undefined): boolean {
    return (
      (isSettingsTab(current) || current === "system") &&
      typing() === undefined &&
      !confirming() &&
      !search()
    );
  }

  /** One focused input and a scrolling list across all pages, including Plugin switches. */
  function Search(props: {
    snapshot: QuotaSnapshot | undefined;
    switches: OptionLine[];
    nowMs: number;
    refocus: () => void;
    jump: (target: SettingTarget) => void;
  }): JSX.Element {
    let list: ScrollBoxRenderable | undefined;
    const index = createMemo(() => {
      const items = SETTINGS_TABS.flatMap((info) =>
        pageSearchItems(
          info,
          pageOf(info.tab, props.snapshot, props.refocus, true),
          shown(),
          props.nowMs,
        ),
      );
      items.push(...props.switches.map(pluginSearchItem));
      return items;
    });
    const query = createMemo(() => search()?.query ?? "");
    const hits = createMemo(() => searchSettings(index(), query()));
    const cursor = () => Math.min(search()?.cursor ?? 0, hits().length - 1);
    const resultId = (position: number) => `quota-search-${position}`;
    createEffect(() => {
      const at = cursor();
      if (at >= 0)
        queueMicrotask(() => {
          if (list && !list.isDestroyed) list.scrollChildIntoView(resultId(at));
        });
    });
    function move(delta: number): void {
      const next = stepSelection(hits().length, cursor(), delta);
      if (next !== undefined) setSearch({ query: query(), cursor: next });
    }
    function jump(target = hits()[cursor()]): void {
      if (!target || !search()) return;
      const useStudio =
        settingsMenu() === "new" && target.tab !== "system" && target.tab !== "providers";
      if (useStudio) {
        const result = searchStudio(studio(), target.tab, target.id, props.snapshot);
        updateStudio(result.studio);
        props.jump({ ...target, tab: "studio" });
        enter(result.interaction);
        const id =
          target.id === SWITCH_ID
            ? result.studio.surface + ".show"
            : target.id === "toast.layout"
              ? "layout:" + shown().toast.layout
              : target.id;
        setSelected(
          shown()[result.studio.surface].hidden.includes(target.key ?? "")
            ? "restore:" + target.key
            : id,
        );
        return;
      }
      props.jump(target);
      if (target.tab !== "system") {
        setRevealed(target.id);
        setSelected(target.id);
      }
    }
    api.keymap.layer(() => ({
      target: () => searchInput,
      priority: KEY_LAYERS.typing,
      enabled: () => search() !== undefined,
      commands: [
        { bind: "up", title: "Previous match", group: KEYS, run: () => move(-1) },
        { bind: "down", title: "Next match", group: KEYS, run: () => move(1) },
        { bind: "return", title: "Go to setting", group: KEYS, run: () => jump() },
        {
          bind: "escape",
          title: "Close search",
          group: KEYS,
          run: () => {
            stopSearch();
            props.refocus();
          },
        },
      ],
    }));
    const { text, background } = theme();
    return (
      <box flexDirection="column" flexGrow={1} flexBasis={0} minHeight={0} marginTop={1}>
        <box
          flexDirection="row"
          flexShrink={0}
          paddingLeft={1}
          gap={1}
          backgroundColor={background.raised.high}
        >
          <Cell fg={text.action.primary.selected} bold>
            /
          </Cell>
          <input
            ref={(element: Renderable) => {
              searchInput = element;
            }}
            flexGrow={1}
            focused
            value={query()}
            placeholder="Search settings…"
            onInput={(value: string) => setSearch({ query: value, cursor: 0 })}
            onSubmit={() => jump()}
          />
          <Cell fg={text.muted}>
            {hits().length ? `${cursor() + 1}/${hits().length} ` : "No matches "}
          </Cell>
        </box>
        <scrollbox
          ref={(element: ScrollBoxRenderable) => {
            list = element;
          }}
          flexGrow={1}
          flexBasis={0}
          minHeight={0}
          marginTop={1}
        >
          <For each={hits()}>
            {(hit: SettingTarget, at: () => number) => {
              const active = () => cursor() === at();
              const secondary = () => (active() ? text.action.primary.focused : text.muted);
              return (
                <box
                  id={resultId(at())}
                  flexDirection="row"
                  flexShrink={0}
                  backgroundColor={active() ? background.action.primary.focused : TRANSPARENT}
                  onMouseUp={() => jump(hit)}
                >
                  <Cell
                    fg={active() ? secondary() : text.action.primary.selected}
                  >{` ${fit("[" + hit.section + "]", 15)} `}</Cell>
                  <Cell fg={active() ? secondary() : text.base} bold={active()}>
                    {hit.title}
                  </Cell>
                  <Cell fg={secondary()} shrink>{`  ${hit.value || hit.key}`}</Cell>
                </box>
              );
            }}
          </For>
        </scrollbox>
      </box>
    );
  }

  /**
   * The bottom bar of a Settings tab: Close, or Save and Discard, or the "Keep your changes?"
   * question, which also shows on the other tabs when closing asks it.
   */
  function Buttons(props: {
    tab: string;
    host: SurfaceHost;
    sessionID: string;
    box: () => BoxRenderable | undefined;
    close: () => void;
  }): JSX.Element {
    const settingsTab = () => (isSettingsTab(props.tab) ? props.tab : undefined);
    const warning = () => theme().text.feedback.warning.base;
    async function save(): Promise<void> {
      try {
        await server.save();
      } catch (error) {
        const message = rpcErrorMessage(error);
        api.ui.toast.show({ variant: "error", title: "Quota settings not saved", message });
        return;
      }
      setConfirming(false);
      // Closing discards the draft, including any edits made after Save started.
      if (!dirty()) props.close();
      api.ui.toast.show({
        variant: "success",
        title: "Quota settings saved",
        message: "Saved in settings.jsonc.",
        duration: 4_000,
      });
    }
    /** Drops the changes; from the "Keep your changes?" question it also closes the window. */
    const discardChanges = () => {
      discard();
      if (!confirming()) return;
      setConfirming(false);
      props.close();
    };

    api.keymap.layer(() => ({
      target: props.box,
      priority: KEY_LAYERS.save,
      enabled: () => typing() === undefined && (settingsTab() !== undefined || dirty()),
      commands: [{ bind: "ctrl+s", title: "Save", group: KEYS, run: () => void save() }],
    }));
    // While the bottom bar asks about unsaved changes: d drops them, Esc goes back to editing.
    api.keymap.layer(() => ({
      target: props.box,
      priority: KEY_LAYERS.confirmClose,
      enabled: () => confirming() && typing() === undefined,
      commands: [
        { bind: "d", title: "Discard the changes", group: KEYS, run: discardChanges },
        { bind: "escape", title: "Keep editing", group: KEYS, run: () => setConfirming(false) },
      ],
    }));

    return (
      <Show when={settingsTab() !== undefined || confirming()}>
        <Show
          when={!confirming()}
          fallback={
            <>
              <Cell fg={warning()} bold>
                Keep your changes?
              </Cell>
              <Button label="Save" primary run={() => void save()} />
              <Button label="Discard" run={discardChanges} />
              <Button label="Keep editing" run={() => setConfirming(false)} />
            </>
          }
        >
          <Show when={dirty()} fallback={<Button label="Close" primary run={props.close} />}>
            <Button label="Save" primary run={() => void save()} />
            <Button label="Discard" run={discardChanges} />
          </Show>
          <Show when={settingsTab() === "studio" ? undefined : settingsTab()}>
            {(current: () => SettingsTab) => (
              <Button label={resetLabel(current())} run={() => resetPage(server, current())} />
            )}
          </Show>
          <Show when={settingsTab() === "toast" && shown().toast.show}>
            <Button label="Show toast" run={() => toasts.preview(props.sessionID)} />
          </Show>
          <Cell fg={warning()}>{dirty() ? " unsaved" : ""}</Cell>
        </Show>
      </Show>
    );
  }

  return {
    /** The keyboard list line selected on `surface`'s tab, which that surface marks. */
    marked(surface: Surface): string | undefined {
      const id = selected();
      return tab() === surface && id.startsWith("line:") ? id.slice("line:".length) : undefined;
    },
    /** Sidebar shows the panel expanded and Collapsed collapsed; undefined = as the user left it. */
    panelOpen(): boolean | undefined {
      if (currentSurface() === "sidebar") return true;
      return currentSurface() === "collapsed" ? false : undefined;
    },
    /** A sidebar panel mounts; the returned function unmounts it. */
    sidebarShown(): () => void {
      setSidebars((count) => count + 1);
      return () => setSidebars((count) => count - 1);
    },
    sidebarOnScreen: (): boolean => sidebars() > 0,
    restoreSidebar,
    tabOpen: (surface: Surface): boolean => currentSurface() === surface,
    studioSurface: () => (tab() === "studio" ? studio().surface : undefined),
    measureSurface(surface: "sidebar" | "statusLine" | "above", width: number) {
      setMeasured((old) => (old[surface] === width ? old : { ...old, [surface]: width }));
    },
    Search,
    canSearch,
    searching: () => search() !== undefined,
    startSearch(current: string | undefined): void | false {
      if (!canSearch(current)) return false;
      setSearch({ query: "", cursor: 0 });
    },
    stopSearch,
    /** A line takes typing, so the window's own keys rest. */
    typing: () => typing() !== undefined,
    settingsMenu,
    /** A warm menu opens synchronously. Only the first request needs to wait for a choice. */
    initialMenuLoad: () => (server.saved() ? undefined : loadServer()),
    /** A Plugin switch's label; undefined until the server answers. */
    savedSwitch(key: string): string | undefined {
      if (!server.saved()) return undefined;
      if (key === "system.settingsMenu") return settingsMenu() === "classic" ? "Classic" : "New";
      return server.value(key) === true ? "on" : "off";
    },
    /** Each Plugin control has two values. Save only its next value, leaving the draft alone. */
    saveSwitch(key: string): Promise<void> {
      if (key === "system.settingsMenu") {
        const next = settingsMenu() === "classic" ? "new" : "classic";
        return server.saveNow(key, next);
      }
      return server.saveNow(key, server.value(key) !== true);
    },
    /** Reads the saved settings again, for Plugin's switches. */
    loadSaved: (): Promise<void> => server.load(),
    /**
     * The window shows `next`; undefined when it closed, which drops the changes. Any tab
     * change stops typing, so the window gets its keys back.
     */
    setTab(next: string | undefined, refresh = true): void {
      if (tab() === "studio" && next !== "studio") {
        restoreSidebar();
        toasts.closePreview();
      }
      // Both views can stay on Toast, but only Classic owns the automatic preview.
      if (tab() === "toast" && next === "studio") toasts.closePreview();
      stopSearch();
      setRevealed(undefined);
      enter({ state: "browse" });
      typingInput = undefined;
      // The window owns this decision across tab changes and composer redraws.
      if (next === "studio" && sidebar().state === "idle") {
        setSidebar(
          sidebars() > 0 && toggleSidebar()
            ? { state: "hidden-by-settings" }
            : { state: "unchanged" },
        );
      }
      if (next === undefined) {
        updateStudio(studioFor());
        discard();
        setConfirming(false);
      }
      const settingsTab = isSettingsTab(next) ? next : undefined;
      if (settingsTab !== tab()) setSelected(firstLine(settingsTab));
      setTabNow(settingsTab);
      if (settingsTab && refresh) void loadServer(settingsTab);
    },
    /** Esc or Close: true while there are unsaved changes; the bottom bar then asks about them. */
    askBeforeClose(): boolean {
      if (!dirty()) return false;
      setConfirming(true);
      return true;
    },
    /** A press anywhere in the window: clicks count again after a drag, and typing goes on. */
    pressed(): void {
      if (mode().state === "dropped") enter({ state: "browse" });
      if (typing()) typingInput?.focus();
      if (search()) searchInput?.focus();
    },
    click,
    /** The keyboard hint, or undefined for the window's own. */
    hint(windowTab: string, hasKeyboard: boolean): string | undefined {
      const current = typing();
      if (current) return current.hint;
      if (!hasKeyboard) return undefined;
      if (confirming()) return "ctrl+s save · d discard the changes · esc keep editing";
      if (!isSettingsTab(windowTab)) return undefined;
      const reset = `ctrl+r ${resetLabel(windowTab).toLowerCase()}`;
      const end = `↑↓ select · tab next tab · ctrl+s save · ${reset} · esc close`;
      if (windowTab === "studio")
        return "↑↓ select · ←→ change · drag / shift+arrows move · x/del hide · e edit · ctrl+s save · esc close";
      if ((tab() === windowTab ? selected() : firstLine(windowTab)) === PAGES_ID) {
        return `↑↓ page · → or enter the page's lines · tab next tab · ctrl+s save · ${reset} · esc close`;
      }
      if (windowTab === "layout") return `‹ › or ←/→ change · ${end}`;
      if (windowTab === "providers") {
        return `‹ › or ←/→ change · space ticks a provider or flips a switch · double-click a number (or e) to type it · ${end}`;
      }
      if (!isSurfaceTab(windowTab)) {
        return `‹ › or ←/→ change · double-click a color (or e) to type your own · ${end}`;
      }
      const rowsTab = showsRows(windowTab);
      const moving = "shift+↑↓ move";
      const naming = rowsTab ? "double-click a row (or e) to rename it" : "‹ › pick a window";
      return `${moving} · space show/hide · ${naming} · ${end}`;
    },
    Pages,
    Header,
    Body,
    Buttons,
  };
}
