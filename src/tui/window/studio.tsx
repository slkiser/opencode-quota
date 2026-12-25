/** @jsxImportSource @opentui/solid */
/** The Customize tab. The same actions drive mouse and keyboard edits of the window's draft. */
import type { BoxRenderable, MouseEvent, ScrollBoxRenderable } from "@opentui/core";
import type { JSX } from "@opentui/solid";
import { batch, createMemo, createSignal, For, Show } from "solid-js";
import type { QuotaSnapshot } from "../../core/types.js";
import { ALL_PROVIDERS } from "../../core/windows.js";
import { SIDEBAR_DIVIDER_ID } from "../../settings/display.js";
import { columnsOf } from "../../view/columns.js";
import { fit } from "../../view/format.js";
import { COLOR_ROLES, PRESET_CHOICES } from "../../view/presets.js";
import type { Surface } from "../../view/select.js";
import type { Segment } from "../../view/text.js";
import type { DisplayStore, SettingsTab } from "../display.js";
import { segmentColor } from "../theme.js";
import { toastRoom } from "../toasts.js";
import { activateLine, type Typed } from "./option-line.js";
import { resetPage, type SettingsPage, windowTitle } from "./settings-page.js";
import type { WindowHost } from "./shell.js";
import { studioButtons, type Action } from "./studio-buttons.js";
import { regionAt, regionId, studioCanvas, type Region } from "./studio-canvas.js";
import { FIELD_NAMES, GUIDES, studioColumns } from "./studio-layout.js";
import {
  flipPanel,
  hideItem,
  inspector,
  offlineIds,
  placeItem,
  PREVIEWS,
  switchSurface,
  TRIGGERS,
  type Interaction,
  type Item,
  type Source,
  type Studio,
} from "./studio-model.js";
import { surfaceEditor } from "./surface-editor.js";

const TITLES = {
  sidebar: "Sidebar",
  collapsed: "Collapsed",
  statusLine: "Status line",
  toast: "Toast",
};
const PARTS = {
  bar: "Progress bar",
  statusName: "Provider",
  label: "Row label",
  gap: "Provider gap",
  runsOut: "Runs out",
  value: "Balance",
  reset: "Reset time",
  title: "Panel title",
};
const SWITCH = (on: boolean) => (on ? "[─●]" : "[○─]");
const EMPTY: QuotaSnapshot = {
  serverId: "",
  revision: 0,
  version: 6,
  generatedAtMs: 0,
  resetNotices: [],
  providers: [],
};
export function createStudio(props: {
  api: WindowHost;
  display: DisplayStore;
  studio: () => Studio;
  update: (studio: Studio) => void;
  mode: () => Interaction;
  enter: (mode: Interaction) => void;
  selected: () => string;
  select: (id: string) => void;
  page: (tab: SettingsTab) => SettingsPage;
  snapshot: () => QuotaSnapshot | undefined;
  scroll: () => ScrollBoxRenderable | undefined;
  width: () => number;
  measured: () => { sidebar: number; statusLine: number; above: number };
  now: () => number;
  testToast: () => void;
  commands: () => JSX.Element;
  double: (id: string) => boolean;
  type: (id: string, typed: Typed) => void;
  input: (width: number, placeholder: string) => JSX.Element;
}) {
  const { studio, update, mode, enter, selected, select, display } = props;
  const surface = () => studio().surface;
  const target = () => studio().target;
  const status = () => surface() === "statusLine";
  const settings = createMemo(display.shown);
  const editor = createMemo(() => surfaceEditor(surface(), props.snapshot()));
  const lines = createMemo(() => editor().lines(settings(), props.now()));
  const theme = () => props.api.theme;
  const accent = () => theme().text.action.primary.selected;
  const drawer = createMemo(() => {
    const current = mode();
    return current.state === "rename" || current.state === "confirm"
      ? current.back.state
      : current.state;
  });
  const columns = createMemo(() => {
    const available = Math.max(1, props.width() - 6);
    const { width: limit, position } = settings().statusLine;
    const above = position === "above";
    const measured = above ? props.measured().above : props.measured().statusLine;
    const content =
      surface() === "toast"
        ? toastRoom(props.api.renderer.width || props.width())
        : status()
          ? Math.min(measured || available, limit ? limit - (above ? 0 : 1) : available)
          : props.measured().sidebar;
    return studioColumns(props.width(), content);
  });
  const canvas = createMemo(() =>
    studioCanvas(props.snapshot() ?? EMPTY, settings(), studio(), columns().canvas, props.now()),
  );
  const regions = createMemo(() => canvas().rows.flatMap((row) => row.regions));
  const focus = () => regions().find((region) => regionId(region) === selected());
  const options = createMemo(() => [
    ...props.page("layout").options,
    ...props.page("colors").options,
    ...props.page(surface()).options,
  ]);
  const option = (id: string) => options().find((line) => line.id === id);
  const compact = () => surface() === "collapsed" || status();
  const provider = () => {
    const item = target().item;
    return item?.kind === "provider" ? item.id : canvas().placement.providers[0];
  };

  function browse(id: string) {
    enter({ state: "browse" });
    select(id);
  }
  function show(next: Surface) {
    update(switchSurface(studio(), next));
    browse(next === "sidebar" || next === "collapsed" ? "title" : "tab:" + next);
    props.scroll()?.scrollTo(0);
  }
  function flip() {
    const next = flipPanel(studio());
    if (selected() === "title") next.target = { part: "title" };
    update(next);
    browse("title");
  }
  function inspect(region: Region) {
    browse(regionId(region));
    update({
      ...studio(),
      start: canvas().start,
      target: { item: region.item, part: region.part },
    });
  }
  function place(source: Source, destination: number | Item) {
    const before = settings();
    const after = placeItem(before, surface(), canvas().placement, source, destination);
    if (before === after) return;
    display.edit(() => after);
    if (source.kind === "divider" || source.kind === "insert") {
      const next = after.sidebar.providerOrder;
      const old = before.sidebar.providerOrder;
      const slot = next.findIndex(
        (id, i) =>
          id === SIDEBAR_DIVIDER_ID &&
          !old.some((value, j) => value === id && old[j + 1] === next[i + 1]),
      );
      if (slot >= 0) {
        browse("divider:" + slot);
        update({ ...studio(), target: { part: "separator", item: { kind: "divider", slot } } });
      }
    }
  }
  function hide(item: Item) {
    display.edit(hideItem(surface(), item));
    browse(item.kind === "divider" ? "insert" : "restore:" + item.id);
    update({ ...studio(), target: { part: "overview" } });
  }
  function toggle(path: string) {
    display.server.set(path, !display.server.value(path));
  }
  function extra(part: "session" | "runsOut") {
    return surface() + "." + (part === "session" ? "sessionTokens" : "runsOut");
  }
  function remove() {
    const region = focus();
    if (region?.item) hide(region.item);
    else if (region?.part === "session" || region?.part === "runsOut") toggle(extra(region.part));
  }
  function type(id = selected()) {
    const field = option(id)?.typed;
    if (field) return props.type(id, field);
    const item = focus()?.item;
    if (item?.kind !== "row") return;
    const rename = editor().rename(item.id);
    if (rename)
      props.type(id, {
        ...rename,
        placeholder: "",
        apply: (text) => display.edit(rename.apply(text)),
      });
  }

  const mainSurface = () => (surface() === "collapsed" ? "sidebar" : surface());
  const overview = () =>
    target().part === "overview" && drawer() !== "colors" && drawer() !== "presets";
  function toOverview() {
    update({ ...studio(), target: { part: "overview" } });
    browse(mainSurface() + ".show");
    props.scroll()?.scrollTo(0);
  }
  const tabs = createMemo(() =>
    (["sidebar", "statusLine", "toast"] as const).map((key): Action => ({
      id: "tab:" + key,
      label: TITLES[key],
      muted: true,
      active: mainSurface() === key,
      run: () => show(key),
    })),
  );
  const toolbar = createMemo((): Action[] => [
    {
      id: "colors",
      label: "All colors",
      active: drawer() === "colors",
      run: () => {
        if (drawer() === "colors") return toOverview();
        enter({ state: "colors" });
        props.scroll()?.scrollTo(0);
      },
    },
    {
      id: "reset",
      label: "Reset " + TITLES[mainSurface()],
      muted: true,
      run: () => {
        resetPage(display.server, surface());
        toOverview();
      },
    },
  ]);
  const heading = createMemo((): Action[] => {
    if (!overview())
      return [{ id: "overview", label: "← Overview", active: true, run: toOverview }];
    const key = mainSurface();
    const on = settings()[key].show;
    return [
      {
        id: key + ".show",
        label: "Show  " + SWITCH(on),
        active: on,
        run: () => toggle(key + ".show"),
      },
    ];
  });
  const simulations = createMemo((): Action[] =>
    PREVIEWS.map((preview) => ({
      id: "preview:" + preview,
      label: preview,
      muted: true,
      active: studio().preview === preview,
      run: () => update({ ...studio(), preview }),
    })),
  );
  function fields(ids: string[]): Action[] {
    return ids.flatMap((id) => {
      const line = option(id);
      if (!line) return [];
      const current = display.server.value(id);
      const toggle =
        typeof current === "boolean" && id !== "layout.evenUse" && id !== "words.onlyCurrentModel"
          ? current
          : undefined;
      const value =
        toggle !== undefined
          ? SWITCH(toggle)
          : id === "theme"
            ? "Open theme list ▸ "
            : id === "layout.evenUse"
              ? current
                ? "On"
                : "Off"
              : line.value();
      return [
        {
          id,
          label:
            id === "layout.providerGap" && columns().right < 42
              ? "Provider gap"
              : (FIELD_NAMES[id] ?? line.title),
          value,
          toggle,
          option: line,
          cycle: line.cycle,
        },
      ];
    });
  }
  const panel = createMemo((): Action[] =>
    !overview() || mainSurface() !== "sidebar"
      ? []
      : [
          {
            id: "panel",
            muted: true,
            run: flip,
            label:
              surface() === "sidebar"
                ? "Click ▼ Quota left to switch Expanded / Collapsed"
                : "Click ▶ Quota to expand the sidebar",
          },
        ],
  );
  const switches = createMemo((): Action[] => {
    if (!overview()) return [];
    if (status()) {
      const on = studio().overflow === "simulate";
      return [
        ...fields(["statusLine.position"]),
        {
          id: "overflow",
          label: "Overflow preview",
          value: SWITCH(on),
          toggle: on,
          run: () => update({ ...studio(), start: 0, overflow: on ? "natural" : "simulate" }),
        },
        ...fields(["statusLine.detail", "statusLine.width"]),
      ];
    }
    if (surface() === "collapsed") {
      const on = settings().collapsed.show;
      return [
        {
          id: "collapsed.show",
          label: "Provider lines",
          value: SWITCH(on),
          toggle: on,
          run: () => toggle("collapsed.show"),
        },
      ];
    }
    if (surface() !== "toast") return [];
    return [
      {
        ...fields(["toast.layout"])[0]!,
        choices: (["grouped", "detailed"] as const).map((layout) => ({
          id: "layout:" + layout,
          label: layout === "grouped" ? "Grouped" : "Detailed",
          active: settings().toast.layout === layout,
          run: () => display.server.set("toast.layout", layout),
        })),
      },
    ];
  });
  const tray = createMemo((): Action[] => {
    const hidden = settings()[surface()].hidden;
    const result: Action[] = [];
    if (settings().layout.bar === "none")
      result.push({
        id: "showBars",
        label: "+ Bars",
        run: () => display.server.reset("layout.bar"),
      });
    if (surface() === "sidebar")
      result.push({
        id: "insert",
        label: "+ Divider",
        active: true,
        run: () => place({ kind: "insert" }, 1),
      });
    for (const id of hidden) {
      const line = lines().find((item) => item.id === id);
      const owner = line?.row
        ? lines().find((item) => item.id === line.providerId)?.label + " / "
        : "";
      result.push({
        id: "restore:" + id,
        label: "+ " + owner + (line?.label ?? id),
        muted: !line,
        run: () => {
          display.edit(editor().toggleHidden(id));
          browse("line:" + id);
        },
      });
    }
    for (const part of ["session", "runsOut"] as const) {
      if (part === "session" && compact()) continue;
      const path = extra(part);
      if (!display.server.value(path))
        result.push({
          id: "restore:" + path,
          label: part === "session" ? "+ Session" : "+ Runs out",
          run: () => toggle(path),
        });
    }
    return result;
  });
  const offline = createMemo(() => {
    const snapshot = props.snapshot();
    if (!snapshot) return [];
    const saved = settings()[surface()];
    return offlineIds(settings(), surface(), snapshot).filter(
      (id) =>
        saved.providerOrder.includes(id) ||
        Object.hasOwn(saved.rowOrder, id) ||
        (saved.hidden.includes(id) && !id.includes(".")),
    );
  });
  const windows = createMemo((): Action[] => {
    if (
      !compact() ||
      !["provider", "statusName"].includes(target().part) ||
      drawer() === "colors" ||
      drawer() === "presets"
    )
      return [];
    const id = provider();
    const line = lines().find((item) => item.id === id);
    if (!id || !line) return [];
    const choices = editor().windowChoices(id, settings());
    const picks: Action[] = choices.map((choice) => ({
      id: "window:" + choice,
      label: windowTitle(choice),
      active: choice === line.window,
      run: () => display.edit(editor().pickWindow(id, choice)),
    }));
    const result: Action[] = [];
    if (picks.length)
      result.push({
        id: "window",
        label: "Shown window",
        choices: picks,
        cycle: (delta) => display.edit(editor().cycleWindow(id, delta)),
        run: () => display.edit(editor().cycleWindow(id, 1)),
      });
    if (surface() === "collapsed") {
      const rows = canvas().placement.rows.get(id) ?? [];
      const own = props.snapshot()?.providers.find((p) => p.providerId === id);
      if (rows.length > 1)
        rows.forEach((key, index) => {
          const cycle = (delta: number) => place({ kind: "row", owner: id, id: key }, delta);
          result.push({
            id: "row:" + key,
            label: "Row " + (index + 1),
            value: own?.rows.find((row) => row.id === key)?.label ?? key,
            cycle,
            run: () => cycle(index ? -1 : 1),
          });
        });
    }
    return result;
  });

  const overviewFields = createMemo((): Action[] => {
    if (!overview()) return [];
    if (status())
      return [
        switches()[0]!,
        ...switches().slice(2),
        switches()[1]!,
        ...fields([
          "statusLine.withSidebar",
          "statusLine.home",
          "statusLine.autoScrollSeconds",
          "statusLine.showPlan",
          "statusLine.runsOut",
          "statusLine.resetCredits",
          "statusLine.window." + ALL_PROVIDERS,
          "words.onlyCurrentModel",
          "words.customProviderPrefix",
        ]),
      ];
    if (surface() === "toast") {
      const open = studio().triggers === "open";
      return [
        ...switches(),
        ...fields(["preset.toast"]),
        {
          id: "triggers",
          label: "Triggers",
          value: open ? "Collapse ▾" : "Expand ▸",
          run: () => update({ ...studio(), triggers: open ? "closed" : "open" }),
        },
        ...fields([
          ...(open ? TRIGGERS : []),
          "toast.seconds",
          "toast.sessionTokens",
          "toast.runsOut",
        ]),
        {
          id: "test",
          label: "Test toast",
          value: "Show in OpenCode ↗",
          active: true,
          run: props.testToast,
        },
      ];
    }
    if (surface() === "collapsed")
      return [...switches(), ...fields(["collapsed.window." + ALL_PROVIDERS, "collapsed.runsOut"])];
    return fields([
      "sidebar.sessionTokens",
      "sidebar.showPlan",
      "sidebar.resetCredits",
      "sidebar.runsOut",
      "layout.providerGap",
      "preset.layout",
      ...(["words.onlyCurrentModel", "words.customProviderPrefix", "words.detail"].includes(
        selected(),
      )
        ? [selected()]
        : []),
    ]);
  });
  const context = createMemo((): Action[] => {
    if (drawer() === "colors")
      return [
        ...fields(["theme", "themeMode"]),
        {
          ...fields(["preset.colors"])[0]!,
          choices: Object.entries(PRESET_CHOICES.colors).map(([name, values]) => ({
            id: "preset:" + name,
            label: name,
            active: option("preset.colors")?.value() === name,
            run: () =>
              batch(() => {
                for (const [path, value] of Object.entries(values)) display.server.set(path, value);
              }),
          })),
        },
        {
          id: "themeReset",
          label: "Reset to OpenCode theme",
          value: "›",
          active: true,
          run: () =>
            batch(() => {
              for (const role of COLOR_ROLES) display.server.reset("colors." + role);
            }),
        },
        ...fields(COLOR_ROLES.map((role) => "colors." + role)),
      ];
    if (drawer() === "presets") return fields(["preset.layout", "preset.words"]);
    const { part, item } = target();
    if (part === "overview") return overviewFields();
    const paths = inspector(part, surface()).filter(
      (id) =>
        id !== "words.resetDecimals" || settings().words.reset === "decimal" || selected() === id,
    );
    const result = [...windows(), ...fields(paths)];
    if (part === "label" && item?.kind === "row")
      result.unshift({
        id: "rename",
        label: "Custom name",
        value: "Rename ›",
        run: () => {
          browse("line:" + item.id);
          type();
        },
      });
    if (
      item?.kind === "divider" ||
      (item?.kind === "provider" && (part === "provider" || part === "statusName"))
    )
      result.push({
        id: "hide",
        label: item.kind === "divider" ? "Remove divider" : "Hide provider",
        value: "×",
        run: () => hide(item),
      });
    return result;
  });
  const controls = createMemo(() =>
    [
      ...tabs(),
      ...toolbar(),
      ...simulations(),
      ...heading(),
      ...panel(),
      ...tray(),
      ...context(),
    ].flatMap((button) => [button, ...(button.choices ?? [])]),
  );
  function action(id: string, delta?: number) {
    const button = controls().find((item) => item.id === id);
    if (button) {
      if (delta) return button.cycle?.(delta);
      if (button.run) button.run();
      else if (button.option && activateLine(button.option) === "type") type(id);
      return;
    }
    const region = focus();
    if (!region) return;
    if (region.part === "title") {
      if (!delta) flip();
      return;
    }
    if (region.step) {
      if (delta) return;
      const count = canvas().statusProviders.length;
      const start = canvas().start + region.step;
      update({
        ...studio(),
        target: { part: "arrows" },
        start:
          studio().overflow === "simulate" && count > 0
            ? (start + count) % count
            : Math.max(0, start),
      });
      return;
    }
    if (delta && status() && region.item) return place(region.item, delta);
    if (delta) {
      const parts = regions().filter((r) => regionId(r) === id);
      const at = parts.findIndex((r) => r.part === target().part);
      const next = parts.slice(at + 1).find((r) => r.part !== target().part);
      const prev = parts
        .slice(0, at)
        .reverse()
        .find((r) => r.part !== target().part);
      inspect((delta > 0 ? (next ?? parts[0]) : (prev ?? parts.at(-1))) ?? region);
    } else {
      const first = context()[0];
      if (first) select(first.id);
    }
  }
  function step(delta: number) {
    const before = [
      ...tabs(),
      ...toolbar(),
      ...simulations(),
      ...heading(),
      ...panel(),
      ...switches(),
    ];
    const keys = [
      ...new Set([
        ...before.map((a) => a.id),
        ...regions().map(regionId),
        ...controls().map((a) => a.id),
      ]),
    ];
    const index = keys.indexOf(selected());
    const id = keys[index + delta];
    if (!id) return props.scroll()?.scrollBy(delta);
    const region = regions().find((r) => regionId(r) === id);
    if (region && drawer() !== "colors" && drawer() !== "presets") inspect(region);
    else select(id);
  }
  function move(delta: number) {
    const item = focus()?.item;
    if (item) place(item, delta);
    else if (selected().startsWith("row:")) action(selected(), delta);
  }
  let grid: BoxRenderable | undefined;
  let hidden: BoxRenderable | undefined;
  function hit(event: MouseEvent) {
    if (!grid) return;
    const row = canvas().rows[event.y - grid.y];
    return regionAt(row, event.x - grid.x - 2) ?? (!status() ? row?.regions[0] : undefined);
  }
  function inTray(event: MouseEvent) {
    return (
      hidden &&
      event.x >= hidden.x &&
      event.x < hidden.x + hidden.width &&
      event.y >= hidden.y &&
      event.y < hidden.y + hidden.height
    );
  }
  function drag(event: MouseEvent) {
    if (!ready()) return;
    const current = mode();
    const source =
      current.state === "drag"
        ? current.source
        : selected() === "insert"
          ? ({ kind: "insert" } as const)
          : focus()?.item;
    if (!source) return;
    const over = inTray(event) ? -1 : event.y - (grid?.y ?? 0);
    enter({ state: "drag", source, over });
    const scroll = props.scroll();
    if (scroll && event.y <= scroll.y) scroll.scrollBy(-1);
    else if (scroll && event.y >= scroll.y + scroll.height - 1) scroll.scrollBy(1);
  }
  function drop(event: MouseEvent) {
    const current = mode();
    if (current.state !== "drag") return;
    const source = current.source;
    if (inTray(event)) {
      if (source.kind !== "insert") hide(source);
    } else {
      const region = hit(event);
      // A blank gap is a drop before the next provider, just like its heading.
      const destination =
        region?.part === "title" && source.kind !== "row"
          ? canvas().placement.providers[0]
          : region?.part === "gap" && grid
            ? canvas()
                .rows.slice(event.y - grid.y + 1)
                .find((row) => row.regions[0]?.item?.kind === "provider")?.line.id
            : undefined;
      if (destination) place(source, { kind: "provider", id: destination });
      else if (region?.item) place(source, region.item);
    }
    enter({ state: "dropped" });
  }
  function ready() {
    return mode().state !== "rename" && mode().state !== "confirm";
  }
  function clickAllowed() {
    return ready() && mode().state !== "drag" && mode().state !== "dropped";
  }
  const { Links, Fields } = studioButtons({
    theme,
    selected,
    select,
    mode,
    ready,
    clickAllowed,
    action,
    type,
    double: props.double,
    input: props.input,
    width: () => columns().right,
  });
  function previewColor(segment: Segment) {
    const preview = studio().preview;
    if (segment.percent === undefined || (preview !== "Warning" && preview !== "Low"))
      return segmentColor(theme(), settings(), segment);
    // A preview can request a level even if the two thresholds coincide or pace says otherwise.
    const level = preview === "Warning" ? "warning" : "low";
    return segmentColor(
      theme(),
      { ...settings(), colors: { ...settings().colors, levelBy: "pace" } },
      { ...segment, paceLevel: level },
    );
  }
  function Row(input: { index: number }) {
    const [over, setOver] = createSignal(false);
    const row = () => canvas().rows[input.index]!;
    const first = () => row().regions[0];
    const active = () => row().regions.some((r) => regionId(r) === selected());
    const handle = () => active() && !!focus()?.item;
    const canHide = () =>
      handle() || (active() && (selected() === "session" || selected() === "runsOut"));
    const atHandle = (event: MouseEvent) => grid && event.x === grid.x + canvas().width + 3;
    // Only a press on an already visible × can remove the selection on release.
    let pressedHandle: string | undefined;
    const hovering = () => {
      const state = mode();
      return state.state === "drag" && state.over === input.index;
    };
    const rename = () => {
      const state = mode();
      const region = first();
      return (
        state.state === "rename" &&
        region?.part === "label" &&
        id() &&
        state.input.id === regionId(region)
      );
    };
    const id = () =>
      active() &&
      canvas().rows.findIndex((line) => line.regions.some((r) => regionId(r) === selected())) ===
        input.index;
    return (
      <box
        flexDirection="row"
        height={1}
        flexShrink={0}
        id={id() ? "quota-settings." + selected() : "quota-canvas-" + input.index}
        backgroundColor={
          hovering()
            ? theme().background.action.primary.focused
            : over() || (active() && !!focus()?.item)
              ? theme().background.raised.high
              : undefined
        }
        onMouseOver={() => setOver(true)}
        onMouseOut={() => setOver(false)}
        onMouseDown={(event: MouseEvent) => {
          if (event.button !== 0 || !ready()) return;
          pressedHandle = atHandle(event) && canHide() ? selected() : undefined;
          if (pressedHandle) return;
          const region = hit(event);
          if (!region) return;
          inspect(region);
          if (region.part === "label" && props.double(regionId(region))) type();
        }}
        onMouseUp={(event: MouseEvent) => {
          const pressed = pressedHandle;
          pressedHandle = undefined;
          if (!clickAllowed() || event.button !== 0) return;
          if (atHandle(event)) {
            if (pressed === selected() && canHide()) remove();
            return;
          }
          const region = hit(event);
          if (region && (region.part === "title" || region.step)) action(regionId(region));
        }}
      >
        <text fg={accent()} selectable={false}>
          {handle() || (over() && !status() && first()?.item)
            ? "⠿ "
            : active() && !overview()
              ? "› "
              : "  "}
        </text>
        <Show
          when={rename()}
          fallback={
            <text width={canvas().width} wrapMode="none" selectable={false}>
              {row().line.segments.map((segment) => (
                <span
                  style={{
                    fg: previewColor(segment),
                    bold: segment.bold === true,
                  }}
                >
                  {segment.text}
                </span>
              ))}
            </text>
          }
        >
          {(_editing: () => boolean) =>
            props.input(
              canvas().width,
              lines().find((line) => line.id === row().line.id)?.label ?? "",
            )
          }
        </Show>
        <text fg={accent()} selectable={false}>
          {canHide() ? " ×" : "  "}
        </text>
      </box>
    );
  }
  const title = () => {
    if (drawer() === "colors") return "All colors";
    if (drawer() === "presets") return "Presets";
    if (overview()) return TITLES[mainSurface()];
    if (target().item?.kind === "divider") return "Divider";
    const part = target().part;
    const name =
      part in PARTS ? PARTS[part as keyof typeof PARTS] : part[0]!.toUpperCase() + part.slice(1);
    return name;
  };
  const muted = () => theme().text.muted;
  const rule = (width: number) => (
    <text fg={theme().border.base} wrapMode="none" selectable={false}>
      {"─".repeat(Math.max(0, width))}
    </text>
  );
  // A native box title disappears entirely near the frame width. Draw just the top edge here.
  function Legend() {
    const name = () => (surface() === "collapsed" ? "Collapsed sidebar" : TITLES[surface()]);
    const label = () => {
      const width = columns().left - 5;
      const hint = [
        "click to edit · drag to reorder",
        "click · drag to reorder",
        "click · drag to move",
        "click to edit",
      ].find((text) => columnsOf(name() + " · " + text) <= width);
      return hint ? name() + " · " + hint : fit(name(), width).trimEnd();
    };
    return (
      <text fg={muted()} wrapMode="none" selectable={false}>
        {"╭─ "}
        <span style={{ fg: theme().text.base, bold: true }}>{label().slice(0, name().length)}</span>
        {label().slice(name().length) +
          " " +
          "─".repeat(Math.max(0, columns().left - columnsOf(label()) - 5)) +
          "╮"}
      </text>
    );
  }
  const draggingToTray = () => {
    const current = mode();
    return current.state === "drag" && current.over === -1;
  };
  function Preview(): JSX.Element {
    return (
      <box width={columns().left} flexShrink={0}>
        <Legend />
        <box
          id="quota-studio-preview"
          border={["left", "right", "bottom"]}
          borderStyle="rounded"
          borderColor={muted()}
          width={columns().left}
          paddingBottom={1}
          alignItems="center"
          flexShrink={0}
        >
          <box
            ref={(element: BoxRenderable) => {
              grid = element;
            }}
            marginTop={1}
            width={canvas().width + 4}
            flexShrink={0}
          >
            <For each={canvas().rows.map((_, index) => index)}>
              {(index: number) => <Row index={index} />}
            </For>
          </box>
          <Show when={!props.snapshot() || !canvas().placement.providers.length}>
            <text fg={muted()}>{props.snapshot() ? "No visible providers" : "Loading quota…"}</text>
          </Show>
        </box>
        <box flexDirection="row" flexWrap="wrap" marginTop={1} columnGap={1}>
          <text fg={muted()}>Simulate:</text>
          <Links actions={simulations()} separator="·" />
        </box>
        <box
          ref={(element: BoxRenderable) => {
            hidden = element;
          }}
          marginTop={1}
          flexShrink={0}
        >
          {rule(columns().left)}
          <box flexDirection="row" flexWrap="wrap" columnGap={2} marginTop={1}>
            <Links actions={tray().filter((button) => button.id === "insert")} />
            <text fg={draggingToTray() ? accent() : muted()}>
              {draggingToTray() ? "Hidden: release to hide" : "Hidden:"}
            </text>
            <Links actions={tray().filter((button) => button.id !== "insert")} />
            <Show when={!tray().some((button) => button.id !== "insert")}>
              <text fg={muted()}>Drop here</text>
            </Show>
          </box>
          <Show when={offline().length}>
            <box marginTop={1}>
              <text fg={muted()} wrapMode="word">
                {"Saved while offline: " + offline().join(", ")}
              </text>
              <text fg={muted()}>(keeps its spot when back)</text>
            </box>
          </Show>
        </box>
      </box>
    );
  }

  function Guide(): JSX.Element {
    return (
      <box flexShrink={0} marginTop={1}>
        <text fg={theme().text.base}>
          <b>Quick guide</b>
        </text>
        <box marginTop={1} rowGap={1} flexShrink={0}>
          <For each={GUIDES[surface()]}>
            {(hint: string) => (
              <box flexDirection="row">
                <text fg={accent()}>{"• "}</text>
                <text fg={muted()} flexShrink={1} wrapMode="word">
                  {hint}
                </text>
              </box>
            )}
          </For>
          <Show when={panel().length}>
            <box flexDirection="row">
              <text fg={accent()}>{"• "}</text>
              <Links actions={panel()} />
            </box>
          </Show>
        </box>
        <box marginTop={1}>{rule(columns().right)}</box>
        <box marginTop={1}>
          <text fg={theme().text.base}>
            <b>{TITLES[surface()] + " options"}</b>
          </text>
        </box>
      </box>
    );
  }

  function Inspector(): JSX.Element {
    const colors = () => drawer() === "colors";
    const local = createMemo(() =>
      context().filter(
        (field) =>
          field.id.startsWith(surface() + ".") ||
          field.id.startsWith("row:") ||
          ["hide", "window", "rename"].includes(field.id),
      ),
    );
    const shared = () => context().filter((field) => !local().includes(field));
    return (
      <box width={columns().right} flexShrink={0}>
        <box
          flexDirection="row"
          justifyContent={overview() ? "space-between" : "flex-start"}
          columnGap={3}
          flexWrap="wrap"
        >
          <text fg={theme().text.base}>
            <b>{title()}</b>
          </text>
          <Links actions={heading()} />
        </box>
        {rule(columns().right)}
        <Show
          when={overview()}
          fallback={
            <box flexShrink={0}>
              <text fg={muted()}>Applies to all places</text>
              <Show
                when={colors()}
                fallback={
                  <box marginTop={1} flexShrink={0}>
                    <Fields actions={shared()} />
                    <Show when={target().part === "bar"}>
                      <box marginTop={1}>
                        <text fg={muted()} wrapMode="word">
                          Rounded bars need a Nerd Font or Powerline font. ┃ marks steady use.
                        </text>
                      </box>
                    </Show>
                    <Show when={local().length}>
                      <box marginTop={1}>
                        {rule(columns().right)}
                        <text fg={muted()}>{TITLES[surface()] + " only"}</text>
                        <box marginTop={1}>
                          <Fields actions={local()} />
                        </box>
                      </box>
                    </Show>
                  </box>
                }
              >
                <box marginTop={1} flexShrink={0}>
                  <Fields actions={context().slice(0, 4)} />
                  <box marginTop={1}>{rule(columns().right)}</box>
                  <box marginTop={1}>
                    <Fields actions={context().slice(4)} compact />
                  </box>
                </box>
              </Show>
            </box>
          }
        >
          <Guide />
          <box marginTop={1} flexShrink={0}>
            <Fields actions={overviewFields()} />
          </box>
        </Show>
      </box>
    );
  }
  function View(): JSX.Element {
    return (
      <box
        width={props.width()}
        flexDirection="column"
        flexShrink={0}
        onMouseDrag={drag}
        onMouseDragEnd={drop}
      >
        <box flexDirection="row" justifyContent="space-between" flexWrap="wrap" columnGap={2}>
          <box flexDirection="row" columnGap={1} flexWrap="wrap">
            <Links actions={tabs()} separator="·" />
          </box>
          <box flexDirection="row" columnGap={2} flexWrap="wrap">
            <Links actions={toolbar()} separator="·" />
            {props.commands()}
          </box>
        </box>
        {rule(props.width())}
        <box
          id="quota-studio-columns"
          flexDirection={columns().split ? "row" : "column"}
          flexShrink={0}
          columnGap={columns().gap}
          rowGap={1}
          marginTop={1}
        >
          <Preview />
          <Show when={columns().split} fallback={rule(props.width())}>
            <box width={1} flexShrink={0} border={["left"]} borderColor={theme().border.base} />
          </Show>
          <Inspector />
        </box>
      </box>
    );
  }
  return {
    View,
    step,
    move,
    remove,
    type,
    activate: () => action(selected()),
    sideways: (delta: number) => action(selected(), delta),
  };
}
