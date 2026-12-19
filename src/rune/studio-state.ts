import { changedSettings, editorKeys, SECTIONS } from "../gui/settings-model.js";
import { settingsFromValues, type SettingRule } from "../settings/display.js";
import { previewSnapshot } from "../tui/window/studio-canvas.js";
import {
  breaksBefore,
  hideItem,
  inspector,
  placeItem,
  providerSlots,
  rowSlots,
  type Item,
  type Placement,
  type Preview,
  type Source,
  type Target,
} from "../tui/window/studio-model.js";
import { surfaceEditor, type SettingsEdit } from "../tui/window/surface-editor.js";
import { visibleGroups, type Surface } from "../view/select.js";
import type { RuneDrop } from "./host-types.js";
import type { Screen } from "./surfaces.js";

type Selection =
  | { state: "overview" }
  | { state: "colors" }
  | { state: "inspect"; target: Target; groupId?: string };

export type StudioState = {
  surface: Surface;
  selection: Selection;
  preview: Preview;
  overflow: "natural" | "simulate";
  start: number;
};

export function studioFor(surface: Surface = "sidebar", preview: Preview = "Live"): StudioState {
  return { surface, selection: { state: "overview" }, preview, overflow: "natural", start: 0 };
}

// Desktop keeps passing a search target while the user interacts with the result.
export function reveal(current: StudioState, key: string): StudioState {
  if (key === "studio") return studioFor();
  const section = SECTIONS.find(
    ({ id, keys }) =>
      key === "section." + id ||
      key === "editor." + id ||
      key === "preset." + id ||
      keys.includes(key),
  );
  if (!section || (!section.editor && !section.preset && section.id !== "places")) return current;
  if (
    section.id === "colors" &&
    !["colors.levelBy", "colors.warningBelow", "colors.lowBelow"].includes(key)
  )
    return { ...current, selection: { state: "colors" } };
  const next = studioFor(
    section.editor ??
      (key === "layout.separator" || key === "statusLine.show"
        ? "statusLine"
        : key === "collapsed.show"
          ? "collapsed"
          : key === "toast.show"
            ? "toast"
            : "sidebar"),
    current.preview,
  );
  for (const part of ["bar", "label", "reset", "percent", "session"] as const) {
    if (inspector(part, next.surface).includes(key) && !key.startsWith(next.surface + "."))
      next.selection = { state: "inspect", target: { part } };
  }
  return next;
}

export function dragGroup(item: Source) {
  return item.kind === "row" ? "row:" + item.owner : "provider";
}

export function dragData(item: Source) {
  if (item.kind === "insert") return "insert";
  return item.kind === "divider" ? "divider:" + item.slot : item.kind + ":" + item.id;
}

export function createStudio(screen: Screen, rules: Record<string, SettingRule>, target?: string) {
  const state = screen.preferences;
  const studio = state.studio(target);
  const { surface, preview } = studio;
  const { settings } = screen;
  const snapshot = screen.snapshot && previewSnapshot(screen.snapshot, preview, settings.colors);
  const groups = snapshot ? visibleGroups(snapshot, settings, surface, settings.words) : [];
  const rows = new Map<string, string[]>();
  for (const group of groups) {
    const ids = rows.get(group.providerId) ?? [];
    for (const { row } of group.rows) if (!ids.includes(row.id)) ids.push(row.id);
    rows.set(group.providerId, ids);
  }
  const placement: Placement = { providers: [...rows.keys()], rows, snapshot };
  const breaks = breaksBefore(
    providerSlots(settings, surface, snapshot),
    new Set(placement.providers),
  );
  const tree = surfaceEditor(surface, snapshot);
  const lines = tree.lines(settings, Date.now());
  const keys = editorKeys(surface, rules);
  function apply(edit: SettingsEdit) {
    state.edit(() => {
      const before = settingsFromValues(state.preview() ?? {});
      for (const [key, value] of changedSettings(before, edit(before), keys))
        state.draft()!.set(key, value);
    });
  }
  function navigate(change: Partial<StudioState>) {
    state.navigate({ ...studio, ...change });
  }
  function select(target: Target, groupId?: string) {
    navigate({ selection: { state: "inspect", target, groupId } });
  }
  function overview() {
    navigate({ selection: { state: "overview" } });
  }
  function hide(item: Item) {
    apply(hideItem(surface, item));
    overview();
  }
  function move(source: Source, destination: number | Item) {
    apply((before) => placeItem(before, surface, placement, source, destination));
    if (
      source.kind === "divider" ||
      source.kind === "insert" ||
      (source.kind === "provider" &&
        studio.selection.state === "inspect" &&
        studio.selection.target.item?.kind === "divider")
    )
      overview();
  }
  const providers: Item[] = placement.providers.map((id) => ({ kind: "provider", id }));
  const dividers: Item[] = [...breaks.values()].map((slot) => ({ kind: "divider", slot }));
  const sources: Source[] = [...providers, ...dividers];
  if (surface === "sidebar") sources.push({ kind: "insert" });
  for (const [owner, ids] of rows) for (const id of ids) sources.push({ kind: "row", id, owner });
  const hidden: Item[] = [];
  for (const provider of snapshot?.providers ?? []) {
    const { providerId } = provider;
    const ids = settings[surface].hidden;
    if (ids.includes(providerId)) hidden.push({ kind: "provider", id: providerId });
    for (const id of new Set(provider.rows.map((row) => row.id)))
      if (ids.includes(id)) hidden.push({ kind: "row", id, owner: providerId });
  }
  // Resolve only data produced by the current mock. Never interpret arbitrary payloads as keys.
  function drop(event: RuneDrop, onto?: Item) {
    const restore = hidden.find(
      (item) => dragGroup(item) === event.group && dragData(item) === event.data,
    );
    if (restore && restore.kind !== "divider" && onto && dragGroup(onto) === event.group) {
      apply(tree.toggleHidden(restore.id));
      return;
    }
    const source = sources.find(
      (item) => dragGroup(item) === event.group && dragData(item) === event.data,
    );
    if (!source) return;
    if (!onto) {
      if (source.kind !== "insert") hide(source);
      return;
    }
    if (dragGroup(onto) !== event.group) return;
    if (source.kind === "divider" || source.kind === "insert") {
      if (onto.kind !== "provider") return;
      const id =
        event.placement === "after"
          ? placement.providers[placement.providers.indexOf(onto.id) + 1]
          : onto.id;
      if (id) move(source, { kind: "provider", id });
      return;
    }
    const order =
      source.kind === "row"
        ? rowSlots(settings, surface, placement, source.owner).visible
        : placement.providers;
    const from = order.indexOf(source.id);
    const to =
      onto.kind === "divider"
        ? order.findIndex((id) => breaks.get(id) === onto.slot)
        : order.indexOf(onto.id);
    if (to < 0 || from === to) return;
    const edge = onto.kind === "divider" ? "before" : event.placement;
    const adjustment = edge === "before" && from < to ? -1 : edge === "after" && from > to ? 1 : 0;
    move(source, to - from + adjustment);
  }
  return {
    screen,
    settings,
    snapshot,
    state,
    studio,
    surface,
    tree,
    lines,
    hidden,
    placement,
    breaks,
    apply,
    navigate,
    select,
    overview,
    hide,
    move,
    drop,
  };
}

export type Studio = ReturnType<typeof createStudio>;
