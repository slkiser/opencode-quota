/** @jsxImportSource @opentui/solid */
/** The Customize tab. The same actions drive mouse and keyboard edits of the window's draft. */
import type { BoxRenderable, MouseEvent, ScrollBoxRenderable } from "@opentui/core";
import type { JSX } from "@opentui/solid";
import { batch, createMemo, For, Show } from "solid-js";
import type { QuotaSnapshot } from "../../core/types.js";
import { ALL_PROVIDERS } from "../../core/windows.js";
import { SIDEBAR_DIVIDER_ID } from "../../settings/display.js";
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
  measured: () => { sidebar: number; statusLine: number };
  now: () => number;
  testToast: () => void;
  showPage: (tab: SettingsTab) => void;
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
  const room = () => {
    const available = Math.max(1, props.width() - 5);
    if (surface() === "toast")
      return Math.min(available, toastRoom(props.api.renderer.width || props.width()));
    if (!status()) return Math.min(available, props.measured().sidebar);
    const limit = settings().statusLine.width;
    return Math.min(
      available,
      props.measured().statusLine || available,
      limit ? limit - 1 : available,
    );
  };
  const canvas = createMemo(() =>
    studioCanvas(props.snapshot() ?? EMPTY, settings(), studio(), room(), props.now()),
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
    update({ ...studio(), target: { part: "bar" } });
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

  const tabs = createMemo(() =>
    (["sidebar", "statusLine", "toast"] as const).flatMap((key): Action[] => [
      {
        id: "tab:" + key,
        label: TITLES[key],
        active: key === surface() || (key === "sidebar" && surface() === "collapsed"),
        run: () => show(key),
      },
      {
        id: key + ".show",
        label: SWITCH(settings()[key].show),
        active: settings()[key].show,
        run: () => toggle(key + ".show"),
      },
    ]),
  );
  const toolbar = createMemo((): Action[] => [
    {
      id: "presets",
      label: `Layout preset: ${option("preset.layout")?.value() ?? "…"} ▾`,
      active: drawer() === "presets",
      run: () => enter({ state: drawer() === "presets" ? "browse" : "presets" }),
      cycle: (delta) => option("preset.layout")?.cycle?.(delta),
    },
    {
      id: "colors",
      label: "All colors",
      active: drawer() === "colors",
      run: () => enter({ state: drawer() === "colors" ? "browse" : "colors" }),
    },
    {
      id: "reset",
      label: "Reset " + TITLES[surface()],
      run: () => resetPage(display.server, surface()),
    },
  ]);
  const simulations = createMemo(() =>
    PREVIEWS.map((preview) => ({
      id: "preview:" + preview,
      label: preview,
      active: studio().preview === preview,
      run: () => update({ ...studio(), preview }),
    })),
  );
  function fields(ids: string[]): Action[] {
    return ids.flatMap((id) => {
      const line = option(id);
      if (!line) return [];
      const label =
        id === "statusLine.detail"
          ? "Detail"
          : id === "colors.statusName"
            ? "Status names"
            : line.title;
      return [{ id, label, value: line.value(), option: line, cycle: line.cycle }];
    });
  }
  const switches = createMemo((): Action[] => {
    if (status())
      return [
        {
          id: "overflow",
          label: SWITCH(studio().overflow === "simulate") + " Overflow",
          active: studio().overflow === "simulate",
          run: () =>
            update({
              ...studio(),
              start: 0,
              overflow: studio().overflow === "simulate" ? "natural" : "simulate",
              target: { part: "arrows" },
            }),
        },
        ...fields(["statusLine.detail", "statusLine.width"]),
      ];
    if (surface() === "toast")
      return [
        ...(["grouped", "detailed"] as const).map((layout) => ({
          id: "layout:" + layout,
          label: layout === "grouped" ? "Grouped" : "Detailed",
          active: settings().toast.layout === layout,
          run: () => display.server.set("toast.layout", layout),
        })),
        { id: "test", label: "Test toast", run: props.testToast },
      ];
    return [
      { id: "panel", label: surface() === "sidebar" ? "Expanded ▾" : "Collapsed ▸", run: flip },
      ...(surface() === "collapsed"
        ? [
            {
              id: "collapsed.show",
              label: SWITCH(settings().collapsed.show) + " Provider lines",
              active: settings().collapsed.show,
              run: () => toggle("collapsed.show"),
            },
          ]
        : []),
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
      result.push({ id: "insert", label: "+ Divider", run: () => place({ kind: "insert" }, 1) });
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
  const offline = createMemo(() => offlineIds(settings(), surface(), props.snapshot()));
  const windows = createMemo((): Action[] => {
    if (!compact() || drawer() === "colors" || drawer() === "presets") return [];
    const id = provider();
    const line = lines().find((item) => item.id === id);
    if (!id || !line) return [];
    const choices = editor().windowChoices(id, settings());
    const result: Action[] = choices.map((choice) => ({
      id: "window:" + choice,
      label: windowTitle(choice),
      active: choice === line.window,
      run: () => display.edit(editor().pickWindow(id, choice)),
    }));
    if (surface() === "collapsed") {
      const rows = canvas().placement.rows.get(id) ?? [];
      const own = props.snapshot()?.providers.find((p) => p.providerId === id);
      if (rows.length > 1)
        rows.forEach((key, index) => {
          const cycle = (delta: number) => place({ kind: "row", owner: id, id: key }, delta);
          result.push({
            id: "row:" + key,
            label: `${index + 1}. ${own?.rows.find((row) => row.id === key)?.label ?? key}`,
            cycle,
            run: () => cycle(index ? -1 : 1),
          });
        });
    }
    return result;
  });

  function presets(group: "layout" | "colors"): Action[] {
    return Object.entries(PRESET_CHOICES[group]).map(([name, values]) => ({
      id: "preset:" + name,
      label: name === "theme colors" ? "Theme" : name === "grey" ? "Grey" : name,
      active: option("preset." + group)?.value() === name,
      run: () =>
        batch(() => {
          for (const [path, value] of Object.entries(values)) display.server.set(path, value);
        }),
    }));
  }
  const context = createMemo((): Action[] => {
    if (drawer() === "colors")
      return [
        ...fields(["preset.colors"]),
        ...presets("colors"),
        {
          id: "themeReset",
          label: "Reset to OpenCode theme",
          run: () => {
            batch(() => {
              for (const role of COLOR_ROLES) display.server.reset("colors." + role);
            });
          },
        },
        ...fields([
          "theme",
          "themeMode",
          ...COLOR_ROLES.map((role) => "colors." + role),
          "colors.levelBy",
          "colors.warningBelow",
          "colors.lowBelow",
        ]),
      ];
    if (drawer() === "presets")
      return [...presets("layout"), ...fields(["preset.layout", "preset.words"])];
    const paths = inspector(target().part, surface()).filter(
      (id) =>
        id !== "words.resetDecimals" || settings().words.reset === "decimal" || selected() === id,
    );
    return fields(paths);
  });
  const below = createMemo((): Action[] => {
    if (status())
      return fields([
        "statusLine.withSidebar",
        "statusLine.home",
        "statusLine.autoScrollSeconds",
        "statusLine.runsOut",
        "statusLine.window." + ALL_PROVIDERS,
      ]);
    if (surface() === "toast")
      return [
        ...fields(["preset.toast", "toast.seconds"]),
        {
          id: "triggers",
          label: studio().triggers === "open" ? "▾ Triggers" : "▸ Triggers",
          run: () =>
            update({ ...studio(), triggers: studio().triggers === "open" ? "closed" : "open" }),
        },
        ...fields([
          ...(studio().triggers === "open" ? TRIGGERS : []),
          "toast.runsOut",
          "toast.sessionTokens",
        ]),
      ];
    if (surface() === "collapsed")
      return fields(["collapsed.window." + ALL_PROVIDERS, "collapsed.runsOut"]);
    return fields(["sidebar.sessionTokens", "sidebar.runsOut"]);
  });
  const shared = createMemo(() =>
    fields(
      status()
        ? ["words.onlyCurrentModel"]
        : surface() === "sidebar"
          ? ["layout.providerGap", "words.detail", "words.onlyCurrentModel"]
          : [],
    ),
  );
  const lists: Action[] = [
    { id: "list:layout", label: "Layout", run: () => props.showPage("layout") },
    { id: "list:colors", label: "Colors", run: () => props.showPage("colors") },
  ];
  const controls = createMemo<Action[]>(() => [
    ...tabs(),
    ...toolbar(),
    ...simulations(),
    ...switches(),
    ...tray(),
    ...windows(),
    ...context(),
    ...below(),
    ...shared(),
    ...lists,
  ]);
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
      const first = windows()[0] ?? context()[0];
      if (first) select(first.id);
    }
  }
  function step(delta: number) {
    const keys = [
      ...new Set(
        [...tabs(), ...toolbar(), ...simulations(), ...switches()]
          .map((a) => a.id)
          .concat(
            regions().map(regionId),
            ...[tray(), context(), shared(), windows(), below(), lists].map((actions) =>
              actions.map((a) => a.id),
            ),
          ),
      ),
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
    return hidden && event.y >= hidden.y && event.y < hidden.y + hidden.height;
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
  const Buttons = studioButtons({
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
    width: props.width,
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
          hovering() ? theme().background.action.primary.focused : theme().background.raised.high
        }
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
          {handle() ? "⠿ " : active() ? "› " : "  "}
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
    if (drawer() === "presets") return "Layout presets";
    const part = target().part;
    const name =
      part in PARTS ? PARTS[part as keyof typeof PARTS] : part[0]!.toUpperCase() + part.slice(1);
    return name;
  };
  const uniqueShared = () =>
    shared().filter((line) => !context().some((item) => item.id === line.id));
  const sharedContext = () => context().filter((line) => !line.id.startsWith(surface() + "."));
  const localContext = () => context().filter((line) => line.id.startsWith(surface() + "."));
  const uniqueBelow = () => [
    ...localContext(),
    ...below().filter((line) => !context().some((item) => item.id === line.id)),
  ];
  const providerName = () => lines().find((line) => line.id === provider())?.label ?? "";
  const supplementary = () => {
    if (!status() || !focus()?.item) return "";
    return "   x hide " + providerName();
  };
  const draggingToTray = () => {
    const current = mode();
    return current.state === "drag" && current.over === -1;
  };
  function View(): JSX.Element {
    return (
      <box
        width={props.width()}
        flexDirection="column"
        flexShrink={0}
        onMouseDrag={drag}
        onMouseDragEnd={drop}
      >
        <box flexDirection="row" flexWrap="wrap" columnGap={3} rowGap={1}>
          <Buttons actions={tabs()} />
          <Buttons actions={toolbar()} />
        </box>
        <box flexDirection="row" flexWrap="wrap" columnGap={3} marginTop={1}>
          <Buttons actions={simulations()} label="Preview state:" />
          <Buttons actions={switches()} />
        </box>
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
          <text fg={theme().text.muted}>
            {props.snapshot() ? "  No visible providers" : "  Loading quota…"}
          </text>
        </Show>
        <box
          ref={(element: BoxRenderable) => {
            hidden = element;
          }}
          marginTop={1}
          flexShrink={0}
        >
          <Buttons
            label={
              draggingToTray()
                ? "Hidden · Release to hide"
                : tray().length
                  ? "Hidden"
                  : "Hidden   Drop here"
            }
            actions={tray()}
          />
          <Show when={offline().length}>
            <text fg={theme().text.muted} wrapMode="word">
              {"Offline   " + offline().join("  ·  ")}
            </text>
          </Show>
        </box>
        <box marginTop={1} flexShrink={0}>
          <text fg={accent()} selectable={false}>
            <b>{title()}</b>
            <span style={{ fg: theme().text.muted }}>{"   All places" + supplementary()}</span>
          </text>
          <Buttons actions={sharedContext()} />
          <Show when={context().some((button) => button.id === "layout.bar")}>
            <text fg={theme().text.muted} wrapMode="word">
              Rounded bars need a Nerd Font or Powerline font. ┃ marks steady use.
            </text>
          </Show>
        </box>
        <Show when={uniqueShared().length}>
          <box marginTop={1}>
            <Buttons actions={uniqueShared()} label="All places" />
          </box>
        </Show>
        <box marginTop={1} flexShrink={0}>
          <text fg={accent()} selectable={false}>
            <b>{TITLES[surface()] + " only"}</b>
          </text>
          <Show when={windows().length}>
            <Buttons
              actions={windows()}
              label={providerName() + (status() ? " · Window" : " · Window / row order")}
            />
          </Show>
          <Buttons actions={uniqueBelow()} />
        </box>
        <box marginTop={1}>
          <Buttons label="Keyboard lists" actions={lists} />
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
