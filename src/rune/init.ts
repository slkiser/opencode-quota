import { createGuiQuota } from "../client/gui-bridge.js";
import { en } from "../gui/i18n.js";
import { surfaceSettings } from "../gui/surface-settings.js";
import { createHostSignalFactory } from "../lib/signal.js";
import type { RuneSession, RuneContribution, RuneProps, RuneContext } from "./host-types.js";
import { localClient, localEvents, type Scope } from "./rpc-transport.js";
import { addSurfaces, type Screen, watchToasts } from "./surfaces.js";

const plugin: {
  defineWindow(setup: (ctx: RuneContext) => void): object;
} = require("@opencode/plugin");

function routeKey(session: RuneSession | null) {
  return session ? JSON.stringify([session.serverId, session.directory, session.id]) : "home";
}

type WindowState =
  | { state: "offline" | "disposed" }
  | { state: "watching"; key: string; read(): Screen; stop(): void };

export default plugin.defineWindow((ctx) => {
  const server = ctx.GetService("Server");
  const sessions = ctx.GetService("Sessions");
  const layout = ctx.GetService("Layout");
  const theme = ctx.GetService("Theme");
  const dialog = ctx.GetService("Dialog");
  const listen = localEvents(server);
  let windowState: WindowState = { state: "offline" };
  let version = 0;
  const contributions: RuneContribution[] = [];
  function invalidate() {
    version++;
    for (const item of contributions) item.Refresh();
  }

  function current(props?: RuneProps) {
    if (windowState.state !== "watching") return;
    const session = sessions.Routed();
    if (routeKey(session) !== windowState.key) return;
    if (props) {
      if (session && session.serverId !== "local") return;
      if ((props.sessionId || undefined) !== session?.id) return;
      if (props.server && props.server !== "local") return;
      if (props.directory && props.directory !== session?.directory) return;
    }
    return windowState.read();
  }

  // Give each route and connection its own watch lifetime, even between two sessions
  // in one folder. A stopped client's pending promises can never publish to its successor.
  function connect() {
    if (windowState.state === "disposed") return;
    const session = sessions.Routed();
    const key = routeKey(session);
    if (windowState.state === "watching") windowState.stop();
    const scope: Scope =
      session?.serverId === "local" && session.directory
        ? { directory: session.directory, sessionID: session.id }
        : {};
    const { directory, sessionID } = scope;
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
          if (sessionID && !sessions.Routed()?.parentId) toasts.notices(snapshot);
          const seconds = surfaceSettings(snapshot).statusLine.autoScrollSeconds;
          if (seconds === scroll?.seconds) return;
          if (scroll) clearInterval(scroll.timer);
          scroll = seconds
            ? { seconds, timer: setInterval(() => move(nextPage), seconds * 1000) }
            : undefined;
        },
      },
    );
    const toasts = watchToasts(ctx, scope, quota, listen, active);
    let scroll: { timer: ReturnType<typeof setInterval>; seconds: number } | undefined;
    let page = 0;
    let nextPage = 0;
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
      const snapshot = quota.snapshot(directory, sessionID);
      const failure = quota.failure(directory);
      const common = {
        ...scope,
        key,
        settings: surfaceSettings(snapshot),
        page,
        move,
        refresh,
        activity,
        version: JSON.stringify([key, version, theme.Current().id]),
        open() {
          if (active()) dialog.Open("quota");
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
      read,
      stop() {
        unwatch();
        toasts.stop();
        if (scroll) clearInterval(scroll.timer);
      },
    };
    windowState = watch;
    const unwatch = quota.watch(directory, sessionID);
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
      if (online) connect();
      else if (windowState.state === "watching") {
        windowState.stop();
        windowState = { state: "offline" };
        invalidate();
      }
    }),
    ctx.Disposing.Connect(() => {
      const previous = windowState;
      windowState = { state: "disposed" };
      if (previous.state === "watching") previous.stop();
      for (const connection of connections) connection.Disconnect();
      if (dialog.IsOpen("quota")) dialog.Close();
      for (const item of contributions) item.Withdraw();
    }),
  ];
  connect();
  contributions.push(...addSurfaces({ ctx, layout, current }));
});
