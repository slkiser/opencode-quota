import { en } from "../gui/i18n.js";
import {
  pickedGroups,
  stripLayout,
  type PickedGroup,
  type StripDetail,
} from "../gui/surfaces-model.js";
import type { SurfaceSettings } from "../settings/display.js";
import { joinsPercent, retainedStatusBalance } from "../view/row-facts.js";
import type { ColorRole } from "../view/text.js";
import type { RuneNode, RuneView } from "./host-types.js";
import { COLUMN, details, points, track, trackWidth } from "./rows.js";
import type { Screen } from "./surfaces.js";
import { body, ink, ui } from "./theme.js";

const GAP = 6;
type Field = { role: ColorRole; text: string; joined?: boolean } | { role: "bar"; width: number };

// Measure and paint from the same field list. The status line's configured width
// and fixed bar caps are in columns. The slot and its pager are in points.
function item(settings: SurfaceSettings, group: PickedGroup, detail: StripDetail, one: boolean) {
  const { row, error, unchecked } = group;
  const fields: Field[] = [{ role: "statusName", text: group.title }];
  const reset = detail === "full" || detail === "reset";
  if (row?.percent === undefined) {
    const text =
      retainedStatusBalance(row, error) ??
      error ??
      (unchecked ? en["panel.notChecked"] : row?.value);
    if (text) fields.push({ role: error ? "error" : "value", text });
  } else {
    if (one) fields.push({ role: "label", text: row.name });
    if ((detail === "full" || detail === "bar") && settings.layout.bar !== "none") {
      fields.push({ role: "bar", width: trackWidth(settings, one ? 80 : 40) });
    }
    fields.push({ role: "percent", text: row.value });
    if (error) fields.push({ role: "error", text: reset ? error : "⚠" });
    else if (reset && row.reset)
      fields.push({ role: "reset", text: row.reset, joined: joinsPercent(row.reset) });
    if (row.pace) fields.push({ role: "warning", text: "(" + row.pace.words + ")" });
  }
  const width = fields.reduce(
    (total, field) =>
      total +
      GAP +
      (field.role === "bar" ? field.width : points(field.text) - (field.joined ? GAP : 0)),
    -GAP,
  );
  return { fields, width };
}

type StripEditing = {
  overflow: boolean;
  select(group: PickedGroup): void;
};

export function strip(screen: Screen, view: RuneView, width: number, edit?: StripEditing) {
  const { snapshot, settings } = screen;
  if (!snapshot) {
    if (screen.state === "loading" && !screen.holdStrip) return null;
    return ui.row(
      { w: "full", h: 26, px: 12, gap: GAP, justify: "end", align: "center", clip: true },
      [
        ui.text(screen.message, {
          ...body,
          noWrap: true,
          minW: 0,
          shrink: true,
          truncate: true,
          color: ink(settings, screen.state === "error" ? "error" : "label"),
        }),
      ],
    );
  }
  const { detail, width: limit } = settings.statusLine;
  const one = detail === "one";
  const all = pickedGroups(
    snapshot,
    settings,
    "statusLine",
    Date.now(),
    one ? { percent: "words" } : {},
  );
  const groups = one ? all.slice(0, 1) : all;
  if (!groups.length) return null;
  const room = Math.max(1, Math.min(width - 24, limit ? limit * COLUMN : width));
  const separator = settings.layout.separator;
  const previous = 18;
  const overflow = edit?.overflow;
  const next = points("+" + groups.length + " ›") + GAP;
  const widths = (level: StripDetail) =>
    groups.map((group) => item(settings, group, level, one).width);
  const page = stripLayout({
    widths: {
      full: widths("full"),
      bar: widths("bar"),
      reset: widths("reset"),
      numbers: widths("numbers"),
    },
    room: overflow ? Math.max(1, room - previous - next) : room,
    separator: separator ? points(separator) + 2 * GAP : GAP,
    previous,
    next,
    start: one ? 0 : screen.page,
    detail: detail === "one" ? "full" : detail,
  });
  const end = page.start + page.count;
  if (!edit) screen.paged(page.hiddenAfter ? end : 0);
  const children: RuneNode[] = [];
  const arrow = (text: string, label: string, to: number, w: number) =>
    ui.row(
      {
        label,
        w: w - GAP,
        onPress: view.Handler(() => screen.move(to)),
      },
      [ui.text(text, { ...body, noWrap: true, color: ink(settings, "arrows") })],
    );
  if (page.start || overflow)
    children.push(arrow("‹", en["strip.previous"], Math.max(0, page.start - 1), previous));
  const available =
    room - (page.start || overflow ? previous : 0) - (page.hiddenAfter || overflow ? next : 0);
  for (const group of groups.slice(page.start, end)) {
    if (group !== groups[page.start] && separator)
      children.push(
        ui.text(separator, { ...body, noWrap: true, color: ink(settings, "separator") }),
      );
    let shown = item(settings, group, page.detail, one);
    // Even the first provider can be wider than the slot. Drop optional details
    // before allowing its name to shrink. Never split a provider across pages.
    if (shown.width > available && page.detail === "full")
      shown = item(settings, group, "bar", one);
    if (shown.width > available) shown = item(settings, group, "numbers", one);
    const fields: RuneNode[] = [];
    for (const field of shown.fields) {
      if (field.role === "bar") {
        const bar = group.row && track(settings, group.row, field.width);
        if (bar) fields.push(bar);
        continue;
      }
      const shrink = field.role !== "percent" && field.role !== "reset";
      const node = ui.text(field.text, {
        ...body,
        noWrap: true,
        color: ink(settings, field.role, group.row),
        ...(shrink ? { minW: 0, shrink: true, truncate: true } : {}),
      });
      const number = field.joined && fields.pop();
      fields.push(number ? ui.row({}, [number, node]) : node);
    }
    const help = details(group);
    children.push(
      ui.row(
        {
          gap: GAP,
          minW: 0,
          shrink: true,
          maxW: Math.max(1, available),
          align: "center",
          label: help,
          help,
          ...(edit ? { key: "pill." + group.id } : {}),
          onPress: view.Handler(() => (edit ? edit.select(group) : screen.open())),
        },
        fields,
      ),
    );
  }
  if (page.hiddenAfter || overflow)
    children.push(
      arrow(
        "+" + (page.hiddenAfter || 1) + " ›",
        en["strip.next"],
        page.hiddenAfter ? end : 0,
        next,
      ),
    );
  return ui.row(
    { w: "full", h: 26, px: 12, gap: GAP, justify: "end", align: "center", clip: true },
    children,
  );
}
