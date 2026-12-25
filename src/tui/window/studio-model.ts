/** Studio navigation and placement. Only edits to the existing surface settings leave the studio. */
import type { QuotaSnapshot } from "../../core/types.js";
import { SIDEBAR_DIVIDER_ID as DIVIDER, type SurfaceSettings } from "../../settings/display.js";
import type { Surface } from "../../view/select.js";
import { setIn } from "../../view/settings-edit.js";
import type { Segment } from "../../view/text.js";
import type { Typed } from "./option-line.js";
import type { SettingsEdit } from "./surface-editor.js";

export const PREVIEWS = ["Live", "Warning", "Low", "Error"] as const;
export type Preview = (typeof PREVIEWS)[number];
export type Part = Segment["role"] | "gap" | "session" | "runsOut";
export type Item =
  | { kind: "provider"; id: string }
  | { kind: "row"; id: string; owner: string }
  | { kind: "divider"; slot: number };
export type Target = { part: Part; item?: Item };
export type Source = Item | { kind: "insert" };
export type Interaction =
  | { state: "browse" | "colors" | "presets" | "dropped" }
  | { state: "drag"; source: Source; over?: number }
  | {
      state: "rename";
      input: Omit<Typed, "placeholder"> & { id: string; value: string };
      back: Interaction;
    }
  | { state: "search"; query: string; cursor: number; back: Interaction }
  | { state: "confirm"; back: Interaction };

export type Studio = {
  surface: Surface;
  preview: Preview;
  target: Target | { part: "overview"; item?: never };
  overflow: "natural" | "simulate";
  start: number;
  triggers: "open" | "closed";
};

export function studioFor(surface: Surface = "sidebar"): Studio {
  return {
    surface,
    preview: "Live",
    overflow: "natural",
    start: 0,
    triggers: "closed",
    target: { part: "overview" },
  };
}

export function switchSurface(studio: Studio, surface: Surface): Studio {
  return { ...studioFor(surface), preview: studio.preview };
}

export function flipPanel(studio: Studio): Studio {
  return switchSurface(studio, studio.surface === "sidebar" ? "collapsed" : "sidebar");
}

export function itemKey(item: Item): string {
  return item.kind === "divider" ? `divider:${item.slot}` : `line:${item.id}`;
}

/** Include saved slots that are missing from the snapshot. Hidden slots also stay fixed on moves. */
function completeOrder(saved: readonly string[], live: string[]): string[] {
  return [...saved, ...new Set(live.filter((id) => !saved.includes(id)))];
}

export function providerSlots(
  settings: SurfaceSettings,
  surface: Surface,
  snapshot?: QuotaSnapshot,
) {
  return completeOrder(
    settings[surface].providerOrder,
    snapshot?.providers.map((p) => p.providerId) ?? [],
  );
}

/** Production folds consecutive dividers and drops trailing ones. Associate the last divider in
 * each break with the visible provider following it, even across hidden or offline providers. */
export function breaksBefore(slots: string[], visible: Set<string>): Map<string, number> {
  const breaks = new Map<string, number>();
  let pending: number | undefined;
  slots.forEach((id, index) => {
    if (id === DIVIDER) pending = index;
    else if (visible.has(id) && pending !== undefined) {
      breaks.set(id, pending);
      pending = undefined;
    }
  });
  return breaks;
}

export function offlineIds(
  settings: SurfaceSettings,
  surface: Surface,
  snapshot?: QuotaSnapshot,
): string[] {
  const { providerOrder, hidden, rowOrder } = settings[surface];
  const known = new Set(
    snapshot?.providers.flatMap((p) => [p.providerId, ...p.rows.map((row) => row.id)]),
  );
  const saved = [
    ...providerOrder,
    ...hidden,
    ...Object.keys(rowOrder),
    ...Object.values(rowOrder).flat(),
  ];
  return [...new Set(saved)].filter((id) => id !== DIVIDER && !known.has(id));
}

/** Visible destinations for drag and keyboard share the same ordered list. */
export type Placement = {
  providers: string[];
  rows: Map<string, string[]>;
  snapshot?: QuotaSnapshot;
};

/** Account groups can repeat a row or omit earlier windows. Moves use the saved
 * provider-wide order, followed by any unlisted rows in snapshot order. */
export function rowSlots(
  settings: SurfaceSettings,
  surface: Surface,
  placement: Placement,
  owner: string,
) {
  const live = placement.rows.get(owner) ?? [];
  const all =
    placement.snapshot?.providers.find((p) => p.providerId === owner)?.rows.map((row) => row.id) ??
    live;
  const slots = completeOrder(settings[surface].rowOrder[owner] ?? [], all);
  const visible = slots.filter((key) => live.includes(key));
  return { live, slots, visible };
}

export function placeItem<T extends SurfaceSettings>(
  settings: T,
  surface: Surface,
  placement: Placement,
  source: Source,
  destination: number | Item,
): T {
  if (source.kind === "row") {
    const { owner, id } = source;
    const { live, slots, visible } = rowSlots(settings, surface, placement, owner);
    const from = visible.indexOf(id);
    const to =
      typeof destination === "number"
        ? from + destination
        : destination.kind === "row" && destination.owner === owner
          ? visible.indexOf(destination.id)
          : -1;
    if (from < 0 || to < 0 || to >= visible.length || from === to) return settings;
    visible.splice(from, 1);
    visible.splice(to, 0, id);
    let index = 0;
    const next = slots.map((key) => (live.includes(key) ? visible[index++]! : key));
    return setIn(settings, [surface, "rowOrder", owner], next);
  }

  const slots = providerSlots(settings, surface, placement.snapshot);
  const visible = new Set(placement.providers);
  const breaks = breaksBefore(slots, visible);
  const slotOf = (item: Item) =>
    item.kind === "divider" ? item.slot : slots.indexOf(item.kind === "row" ? item.owner : item.id);
  // Providers fill provider slots. A divider remains at the same boundary on a provider move.
  const indices = slots.flatMap((id, index) => (visible.has(id) ? [index] : []));
  const path = [surface, "providerOrder"];
  if (source.kind === "insert" || source.kind === "divider") {
    if (surface !== "sidebar") return settings;
    const from = source.kind === "divider" ? source.slot : -1;
    if (from >= 0 && slots[from] !== DIVIDER) return settings;
    const free = slots.flatMap((id, index) => (visible.has(id) && !breaks.has(id) ? [index] : []));
    const current = indices.find((index) => index > from) ?? from;
    const to =
      typeof destination !== "number"
        ? slotOf(destination)
        : destination < 0
          ? free.filter((i) => i < current).at(-1)
          : free.find((i) => i > (from < 0 ? -1 : current));
    if (to === undefined || !free.includes(to)) return settings;
    if (from >= 0) slots.splice(from, 1);
    slots.splice(from >= 0 && from < to ? to - 1 : to, 0, DIVIDER);
    return setIn(settings, path, slots);
  }

  const from = indices.indexOf(slotOf(source));
  const to =
    typeof destination === "number"
      ? from + destination
      : destination.kind === "divider"
        ? indices.findIndex((index) => index > destination.slot)
        : indices.indexOf(slotOf(destination));
  if (from < 0 || to < 0 || to >= indices.length || from === to) return settings;
  const moving = indices.map((i) => slots[i]!);
  moving.splice(from, 1);
  moving.splice(to, 0, source.id);
  indices.forEach((slot, i) => {
    slots[slot] = moving[i]!;
  });
  return setIn(settings, path, slots);
}

export function hideItem(surface: Surface, item: Item): SettingsEdit {
  return (settings) => {
    if (item.kind === "divider") {
      const order = settings.sidebar.providerOrder;
      if (surface !== "sidebar" || order[item.slot] !== DIVIDER) return settings;
      return setIn(
        settings,
        ["sidebar", "providerOrder"],
        order.filter((_, i) => i !== item.slot),
      );
    }
    const hidden = settings[surface].hidden;
    return hidden.includes(item.id)
      ? settings
      : setIn(settings, [surface, "hidden"], [...hidden, item.id]);
  };
}

export const TRIGGERS = [
  "toast.afterReply",
  "toast.afterQuestion",
  "toast.afterCompaction",
  "toast.whenAllFail",
  "toast.resetNotice",
];

export function inspector(part: Part, surface: Surface): string[] {
  switch (part) {
    case "title":
      return ["words.percent", "colors.title"];
    case "bar":
    case "empty":
      return [
        "layout.bar",
        "layout.barWidth",
        "layout.evenUse",
        "colors.levelBy",
        "colors.warningBelow",
        "colors.lowBelow",
        "colors.good",
        "colors.warning",
        "colors.low",
        "colors.empty",
      ];
    case "label":
      return ["words.rowNames", "layout.labelWidth", "layout.indent", "colors.label"];
    case "percent":
      return ["words.percent", "colors.percent"];
    case "reset":
      return ["words.reset", "words.resetDecimals", "colors.reset"];
    case "gap":
      return ["layout.providerGap"];
    case "separator":
      return surface === "statusLine"
        ? ["layout.separator", "colors.separator"]
        : ["colors.separator"];
    case "session":
      return [`${surface}.sessionTokens`, "words.sessionTokens", "colors.label", "colors.value"];
    case "runsOut":
      return [`${surface}.runsOut`, "colors.warning"];
    default:
      return [`colors.${part}`];
  }
}

/** A search result opens its inspector even if that element is currently hidden. */
export function searchStudio(studio: Studio, tab: string, id: string, snapshot?: QuotaSnapshot) {
  const surface =
    tab === "layout" || tab === "colors"
      ? studio.surface
      : tab === "sidebar" || tab === "collapsed" || tab === "toast" || tab === "statusLine"
        ? tab
        : "sidebar";
  const next = switchSurface(
    studio,
    id === "layout.separator"
      ? "statusLine"
      : [
            "words.detail",
            "words.sessionTokens",
            "layout.providerGap",
            "words.onlyCurrentModel",
            "words.customProviderPrefix",
          ].includes(id)
        ? "sidebar"
        : surface,
  );
  if (TRIGGERS.includes(id)) next.triggers = "open";
  const parts: Part[] = [
    "bar",
    "label",
    "gap",
    "separator",
    "percent",
    "reset",
    "session",
    "runsOut",
    "arrows",
  ];
  const part = parts.find((key) => inspector(key, next.surface).includes(id));
  if (part && !id.startsWith(next.surface + ".")) next.target = { part };
  if (id.startsWith("line:")) {
    const key = id.slice(5);
    const owner = snapshot?.providers.find((p) => p.rows.some((row) => row.id === key));
    next.target = owner
      ? { part: "label", item: { kind: "row", owner: owner.providerId, id: key } }
      : {
          part: surface === "statusLine" ? "statusName" : "provider",
          item: { kind: "provider", id: key },
        };
  }
  const state: Interaction =
    tab === "colors" && !["colors.levelBy", "colors.warningBelow", "colors.lowBelow"].includes(id)
      ? { state: "colors" }
      : id === "preset.layout" || id === "preset.words"
        ? { state: "presets" }
        : { state: "browse" };
  return { studio: next, interaction: state };
}

export function resume(mode: Interaction): Interaction {
  return "back" in mode ? mode.back : { state: "browse" };
}
