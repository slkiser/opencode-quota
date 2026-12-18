/** Hit regions over production lines. Columns always refer to the quota text, excluding handles. */
import type { QuotaSnapshot } from "../../core/types.js";
import type { SurfaceSettings } from "../../settings/display.js";
import { columnsOf } from "../../view/columns.js";
import { visibleGroups, type Group } from "../../view/select.js";
import {
  bigStatusLine,
  sidebarPanel,
  statusLayout,
  statusLineInput,
  statusMarkers,
  toastInput,
  toastLines,
  type Line,
  type Segment,
} from "../../view/text.js";
import {
  breaksBefore,
  itemKey,
  providerSlots,
  type Item,
  type Placement,
  type Preview,
  type Studio,
  type Target,
} from "./studio-model.js";

export type Region = Target & { start: number; end: number; step?: number };
export type CanvasRow = { line: Line; regions: Region[] };
export type Canvas = {
  rows: CanvasRow[];
  placement: Placement;
  width: number;
  start: number;
  /** The status line scrolls by account, while reorder moves the whole provider. */
  statusProviders: string[];
};

export function previewSnapshot(
  snapshot: QuotaSnapshot,
  preview: Preview,
  colors: SurfaceSettings["colors"],
): QuotaSnapshot {
  if (preview === "Live") return snapshot;
  const percent =
    preview === "Warning"
      ? Math.floor((colors.lowBelow + colors.warningBelow) / 2)
      : Math.floor(colors.lowBelow / 2);
  return {
    ...snapshot,
    providers: snapshot.providers.map((provider) => {
      if (preview === "Error") return { ...provider, error: { code: "timeout" } };
      return {
        ...provider,
        rows: provider.rows.map((row) =>
          row.percentRemaining === undefined ? row : { ...row, percentRemaining: percent },
        ),
      };
    }),
  };
}

function placementOf(groups: Group[], snapshot: QuotaSnapshot): Placement {
  const rows = new Map<string, string[]>();
  for (const group of groups) {
    const ids = rows.get(group.providerId) ?? [];
    for (const { row } of group.rows) if (!ids.includes(row.id)) ids.push(row.id);
    rows.set(group.providerId, ids);
  }
  return { providers: [...rows.keys()], rows, snapshot };
}

function append(row: CanvasRow, segment: Segment, target: Target, step?: number) {
  const start = row.regions.at(-1)?.end ?? 0;
  const end = start + columnsOf(segment.text);
  row.line.segments.push(segment);
  if (end > start) row.regions.push({ ...target, start, end, step });
}

function partOf(segment: Segment): Target["part"] {
  if (segment.role === "empty" || (segment.role === "label" && segment.text === "┃")) return "bar";
  if (segment.role === "warning") return "runsOut";
  return segment.role;
}

function statusCanvas(
  snapshot: QuotaSnapshot,
  settings: SurfaceSettings,
  studio: Studio,
  width: number,
  nowMs: number,
): Canvas {
  const input = statusLineInput(snapshot, settings, nowMs);
  const placement = placementOf(input.groups, snapshot);
  const row: CanvasRow = { line: { id: "", segments: [] }, regions: [] };
  const { detail } = settings.statusLine;
  const overflow = studio.overflow === "simulate";
  // In the overflow demo reserve the markers even when every real provider fits.
  const groups = input.groups;
  const one = detail === "one" && !overflow;
  const page = (start: number) =>
    statusLayout(
      input,
      overflow ? Math.max(0, width - 7) : width,
      start,
      detail === "one" ? "full" : detail,
    );
  // Search can select an account outside the current page. Keep the normal page if it fits.
  const target = studio.target.item;
  const index =
    target?.kind === "provider" ? groups.findIndex((group) => group.providerId === target.id) : -1;
  let layout = page(studio.start);
  if (
    target?.kind === "provider" &&
    index >= 0 &&
    !layout.shown.some((_, offset) => groups[layout.start + offset]?.providerId === target.id)
  )
    layout = page(index);
  const start = one ? Math.max(0, index) : layout.start;
  const big = one && bigStatusLine({ ...input, groups: groups.slice(start) }, width);
  const markers = statusMarkers(layout);
  const lines = one ? (big ? [big] : []) : layout.shown;
  const simulated = overflow && groups.length > 0;
  function arrow(text: string, step: number) {
    if (text) append(row, { text, role: "arrows" }, { part: "arrows" }, step);
  }
  if (!one) arrow(simulated ? "‹ " : markers.before, -1);
  lines.forEach((line, index) => {
    if (index)
      append(row, { text: settings.layout.separator, role: "separator" }, { part: "separator" });
    const id = groups[start + index]!.providerId;
    for (const segment of line.segments) {
      append(row, segment, {
        part: segment.role === "separator" ? "bar" : partOf(segment),
        item: { kind: "provider", id },
      });
    }
  });
  if (!one) arrow(simulated ? ` +${Math.max(1, layout.hiddenAfter)} ›` : markers.after, 1);
  return {
    rows: [row],
    placement,
    width,
    start,
    statusProviders: groups.map((group) => group.providerId),
  };
}

export function studioCanvas(
  snapshot: QuotaSnapshot,
  draft: SurfaceSettings,
  studio: Studio,
  room: number,
  nowMs: number,
): Canvas {
  const { surface } = studio;
  // Reveal a supplementary search result for editing without changing the user's detail mode.
  const item = studio.target.item;
  const reveal =
    draft.words.detail === "summary" &&
    item?.kind === "row" &&
    snapshot.providers
      .find((provider) => provider.providerId === item.owner)
      ?.rows.some((row) => row.id === item.id && row.prominence === "supplementary");
  const settings: SurfaceSettings = reveal
    ? { ...draft, words: { ...draft.words, detail: "detailed" } }
    : draft;
  const sample = previewSnapshot(snapshot, studio.preview, settings.colors);
  const width = Math.max(1, room);
  if (surface === "statusLine") return statusCanvas(sample, settings, studio, width, nowMs);
  const groups = visibleGroups(sample, settings, surface, settings.words);
  const placement = placementOf(groups, snapshot);
  const slots = providerSlots(settings, surface, snapshot);
  const breaks = breaksBefore(slots, new Set(placement.providers));
  const view = { width, nowMs };
  const rows: CanvasRow[] = [];
  let lines: Line[];
  if (surface === "toast") lines = toastLines(toastInput(sample, settings, view));
  else {
    const panel = sidebarPanel(sample, settings, { ...view, open: surface === "sidebar" });
    rows.push({
      line: { id: "", segments: [{ text: panel.title, role: "title", bold: true }] },
      regions: [{ part: "title", start: 0, end: width }],
    });
    lines = panel.lines;
  }
  let owner = "";
  lines.forEach((line, index) => {
    const row: CanvasRow = { line: { id: line.id, segments: [] }, regions: [] };
    rows.push(row);
    if (!line.segments.length) {
      row.regions.push({ part: "gap", start: 0, end: width });
      return;
    }
    let item: Item | undefined;
    if (line.segments[0]?.role === "separator") {
      const slot = breaks.get(lines[index + 1]?.id ?? "");
      if (slot !== undefined) item = { kind: "divider", slot };
    } else if (placement.providers.includes(line.id)) {
      owner = line.id;
      item = { kind: "provider", id: owner };
    } else if (line.id !== "session") item = { kind: "row", id: line.id, owner };
    for (const segment of line.segments) {
      const part = line.id === "session" ? "session" : partOf(segment);
      append(row, segment, { part, item: part === "runsOut" ? undefined : item });
    }
  });
  return { rows, placement, width, start: 0, statusProviders: [] };
}

export function regionAt(row: CanvasRow | undefined, column: number): Region | undefined {
  return row?.regions.find((region) => column >= region.start && column < region.end);
}

export function regionId(region: Region): string {
  return region.item ? itemKey(region.item) : region.part + (region.step ?? "");
}
