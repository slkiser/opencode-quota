import type { GuiQuota } from "../client/gui-bridge.js";
import type { QuotaSnapshot } from "../core/types.js";
import { en } from "../gui/i18n.js";
import { surfaceSettings } from "../gui/surface-settings.js";
import {
  composerPillShows,
  currentModelPick,
  groupTone,
  pickedGroups,
  pickedText,
  type PickedGroup,
  statusStripShows,
} from "../gui/surfaces-model.js";
import type { SurfaceSettings } from "../settings/display.js";
import { createToasts } from "../tui/toasts.js";
import { listenForTurns } from "../tui/turn-events.js";
import { columnsOf, sliceColumns, truncateColumns } from "../view/columns.js";
import { toastSentences } from "../view/text.js";
import type { QuotaDialog } from "./dialog.js";
import type { RunePill, RuneProps, RuneServices, RuneContext } from "./host-types.js";
import { addPanel } from "./panel.js";
import { details } from "./rows.js";
import { targetServer, type Scope, type localEvents } from "./rpc-transport.js";
import type { SettingsState } from "./settings-state.js";
import type { createSideWidth } from "./side-width.js";
import { strip } from "./strip.js";

export type Screen = Scope & {
  key: string;
  version: string;
  settings: SurfaceSettings;
  savedSettings?: QuotaSnapshot["settings"];
  holdComposerPill?: boolean;
  preferences: SettingsState;
  dialog: QuotaDialog;
  page: number;
  paged(next: number): void;
  move(page: number): void;
  open(tab?: "limits" | "cost" | "tokens"): void;
  refresh(): void;
  testToast(description: string, seconds: number): void;
  activity: "idle" | "refreshing";
} & (
    | { state: "loading"; message: string; snapshot?: undefined; holdStrip?: boolean }
    | { state: "error"; message: string; snapshot?: QuotaSnapshot }
    | { state: "ready"; message?: undefined; snapshot: QuotaSnapshot }
  );

export type IndicatorSurface = "strip" | "composer";

export type Desktop = {
  ctx: RuneContext;
  layout: RuneServices["Layout"];
  current(props?: RuneProps): Screen | undefined;
  quotaSurface(props: RuneProps): Screen | undefined;
  indicators(props: RuneProps, surface: IndicatorSurface): Screen | undefined;
  holdTitlePill(): boolean;
};

// Keep a selected window and its complete number in the capsule. The title
// carries the full name, account, reset and forecast even for a long label.
function accountLabel(group: PickedGroup, groups: PickedGroup[]) {
  function candidates(account: string) {
    return [
      account,
      ...account
        .split(/[-_.@ ]+/u)
        .reverse()
        .map((part) => sliceColumns(part, 5)),
      Array.from(account).slice(-5).join(""),
    ].map((part) => truncateColumns(part, 5));
  }
  const siblings = groups.filter((g) => g.providerId === group.providerId && g.account);
  const taken = new Set(
    siblings.filter((g) => g.id !== group.id).flatMap((g) => candidates(g.account!)),
  );
  for (const label of candidates(group.account ?? "")) {
    if (label && !taken.has(label) && !/^#\d+$/u.test(label)) return label;
  }
  // Short titles bypass abbreviation. Reserve their literal account names before
  // assigning each sibling its ordinal among the remaining fallback labels.
  const reserved = new Set(siblings.map((g) => g.account));
  let number = 0;
  for (const sibling of siblings) {
    let label: string;
    do {
      number++;
      label = number <= 9999 ? "#" + number : number.toString(36).padStart(5, "0");
    } while (reserved.has(label));
    if (sibling.id === group.id) return label;
  }
  return "";
}

function pillLabel(group: PickedGroup, groups: PickedGroup[], composer = false) {
  const { row } = group;
  const name = composer ? truncateColumns(row?.name ?? "", 7) : (row?.name ?? "");
  const budget = Math.max(11, composer ? 26 - columnsOf(name) - columnsOf(row?.value ?? "") : 14);
  const title =
    group.account && group.title !== group.name && columnsOf(group.title) > budget
      ? truncateColumns(group.name, Math.max(3, budget - 8)) +
        " (" +
        accountLabel(group, groups) +
        ")"
      : truncateColumns(group.title, budget);
  if (row?.percent === undefined)
    return truncateColumns(
      pickedText({ ...group, title }, en["panel.notChecked"]),
      composer ? 26 : 18,
    );
  return pickedText(
    { ...group, title, row: { ...row, name, pace: undefined } },
    en["panel.notChecked"],
    composer,
  );
}

export function addSurfaces(desktop: Desktop, side: ReturnType<typeof createSideWidth>) {
  const { ctx, current, indicators, layout } = desktop;
  const open = () => current()?.open();
  function settings() {
    const dialog = ctx.GetService("Dialog");
    if (dialog.IsOpen("quota")) dialog.Close();
    layout.OpenSettings("quota");
  }
  const i18n = ctx.GetService("I18n");
  // DialogProps carries only data. The full-width bottom slot supplies the window
  // measurement even when the quota strip itself is hidden.
  let windowWidth: number | undefined;
  let resize = 0;
  let lastTitlePill: RunePill | undefined;
  function clearTitlePill() {
    lastTitlePill = undefined;
    return null;
  }
  const dialog = ctx.AddDialog({
    id: "quota",
    title: en["window.title"],
    size: "x-large",
    render(view) {
      const screen = current();
      if (!screen) return null;
      // Desktop clamps x-large to min(880, window width - 32). Until a slot
      // measurement arrives use a conservative single column.
      const width = windowWidth
        ? Math.max(160, Math.min(880, windowWidth - 32))
        : layout.Narrow()
          ? 320
          : 480;
      return view.Memo(
        "quota-status",
        screen.version + ":" + width + ":" + resize + ":" + screen.dialog.version(),
        () => screen.dialog.render(screen, width, i18n, settings),
      );
    },
  });
  const items = [
    addPanel(desktop, side),
    ctx.AddTitlebarItem({
      id: "quota",
      run: open,
      show() {
        const screen = current();
        // Rune may render the new route before RoutedChanged starts its watch.
        if (!screen) return desktop.holdTitlePill() ? (lastTitlePill ?? null) : null;
        if (screen.state === "error" || !screen.settings.collapsed.show) return clearTitlePill();
        // Reuse the rendered pill verbatim so route changes do not retrigger Rune's attention ring.
        if (screen.state === "loading") return lastTitlePill ?? null;
        const groups = pickedGroups(screen.snapshot, screen.settings, "collapsed", Date.now());
        if (!groups.length) return clearTitlePill();
        const text = groups
          .slice(0, 2)
          .map((group) => pillLabel(group, groups))
          .join(" · ");
        const label =
          groups.length > 2
            ? en["titlebar.more"]
                .replace("{{text}}", text)
                .replace("{{count}}", String(groups.length - 2))
            : text;
        const alert = groups.some((group) => group.error || group.row?.level === "low");
        const title = en["window.title"] + " · " + groups.map(details).join(" · ");
        lastTitlePill = { label, title, icon: alert ? "warning" : "window-analytics" };
        return lastTitlePill;
      },
    }),
    ctx.AddComposerPill({
      id: "quota",
      show(props) {
        const screen = indicators(props, "composer");
        if (!screen?.sessionID || !composerPillShows(screen.settings)) return null;
        if (screen.holdComposerPill)
          return {
            label: en["composer.loading"],
            title: en["window.loading"],
            icon: "status",
          };
        if (!screen.snapshot) return null;
        const group = currentModelPick(screen.snapshot, screen.settings, Date.now());
        return group
          ? {
              label: pillLabel(
                group,
                pickedGroups(screen.snapshot, screen.settings, "statusLine", Date.now()),
                true,
              ),
              title: details(group),
              icon: group.error || group.row?.level === "low" ? "warning" : "status",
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
        const width = props.width && props.width > 0 ? Math.floor(props.width) : undefined;
        if (windowWidth !== width) {
          windowWidth = width;
          // Rebuild even on a return to a cached width to restore the auto-page target.
          resize++;
          dialog.Refresh();
        }
        const screen = indicators(props, "strip");
        if (!screen) return null;
        // The slot still observes panel changes when the strip itself returns null.
        const panelOnScreen = !!screen.sessionID && side.window(screen.sessionID, width);
        if (!statusStripShows(screen.settings, { home: !screen.sessionID, panelOnScreen }))
          return null;
        return view.Memo("quota-strip", screen.version + ":" + resize, () =>
          strip(screen, view, width ?? 800),
        );
      },
    }),
    ctx.AddCommand({
      id: "settings",
      title: "Quota Settings",
      run: settings,
    }),
    ctx.AddCommand({ id: "usage", title: "Quota Usage", run: () => current()?.open("cost") }),
    ctx.AddCommand({ id: "quota", title: en["command.quota"], run: open }),
    ctx.AddCommand({
      id: "refresh",
      title: "Quota · " + en["window.refresh"],
      run: () => current()?.refresh(),
    }),
    dialog,
  ];
  return { items, clearTitlePill };
}

/** Turn listeners and visible toasts follow the route. The window remembers past announcements. */
export function createWindowToasts(ctx: RuneContext) {
  const toast = ctx.GetService("Toast");
  const sessions = ctx.GetService("Sessions");
  type Folder = { server?: string; directory?: string; latest?: QuotaSnapshot };
  type Route = {
    folder: Folder;
    scope: Scope;
    quota: GuiQuota;
    active(): boolean;
    preview: SettingsState["preview"];
  };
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
        // Let this turn finish on navigation even if its request is still pending.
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
    display(value?: QuotaSnapshot & { noticeFolder?: Folder }) {
      // A pending turn can outlive its route. Never apply another folder's settings.
      const folder = value?.noticeFolder;
      if (!folder) return surfaceSettings(value ?? snapshot(), route?.preview());
      if (
        targetServer(folder.server) !== targetServer(route?.scope.server) ||
        folder.directory !== route?.scope.directory
      )
        return surfaceSettings(folder.latest);
      return surfaceSettings(snapshot() ?? folder.latest, route?.preview());
    },
    terminalWidth: () => 66,
    isChildSession: () => !!sessions.Routed()?.parentId,
    allFailKey: () =>
      route ? targetServer(route.scope.server) + ":" + (route.scope.directory ?? "") : "",
    show({ title, message, variant, duration }, _lines, input) {
      if (!route) return;
      show(
        title ?? en["toast.title"],
        input ? toastSentences(input).join("\n") : message,
        duration,
        variant === "success" ? "success" : variant === "info" ? "default" : "error",
      );
    },
  });
  function show(
    title: string,
    description: string,
    duration: number,
    variant: "success" | "default" | "error",
  ) {
    const handle = toast.Show({
      title,
      description,
      actions: [
        {
          label: "Open quota",
          run() {
            if (pending.has(dismiss) && route?.active()) ctx.GetService("Dialog").Open("quota");
          },
        },
      ],
      duration: duration / 1000,
      variant,
    });
    // Desktop ignores duration and keeps error toasts until explicitly dismissed.
    const dismiss = () => {
      pending.delete(dismiss);
      clearTimeout(timer);
      handle.Dismiss();
    };
    const timer = setTimeout(dismiss, duration);
    pending.add(dismiss);
  }

  return {
    test(description: string, seconds: number) {
      show(en["toast.title"], description, seconds * 1000, "default");
    },
    notices(value: QuotaSnapshot) {
      if (!route) return;
      route.folder.latest = value;
      if (!value.resetNotices.length) return;
      const queued = { ...value, noticeFolder: route.folder };
      toasts.showResetNotices(queued);
    },
    watch(
      scope: Scope,
      quota: GuiQuota,
      listen: ReturnType<typeof localEvents>,
      active: () => boolean,
      preview: SettingsState["preview"],
    ) {
      route = {
        folder: { server: targetServer(scope.server), directory: scope.directory },
        scope,
        quota,
        active,
        preview,
      };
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
    clearActive() {
      toasts.cancel();
      for (const dismiss of pending) dismiss();
      pending.clear();
    },
  };
}
