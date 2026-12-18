import { en } from "../gui/i18n.js";
import {
  displayOf,
  limitCards,
  sessionStrip,
  type GuiDisplay,
  type LimitCard,
} from "../gui/limits-model.js";
import type { SurfaceSettings } from "../settings/display.js";
import { percentText } from "../view/format.js";
import type { RuneNode, RuneServices, RuneView } from "./host-types.js";
import { grid, quotaRow } from "./rows.js";
import type { Screen } from "./surfaces.js";
import { body, ink, ui } from "./theme.js";

const raised = { border: "border-weak", borderWidth: 1, radius: 12, fill: "surface-1", px: 14 };

function legend(display: GuiDisplay, settings: SurfaceSettings) {
  const { colors, words } = display;
  const limit = (left: number) =>
    en[words.percent === "used" ? "legend.above" : "legend.below"].replace(
      "{{percent}}",
      percentText(words, left, true),
    );
  const pace = colors.levelBy === "pace";
  const warning = en[pace ? "legend.warningPace" : "legend.warning"];
  const low = en[pace ? "legend.lowPace" : "legend.low"];
  return ui.row({ w: "full", wrap: true, gap: 12 }, [
    ui.text("● " + en["legend.good"], { ...body, color: ink(settings, "good") }),
    ui.text("▲ " + warning.replace("{{limit}}", limit(colors.warningBelow)), {
      ...body,
      color: ink(settings, "warning"),
    }),
    ui.text("■ " + low.replace("{{limit}}", limit(colors.lowBelow)), {
      ...body,
      color: ink(settings, "low"),
    }),
    ...(display.evenUse && settings.layout.bar !== "none"
      ? [ui.text("┃ " + en["legend.evenUse"], { ...body, color: ink(settings, "label") })]
      : []),
  ]);
}

function cardView(
  card: LimitCard,
  settings: SurfaceSettings,
  width: number,
  i18n: RuneServices["I18n"],
) {
  const inner = width - 2 * raised.px;
  const heading = [
    ui.text(card.name, { size: 14, weight: "semibold", color: ink(settings, "provider") }),
  ];
  if (card.account)
    heading.push(
      ui.row({ px: 7, py: 1, radius: 10, fill: "surface-2", maxW: inner, help: card.account }, [
        ui.text(card.account, {
          size: 11,
          truncate: true,
          noWrap: true,
          shrink: true,
          color: ink(settings, "account"),
        }),
      ]),
    );
  if (card.checked) heading.push(ui.text(card.checked, { size: 11.5, color: "text-weak" }));
  if (card.current)
    heading.push(
      ui.row({ px: 7, py: 1, radius: 10, fill: "status-info-bg", help: en["limits.current"] }, [
        ui.text("Current", { size: 11, weight: "medium", color: "text-interactive" }),
      ]),
    );
  const nodes = [ui.row({ align: "center", wrap: true, gap: 6 }, heading)];
  if (card.error)
    nodes.push(ui.text(card.error, { ...body, wrap: true, color: ink(settings, "error") }));
  const sizes = grid(card.rows, inner, true);
  for (const [index, row] of card.rows.entries()) {
    if (index) nodes.push(ui.box({ w: "full", h: 1, fill: "border-weak" }));
    const when =
      row.resetsAtMs !== undefined && row.reset
        ? en["limits.resetsIn"].replace("{{time}}", row.reset) +
          " · " +
          i18n.Date(row.resetsAtMs, "monthDayTime")
        : undefined;
    nodes.push(quotaRow(settings, row, sizes, when));
  }
  return ui.col({ ...raised, w: width, pt: 12, pb: 8, gap: 12, shrink: true, minW: 0 }, nodes);
}

export function limits(screen: Screen, view: RuneView, width: number, i18n: RuneServices["I18n"]) {
  const { snapshot, settings } = screen;
  const header = ui.row({ w: "full", align: "center", justify: "between" }, [
    ui.text(en["view.limits"], { size: 18, weight: "semibold", color: ink(settings, "title") }),
    ui.button({
      text: "Refresh",
      size: "small",
      variant: "neutral",
      loading: screen.activity === "refreshing",
      onPress: view.Handler(screen.refresh),
    }),
  ]);
  const content: RuneNode[] = [];
  if (screen.message)
    content.push(
      ui.text(screen.message, {
        color: screen.state === "error" ? ink(settings, "error") : "text-weak",
      }),
    );
  if (snapshot) {
    const display = displayOf(snapshot, screen.preferences.draft()?.saved() ? settings : undefined);
    const totals = sessionStrip(snapshot, display.words);
    if (totals)
      content.push(
        ui.row({ ...raised, w: "full", py: 8, gap: 16, wrap: true }, [
          ui.text(en[totals.tree ? "limits.sessionTree" : "limits.session"], {
            ...body,
            color: "text-weak",
          }),
          ...(["input", "cached", "output"] as const).map((key) =>
            ui.text(en[`limits.${key}`] + " " + totals[key], { ...body, weight: "medium" }),
          ),
        ]),
      );
    const cards = limitCards(snapshot, display, Date.now());
    if (!cards.length) content.push(ui.text(en["limits.none"], { color: "text-weak" }));
    const room = width - 32;
    const columns = room >= 2 * 380 + 12 && cards.length > 1 ? 2 : 1;
    const cardWidth = Math.floor((room - (columns - 1) * 12) / columns);
    for (let index = 0; index < cards.length; index += columns) {
      content.push(
        ui.row(
          { w: "full", gap: 12, align: "start" },
          cards
            .slice(index, index + columns)
            .map((card) => cardView(card, settings, cardWidth, i18n)),
        ),
      );
    }
    if (cards.length) content.push(legend(display, settings));
  }
  return ui.col({ w: "full", h: "full", gap: 12, pad: 16 }, [
    header,
    ui.col({ w: "full", grow: 1, shrink: true, minH: 0, scrollY: true, gap: 12 }, content),
  ]);
}
