import type { GuiQuota } from "../client/gui-bridge.js";
import type { QuotaSnapshot } from "../core/types.js";
import { en } from "../gui/i18n.js";
import { displayOf, limitCards } from "../gui/limits-model.js";
import { surfaceSettings } from "../gui/surface-settings.js";
import {
  composerPillShows,
  currentModelPick,
  groupTone,
  pickedGroups,
  pickedText,
  statusStripShows,
} from "../gui/surfaces-model.js";
import type { SurfaceSettings } from "../settings/display.js";
import { createToasts } from "../tui/toasts.js";
import { listenForTurns } from "../tui/turn-events.js";
import {
  bigStatusLine,
  statusLayout,
  statusLineInput,
  statusMarkers,
  toastSentences,
} from "../view/text.js";
import type { RuneNode, RuneView, RuneProps, RuneServices, RuneContext } from "./host-types.js";
import { addPanel, rowView } from "./panel.js";
import type { Scope, localEvents } from "./rpc-transport.js";
import { ink, spans, ui } from "./theme.js";

export type Screen = Scope & {
  key: string;
  version: string;
  settings: SurfaceSettings;
  page: number;
  paged(next: number): void;
  move(page: number): void;
  open(): void;
  refresh(): void;
  activity: "idle" | "refreshing";
} & (
    | { state: "loading"; message: string; snapshot?: undefined }
    | { state: "error"; message: string; snapshot?: QuotaSnapshot }
    | { state: "ready"; message?: undefined; snapshot: QuotaSnapshot }
  );

export type Desktop = {
  ctx: RuneContext;
  layout: RuneServices["Layout"];
  current(props?: RuneProps): Screen | undefined;
};

function strip(screen: Screen, view: RuneView, width: number) {
  const { snapshot, settings } = screen;
  if (!snapshot) return null;
  const input = statusLineInput(snapshot, settings, Date.now());
  const { detail, width: limit } = settings.statusLine;
  const room = Math.max(1, Math.floor((width - 24) / 8));
  const available = limit ? Math.min(limit, room) : room;
  const children: RuneNode[] = [];
  if (detail === "one") {
    const line = bigStatusLine(input, available);
    if (!line) return null;
    children.push(...spans(settings, line.segments));
  } else {
    const page = statusLayout(input, available, screen.page, detail);
    const { before, after } = statusMarkers(page);
    screen.paged(page.hiddenAfter ? page.start + Math.max(1, page.shown.length) : 0);
    const arrow = (text: string, to: number) =>
      ui.row({ onPress: view.Handler(() => screen.move(to)) }, [
        ui.text(text, { color: ink(settings, "arrows"), size: 12, mono: true }),
      ]);
    if (before) children.push(arrow(before, page.start - 1));
    const content: RuneNode[] = [];
    for (const line of page.shown) {
      if (content.length)
        content.push(
          ui.text(settings.layout.separator, {
            size: 12,
            mono: true,
            color: ink(settings, "separator"),
          }),
        );
      content.push(...spans(settings, line.segments));
    }
    if (content.length)
      children.push(
        ui.row({ clip: true, shrink: true, onPress: view.Handler(screen.open) }, content),
      );
    if (after) children.push(arrow(after, page.start + Math.max(1, page.shown.length)));
  }
  return children.length
    ? ui.row(
        {
          w: "full",
          px: 12,
          py: 4,
          align: "center",
          clip: true,
          ...(detail === "one" ? { onPress: view.Handler(screen.open) } : {}),
        },
        children,
      )
    : null;
}

export function addSurfaces(desktop: Desktop) {
  const { ctx, current, layout } = desktop;
  const open = () => current()?.open();
  return [
    addPanel(desktop),
    ctx.AddTitlebarItem({
      id: "quota",
      run: open,
      show() {
        const screen = current();
        if (!screen?.snapshot || !screen.settings.collapsed.show) return null;
        const groups = pickedGroups(screen.snapshot, screen.settings, "collapsed", Date.now());
        if (!groups.length) return null;
        const text = groups
          .slice(0, 2)
          .map((group) => pickedText(group, en["panel.notChecked"]))
          .join(" · ");
        const label =
          groups.length > 2
            ? en["titlebar.more"]
                .replace("{{text}}", text)
                .replace("{{count}}", String(groups.length - 2))
            : text;
        const alert = groups.some((group) => group.error || group.row?.level === "low");
        return { label, title: en["window.title"], icon: alert ? "warning" : "window-analytics" };
      },
    }),
    ctx.AddComposerPill({
      id: "quota",
      show(props) {
        const screen = current(props);
        if (!screen?.sessionID || !screen.snapshot || !composerPillShows(screen.settings))
          return null;
        const group = currentModelPick(screen.snapshot, screen.settings, Date.now());
        return group
          ? {
              label: pickedText(group, en["panel.notChecked"], true),
              icon: "status",
              tone: groupTone(group),
            }
          : null;
      },
      run: (props) => current(props)?.open(),
    }),
    ctx.AddSlot({
      id: "quota",
      at: "window.bottom",
      render(view, props) {
        const screen = current(props);
        if (!screen) return null;
        const panelOnScreen =
          !!screen.sessionID && layout.PanelState("quota", screen.sessionID) === "visible";
        if (!statusStripShows(screen.settings, { home: !screen.sessionID, panelOnScreen }))
          return null;
        return view.Memo("quota-strip", screen.version + ":" + props.width, () =>
          strip(screen, view, props.width ?? 800),
        );
      },
    }),
    ctx.AddCommand({ id: "quota", title: en["command.quota"], run: open }),
    ctx.AddCommand({
      id: "refresh",
      title: "Quota · " + en["window.refresh"],
      run: () => current()?.refresh(),
    }),
    ctx.AddDialog({
      id: "quota",
      title: en["window.title"],
      render(view) {
        const screen = current();
        if (!screen) return null;
        return view.Memo("quota-status", screen.version, () => {
          const { snapshot, settings } = screen;
          const nodes = [
            ui.button({
              text: en["window.refresh"],
              variant: "primary",
              loading: screen.activity === "refreshing",
              onPress: view.Handler(screen.refresh),
            }),
          ];
          if (screen.message)
            nodes.push(
              ui.text(screen.message, {
                color: screen.state === "error" ? "status-danger-strong" : "text-weak",
              }),
            );
          if (snapshot) {
            const cards = limitCards(snapshot, displayOf(snapshot), Date.now());
            if (!cards.length) nodes.push(ui.text(en["limits.none"], { color: "text-weak" }));
            for (const card of cards) {
              nodes.push(
                ui.text([card.name, card.account, card.checked].filter(Boolean).join(" · "), {
                  weight: "semibold",
                }),
              );
              if (card.error) nodes.push(ui.text(card.error, { color: ink(settings, "error") }));
              nodes.push(...card.rows.map((row) => rowView(settings, row)));
            }
          }
          return ui.col({ w: "full", gap: 12, pad: 16 }, nodes);
        });
      },
    }),
  ];
}

/** Turn listeners follow the route. Visible toasts and reset history belong to the local connection. */
export function createWindowToasts(ctx: RuneContext) {
  const toast = ctx.GetService("Toast");
  const sessions = ctx.GetService("Sessions");
  type Route = { scope: Scope; quota: GuiQuota; active(): boolean };
  let route: Route | undefined;
  const snapshot = () => route?.quota.snapshot(route.scope.directory, route.scope.sessionID);
  const pending = new Set<() => void>();
  const waiting = new Set<() => void>();
  const toasts = createToasts({
    quota: {
      snapshot,
      async refresh(reason, id) {
        const started = route;
        if (!started || !started.active() || id !== started.scope.sessionID) return;
        const { scope, quota } = started;
        // Release queued reset notices on navigation even if the old request is still pending.
        let release!: () => void;
        const detached = new Promise<void>((resolve) => {
          release = resolve;
        });
        waiting.add(release);
        try {
          await Promise.race([quota.refresh(scope.directory, id, reason), detached]);
          if (started === route && started.active() && !quota.failure(scope.directory))
            return snapshot();
        } finally {
          waiting.delete(release);
        }
      },
    },
    display: (value) => surfaceSettings(value ?? snapshot()),
    terminalWidth: () => 66,
    isChildSession: () => !!sessions.Routed()?.parentId,
    allFailKey: () => route?.scope.directory ?? "",
    show({ title, message, variant, duration }, _lines, input) {
      if (!route) return;
      const handle = toast.Show({
        title: title ?? en["toast.title"],
        description: input ? toastSentences(input).join("\n") : message,
        actions: [
          {
            label: "Open quota",
            run() {
              if (pending.has(dismiss) && route?.active()) ctx.GetService("Dialog").Open("quota");
            },
          },
        ],
        duration: duration / 1000,
        variant: variant === "success" ? "success" : variant === "info" ? "default" : "error",
      });
      // Desktop ignores duration and keeps error toasts until explicitly dismissed.
      const dismiss = () => {
        pending.delete(dismiss);
        clearTimeout(timer);
        handle.Dismiss();
      };
      const timer = setTimeout(dismiss, duration);
      pending.add(dismiss);
    },
  });

  return {
    notices: toasts.showResetNotices,
    watch(
      scope: Scope,
      quota: GuiQuota,
      listen: ReturnType<typeof localEvents>,
      active: () => boolean,
    ) {
      route = { scope, quota, active };
      const { directory } = scope;
      const stop = listenForTurns(
        (type, handler) =>
          listen(type, scope, (data) => {
            if (active()) handler({ data, location: { directory } });
          }),
        {
          afterTurn: (trigger, id) => {
            void toasts.afterTurn(trigger, id);
          },
          stepEnded: (id) => {
            void quota.refresh(directory, id, "turn");
          },
        },
      );
      return () => {
        route = undefined;
        stop();
        for (const release of waiting) release();
        waiting.clear();
      };
    },
    dispose() {
      toasts.cancel();
      for (const dismiss of pending) dismiss();
      pending.clear();
    },
  };
}
