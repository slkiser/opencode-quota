import type { RuneProps, RuneServices } from "./host-types.js";

export type SideWidths = { quota: number; other: number };
type Tab = keyof SideWidths;
type Mode = Tab | "compact";
export type SideState =
  | { state: "unseen" | "compact" }
  | { state: Tab; width: number }
  | { state: "resizing"; tab: Tab; from: number };

type Step = { held: SideState; widths: SideWidths; resize?: number };

// ResizeSide(0) asks Rune for its minimum. Compact is a transient override of
// the same pane and can reach the window slot before the panel's compact prop.
const MIN_SIDE = 320;
const RAIL = 52;

export function widthStep(
  held: SideState,
  widths: SideWidths,
  shows: Mode,
  measured: number,
  windowResized = false,
): Step {
  if (shows === "compact") return { held: { state: "compact" }, widths };
  const width = Math.round(measured);
  if (!Number.isFinite(width) || width <= RAIL) return { held, widths };

  const next = { state: shows, width };
  if (held.state === "resizing" && held.tab === shows) {
    // The host queues a resize. Duplicate frames precede its (possibly clamped)
    // result. Neither the old width nor that result is a hand resize.
    return { held: width === held.from ? held : next, widths };
  }
  if (held.state === shows) {
    if (held.width === width || windowResized) return { held: next, widths };
    return { held: next, widths: { ...widths, [shows]: width } };
  }

  if (shows === "quota" && (held.state === "other" || held.state === "unseen"))
    widths = { ...widths, other: width };
  if (shows === "other" && (held.state === "unseen" || !widths.other))
    return { held: next, widths: { ...widths, other: width } };

  const target = widths[shows];
  if (held.state !== "resizing" && (target ? width === target : width <= MIN_SIDE))
    return { held: next, widths };
  return { held: { state: "resizing", tab: shows, from: width }, widths, resize: target };
}

export function createSideWidth(plugin: string, layout: RuneServices["Layout"]) {
  // Rune persists chat width per session. Only the two tab preferences are
  // shared across this window, never a pending resize or a tab's placement.
  const sessions = new Map<string, SideState>();
  let widths: SideWidths = { quota: 0, other: 0 };
  let panel: { sessionID: string; mode: Mode } | undefined;
  let viewport: number | undefined;

  function observe(
    sessionID: string,
    mode: Mode | undefined,
    source: "panel" | "window" | "windowResize",
  ) {
    if (!layout.SideWidth || !layout.ResizeSide || !layout.StoredPanels || layout.Narrow()) return;
    // Subscribe even if the slot runs before Quota receives its pane placement.
    const width = layout.SideWidth();
    if (!mode) return;
    // PanelState includes visible split and bottom tabs. Stored tab keys alone
    // also include inactive tabs, which should not prevent Quota narrowing.
    if (
      mode !== "other" &&
      layout
        .StoredPanels(sessionID)
        .some((key) => key !== plugin + ":quota" && layout.PanelState(key, sessionID) === "visible")
    )
      mode = "other";
    const held = sessions.get(sessionID) ?? { state: "unseen" };
    // Only the window slot can distinguish a viewport change from a divider drag.
    // A panel render can come first, so leave same-tab measurements to that slot.
    if (source === "panel" && viewport !== undefined && held.state === mode) return;
    const step = widthStep(held, widths, mode, width, source === "windowResize");
    sessions.set(sessionID, step.held);
    widths = step.widths;
    if (step.resize !== undefined) layout.ResizeSide(step.resize);
  }

  return {
    panel(sessionID: string, props: RuneProps, compact: boolean) {
      if (!props.active || props.placement === "mobile" || !props.pane) return;
      const mode = props.pane !== "side" ? "other" : compact ? "compact" : "quota";
      panel = { sessionID, mode };
      observe(sessionID, mode, "panel");
    },
    window(sessionID: string, width?: number) {
      const source =
        viewport !== undefined && width !== undefined && width !== viewport
          ? "windowResize"
          : "window";
      viewport = width;
      const state = layout.PanelState("quota", sessionID);
      if (state === "visible") {
        observe(sessionID, panel?.sessionID === sessionID ? panel.mode : undefined, source);
        return true;
      }
      panel = undefined;
      // A selected tab is behind a closed pane. Wait for a real tab switch.
      if (state !== "selected" && sessions.has(sessionID)) observe(sessionID, "other", source);
      return false;
    },
  };
}
