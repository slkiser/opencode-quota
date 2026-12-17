import { en } from "../gui/i18n.js";
import { panelView, pickedGroups, pickedText, type SurfaceRow } from "../gui/surfaces-model.js";
import type { SurfaceSettings } from "../settings/display.js";
import { barSegments, sidebarTitle, withPaceLevel } from "../view/text.js";
import type { Desktop, Screen } from "./surfaces.js";
import { ink, spans, ui } from "./theme.js";

export function rowView(settings: SurfaceSettings, row: SurfaceRow) {
  const children = [
    ui.row({ w: "full", gap: 6, align: "center" }, [
      ui.text(row.name, { grow: 1, shrink: true, color: ink(settings, "label", row), size: 12 }),
      ui.text(row.value, {
        color: ink(settings, row.percent === undefined ? "value" : "percent", row),
        weight: "semibold",
        size: 12,
        shrink: true,
      }),
      ...(row.reset ? [ui.text(row.reset, { size: 12, color: ink(settings, "reset", row) })] : []),
    ]),
  ];
  if (row.percent !== undefined && settings.layout.bar !== "none") {
    const width = settings.layout.barWidth === "fill" ? 16 : settings.layout.barWidth;
    const bar = barSegments(settings.layout.bar, row.percent, width, row.evenLeft, settings.words);
    children.push(ui.row({ clip: true }, spans(settings, withPaceLevel(bar, row.paceLevel))));
  }
  if (row.pace)
    children.push(
      ui.text(row.pace.words, {
        size: 12,
        color: ink(settings, row.pace.fast ? "warning" : "reset", row),
      }),
    );
  return ui.col({ gap: 2, w: "full" }, children);
}

function expanded(screen: Screen) {
  const { snapshot, settings } = screen;
  if (!snapshot) return [];
  const panel = panelView(snapshot, settings, Date.now());
  const nodes = panel.groups.map((group) => {
    const parts = [
      ui.text(group.name, { size: 14, weight: "semibold", color: ink(settings, "provider") }),
    ];
    if (group.account)
      parts.push(ui.text(group.account, { size: 12, color: ink(settings, "account") }));
    if (group.error || group.unchecked)
      parts.push(
        ui.text(group.error ?? en["panel.notChecked"], {
          size: 12,
          color: ink(settings, group.error ? "error" : "reset"),
        }),
      );
    return ui.col({ gap: 6, w: "full" }, [
      ...parts,
      ...group.rows.map((row) => rowView(settings, row)),
    ]);
  });
  if (!nodes.length) nodes.push(ui.text(en["limits.none"], { color: "text-weak" }));
  if (panel.session) nodes.push(ui.text(panel.session, { size: 12, mono: true }));
  if (panel.lowCache)
    nodes.push(ui.text(panel.lowCache, { size: 12, color: ink(settings, "warning") }));
  return nodes;
}

export function addPanel(desktop: Desktop) {
  const { ctx, layout, current } = desktop;
  return ctx.AddPanel({
    id: "quota",
    title: en["panel.tab"],
    icon: "window-analytics",
    enabled: (sessionId) => current({ sessionId })?.settings.sidebar.show === true,
    render(view, props) {
      const screen = current(props);
      if (!screen?.sessionID || !screen.settings.sidebar.show) return null;
      const { snapshot, settings } = screen;
      const mode = props.compact ? "compact" : "expanded";
      return view.Memo("quota-panel", screen.version + mode, () => {
        const toggle = view.Handler(() => {
          if (current(props)?.key === screen.key)
            layout.SetPanelCompact("quota", mode !== "compact");
        });
        if (mode === "compact") {
          const groups =
            snapshot && settings.collapsed.show
              ? pickedGroups(snapshot, settings, "collapsed", Date.now())
              : [];
          return ui.col({ gap: 6, pad: 4, scrollY: true, h: "full" }, [
            ui.button({ text: "›", size: "small", variant: "ghost", onPress: toggle }),
            ...groups.map((group) =>
              ui.text(pickedText(group, en["panel.notChecked"]), {
                size: 11,
                wrap: true,
                color: ink(settings, group.error ? "error" : "percent", group.row),
              }),
            ),
            ...(screen.message ? [ui.text(screen.message, { size: 11 })] : []),
          ]);
        }
        return ui.col(
          {
            gap: 8 + 6 * settings.layout.providerGap,
            pad: 12,
            h: "full",
            w: "full",
            scrollY: true,
          },
          [
            ui.row({ align: "center", gap: 6 }, [
              ui.button({
                text: sidebarTitle(settings.words),
                size: "small",
                variant: "ghost",
                onPress: toggle,
              }),
              ui.button({
                text: en["view.limits"],
                size: "small",
                onPress: view.Handler(screen.open),
              }),
            ]),
            ...(screen.message ? [ui.text(screen.message, { color: "text-weak" })] : []),
            ...expanded(screen),
          ],
        );
      });
    },
  });
}
