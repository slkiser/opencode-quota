import type { RuneProps, RuneServices } from "./host-types.js";

export type SideWidths = { quota: number; other: number };
type Tab = keyof SideWidths;
type Mode = Tab | "compact";
export type SideState =
  | { state: "unseen" | "hidden" | "compact" | "expanding" }
  | { state: Tab; width: number }
  | { state: "resizing"; tab: Tab; from: number };

type Step = { held: SideState; widths: SideWidths; resize?: number };
type Session = { held: SideState; panel?: RuneProps["pane"] | "compact"; viewport?: number };

// ResizeSide(0) asks Rune for its minimum. Compact is a transient override of
// the same pane and can reach the window slot before the panel's compact prop.
const MIN_SIDE = 320;
const RAIL = 52;
const DEFAULT_NAVIGATION = 240;

export function widthStep(
  held: SideState,
  widths: SideWidths,
  shows: Mode,
  measured: number,
  event: "measure" | "viewport" | "settled" = "measure",
): Step {
  if (shows === "compact")
    return { held: held.state === "expanding" ? held : { state: "compact" }, widths };
  const width = Math.round(measured);
  if (!Number.isFinite(width) || width <= RAIL) return { held, widths };

  const next = { state: shows, width };
  if (held.state === "resizing" && held.tab === shows) {
    // An unchanged width can be either a duplicate frame or a clamped result.
    return { held: width === held.from && event !== "settled" ? held : next, widths };
  }
  if (held.state === "compact" && shows === "quota") {
    // A native divider drag promotes the rail at the minimum. Only an explicit
    // Expand click enters "expanding" and asks for the previous width.
    return { held: next, widths: { ...widths, quota: width } };
  }
  if (held.state === shows) {
    // Rune exposes no left-navigation state. A default dock toggle changes
    // SideWidth by exactly 240 points without changing the window's width.
    const delta = Math.abs(held.width - width);
    if (!delta || event === "viewport" || delta === DEFAULT_NAVIGATION)
      return { held: next, widths };
    return { held: next, widths: { ...widths, [shows]: width } };
  }

  if (held.state === "unseen") widths = { ...widths, other: width };
  if (shows === "other" && !widths.other)
    return { held: next, widths: { ...widths, other: width } };

  const target = widths[shows];
  if (target ? width === target : width <= MIN_SIDE) return { held: next, widths };
  return { held: { state: "resizing", tab: shows, from: width }, widths, resize: target };
}

export function createSideWidth(plugin: string, layout: RuneServices["Layout"]) {
  // Rune can return to a cached panel without rendering it or calling onFocus.
  const sessions = new Map<string, Session>();
  let widths: SideWidths = { quota: 0, other: 0 };
  let pending: { session: Session; timer: ReturnType<typeof setTimeout> } | undefined;

  function cancel() {
    if (!pending) return;
    clearTimeout(pending.timer);
    pending.session.held = { state: "hidden" };
    pending = undefined;
  }

  function mode(sessionID: string, session: Session, visible: boolean): Mode | undefined {
    if (layout.Narrow() || layout.RegionOpen?.(sessionID) === false) return;
    if (visible && session.panel === "compact") return "compact";
    if (visible && session.panel === "split") return "other";
    // Rune reports visibility across all docks, but only gives us our own
    // placement. Conservatively give a visible sibling room when expanded.
    const sibling = layout
      .StoredPanels?.(sessionID)
      .some((key) => key !== plugin + ":quota" && layout.PanelState(key, sessionID) === "visible");
    if (sibling) return "other";
    if (visible && session.panel === "side") return "quota";
  }

  function schedule(sessionID: string, session: Session, tab: Tab, target: number) {
    // ResizeSide only queues a request. A timer wakes the VM poll that drains
    // that queue, even when a tab change leaves the window otherwise idle.
    const timer = setTimeout(() => {
      if (mode(sessionID, session, layout.PanelState("quota", sessionID) === "visible") !== tab) {
        cancel();
        return;
      }
      layout.ResizeSide?.(target);
      // A no-op resize generates no dependency change. Sample once on the next
      // poll so the next divider drag cannot be mistaken for our response.
      const settle = setTimeout(() => {
        pending = undefined;
        const width = layout.SideWidth?.() ?? 0;
        session.held =
          Number.isFinite(width) && width > RAIL
            ? widthStep(session.held, widths, tab, width, "settled").held
            : { state: "hidden" };
      }, 1);
      pending = { session, timer: settle };
    }, 0);
    pending = { session, timer };
  }

  function observe(
    sessionID: string,
    session: Session,
    visible: boolean,
    source: "panel" | "window" | "viewport",
  ) {
    if (!layout.SideWidth || !layout.ResizeSide || !layout.StoredPanels) return;
    const shows = mode(sessionID, session, visible);
    if (!shows) {
      cancel();
      if (session.held.state !== "unseen") session.held = { state: "hidden" };
      return;
    }
    const width = layout.SideWidth();
    // A panel render can precede the slot's viewport measurement.
    if (source === "panel" && session.viewport !== undefined && session.held.state === shows)
      return;
    const step = widthStep(
      session.held,
      widths,
      shows,
      width,
      source === "viewport" ? "viewport" : "measure",
    );
    if (step.held === session.held) return;
    cancel();
    session.held = step.held;
    widths = step.widths;
    if (step.resize !== undefined && step.held.state === "resizing")
      schedule(sessionID, session, step.held.tab, step.resize);
  }

  return {
    cancel,
    toggle(sessionID: string, compact: boolean) {
      const session = sessions.get(sessionID);
      if (!session || session.panel === "bottom" || session.panel === "split") return;
      cancel();
      session.held = { state: compact ? "compact" : "expanding" };
      session.panel = "compact";
    },
    panel(sessionID: string, props: RuneProps, compact: boolean) {
      if (!props.active || props.placement === "mobile" || !props.pane) return;
      const session: Session = sessions.get(sessionID) ?? { held: { state: "unseen" } };
      session.panel = props.pane === "side" && compact ? "compact" : props.pane;
      sessions.set(sessionID, session);
      observe(sessionID, session, true, "panel");
    },
    window(sessionID: string, width?: number) {
      const visible = layout.PanelState("quota", sessionID) === "visible";
      const session = sessions.get(sessionID);
      if (!session?.panel) {
        // The window slot can supply the first viewport before panel placement.
        if (visible) {
          layout.SideWidth?.();
          sessions.set(sessionID, { held: { state: "unseen" }, viewport: width });
        }
        return visible;
      }
      const resized =
        session.viewport !== undefined && width !== undefined && width !== session.viewport;
      session.viewport = width;
      observe(sessionID, session, visible, resized ? "viewport" : "window");
      return visible;
    },
  };
}
