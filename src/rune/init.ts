import { createGuiQuota } from "../client/gui-bridge.js";
import { en } from "../gui/i18n.js";
import { surfaceSettings } from "../gui/surface-settings.js";
import { createHostSignalFactory } from "../lib/signal.js";
import { createEditors } from "./controls.js";
import { createDialog } from "./dialog.js";
import type { RuneSession, RuneContribution, RuneProps, RuneContext } from "./host-types.js";
import { localClient, localEvents, type Scope } from "./rpc-transport.js";
import { createSettingsPageState } from "./settings-state.js";
import { registerSettings } from "./settings.js";
import { createSideWidth } from "./side-width.js";
import { addSurfaces, type Screen, createWindowToasts } from "./surfaces.js";

const plugin: {
  defineWindow(setup: (ctx: RuneContext) => void): object;
} = require("@opencode/plugin");

// Window slots expose the raw server key, while services normally call it "local".
function isLocal(key: string | null | undefined) {
  return key == null || key === "local" || key === "sidecar";
}

function routeKey(session: RuneSession | null) {
  return session ? JSON.stringify([session.serverId, session.directory, session.id]) : "home";
}

type WindowState =
  | { state: "offline" | "disposed" }
  | {
      state: "watching";
      key: string;
      toasts: ReturnType<typeof createWindowToasts>;
      read(): Screen;
      stop(): void;
    };

export default plugin.defineWindow((ctx) => {
  const server = ctx.GetService("Server");
  const sessions = ctx.GetService("Sessions");
  const servers = ctx.GetService("Servers");
  const layout = ctx.GetService("Layout");
  const side = createSideWidth(ctx.id, layout);
  const theme = ctx.GetService("Theme");
  const dialog = ctx.GetService("Dialog");
  const listen = localEvents(server);
  let windowState: WindowState = { state: "offline" };
  let localDirectory: string | undefined;
  let version = 0;
  const contributions: RuneContribution[] = [];
  function invalidate() {
    version++;
    for (const item of contributions) item.Refresh();
  }

  const dialogEditors = createEditors(ctx, invalidate);
  const settingsEditors = createEditors(ctx, invalidate);
  function current(props?: RuneProps) {
    if (windowState.state !== "watching") return;
    const session = sessions.Routed();
    if (routeKey(session) !== windowState.key) return;
    if (props) {
      if (!isLocal(props.server) || !isLocal(session?.serverId)) return;
      if ((props.sessionId || undefined) !== session?.id) return;
      // Home and draft slots can name a selected project without a routed session.
      if (session && props.directory && props.directory !== session.directory) return;
    }
    return windowState.read();
  }

  // Give each route and connection its own watch lifetime, even between two sessions
  // in one folder. A stopped client's pending promises can never publish to its successor.
  function connect() {
    if (windowState.state === "disposed") return;
    const session = sessions.Routed();
    const key = routeKey(session);
    const previous = windowState.state === "watching" ? windowState.read() : undefined;
    const previousTab = previous && dialog.IsOpen("quota") ? previous.dialog.tab() : "limits";
    const toasts = windowState.state === "watching" ? windowState.toasts : createWindowToasts(ctx);
    if (windowState.state === "watching") windowState.stop();
    // Settings has no routed session. Keep the local workspace for every RPC, but
    // stop listening for turns and never attach another session's tokens or model.
    let scope: Scope = {};
    if (session && isLocal(session.serverId) && session.directory) {
      localDirectory = session.directory;
      scope = { directory: localDirectory, sessionID: session.id };
    } else if (!session && isLocal(servers.Current())) {
      localDirectory ??= ctx.GetService("Composer")?.Directory() || undefined;
      if (localDirectory) scope = { directory: localDirectory };
    }
    const { directory, sessionID } = scope;
    const initial =
      !session && directory && previous?.directory === directory ? previous.snapshot : undefined;
    let pending = initial && {
      ...initial,
      sessionID: undefined,
      sessionTokens: undefined,
      currentModelProviderIds: undefined,
      currentModelRowPrefixes: undefined,
    };
    const active = (): boolean => windowState === watch && routeKey(sessions.Routed()) === key;
    const client = localClient(server, listen, scope);
    const quota = createGuiQuota(
      createHostSignalFactory(() => {
        if (active()) invalidate();
      }),
      {
        client: () => client,
        directory: () => directory,
        onSnapshot(snapshot) {
          if (!active()) return;
          pending = undefined;
          if (snapshot.settings) preferences.receive(snapshot.settings);
          if (sessionID && !sessions.Routed()?.parentId) toasts.notices(snapshot);
          syncScroll(surfaceSettings(snapshot, preferences.preview()).statusLine.autoScrollSeconds);
        },
      },
    );
    const preferences = createSettingsPageState(
      quota,
      () => {
        const draft = preferences.draft();
        if (draft?.saved())
          syncScroll(Number(preferences.preview()?.["statusLine.autoScrollSeconds"]) || 0);
        invalidate();
      },
      active,
      sessionID,
    );
    const quotaDialog = createDialog(quota, scope, dialogEditors, active, invalidate);
    const stopTurns = toasts.watch(scope, quota, listen, active, preferences.preview);
    let scroll: { timer: ReturnType<typeof setInterval>; seconds: number } | undefined;
    let page = 0;
    let nextPage = 0;
    function syncScroll(seconds: number) {
      if (seconds === (scroll?.seconds ?? 0)) return;
      if (scroll) clearInterval(scroll.timer);
      scroll =
        seconds > 0
          ? { seconds, timer: setInterval(() => move(nextPage), seconds * 1000) }
          : undefined;
    }
    function move(to: number) {
      if (!active() || page === to) return;
      page = to;
      invalidate();
    }
    let activity: Screen["activity"] = "idle";
    async function refresh() {
      if (!active() || activity === "refreshing") return;
      activity = "refreshing";
      invalidate();
      try {
        await quota.refresh(directory, sessionID);
      } finally {
        activity = "idle";
        if (active()) invalidate();
      }
    }

    function read(): Screen {
      const snapshot = quota.snapshot(directory, sessionID) ?? pending;
      const failure = quota.failure(directory);
      const common = {
        ...scope,
        key,
        preferences,
        dialog: quotaDialog,
        settings: surfaceSettings(snapshot, preferences.preview()),
        testToast(description: string, seconds: number) {
          if (active()) toasts.test(description, seconds);
        },
        page,
        move,
        refresh,
        activity,
        version: JSON.stringify([key, version, theme.Current().id]),
        open(tab?: "limits" | "cost" | "tokens") {
          if (!active()) return;
          quotaDialog.ask(tab === "cost" || tab === "tokens" ? tab : "limits");
          dialog.Open("quota");
        },
        paged(next: number) {
          nextPage = next;
        },
      };
      if (failure)
        return {
          ...common,
          state: "error",
          snapshot,
          message:
            failure.kind === "unavailable"
              ? en["window.unavailable"]
              : en["window.error"].replace("{{message}}", failure.message),
        };
      if (snapshot) return { ...common, state: "ready", snapshot };
      return { ...common, state: "loading", message: en["window.loading"] };
    }

    const watch: WindowState = {
      state: "watching",
      key,
      toasts,
      read,
      stop() {
        side.cancel();
        unwatch();
        stopTurns();
        dialogEditors.detach();
        settingsEditors.detach();
        if (scroll) clearInterval(scroll.timer);
      },
    };
    windowState = watch;
    const unwatch = quota.watch(directory, sessionID);
    if (previousTab !== "limits") quotaDialog.ask(previousTab);
    invalidate();
  }

  function route() {
    if (windowState.state !== "watching") return;
    if (windowState.key !== routeKey(sessions.Routed())) connect();
  }

  const connections = [
    sessions.RoutedChanged.Connect(route),
    sessions.Changed.Connect(route),
    server.Connected.Connect((online) => {
      // Connected follows the active server, including remote sessions and drafts.
      if (!isLocal(servers.Current()) || !isLocal(sessions.Routed()?.serverId)) return;
      if (online) connect();
      else if (windowState.state === "watching") {
        windowState.stop();
        windowState.toasts.dispose();
        windowState = { state: "offline" };
        invalidate();
      }
    }),
    ctx.Disposing.Connect(() => {
      const previous = windowState;
      windowState = { state: "disposed" };
      if (previous.state === "watching") {
        previous.stop();
        previous.toasts.dispose();
      }
      dialogEditors.dispose();
      settingsEditors.dispose();
      for (const connection of connections) connection.Disconnect();
      if (dialog.IsOpen("quota")) dialog.Close();
      for (const item of contributions) item.Withdraw();
    }),
  ];
  connect();
  const desktop = { ctx, layout, current };
  contributions.push(...addSurfaces(desktop, side), registerSettings(desktop, settingsEditors));
});
