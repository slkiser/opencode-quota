import { createGuiQuota } from "../client/gui-bridge.js";
import { en } from "../gui/i18n.js";
import { surfaceSettings } from "../gui/surface-settings.js";
import {
  composerPillShows,
  currentModelPick,
  pickedGroups,
  statusStripShows,
} from "../gui/surfaces-model.js";
import { isRecord } from "../lib/json-guards.js";
import { createHostSignalFactory } from "../lib/signal.js";
import { QUOTA_RPC_ID } from "../rpc.js";
import { createEditors } from "./controls.js";
import { createDialog } from "./dialog.js";
import type { RuneSession, RuneContribution, RuneProps, RuneContext } from "./host-types.js";
import { localClient, localEvents, targetServer, type Scope } from "./rpc-transport.js";
import { createSessionCache, NAVIGATION_PREVIEW_MS } from "./session-cache.js";
import { createSettingsPageState } from "./settings-state.js";
import { registerSettings } from "./settings.js";
import { createSideWidth } from "./side-width.js";
import { addSurfaces, type IndicatorSurface, type Screen, createWindowToasts } from "./surfaces.js";

const plugin: {
  defineWindow(setup: (ctx: RuneContext) => void): object;
} = require("@opencode/plugin");

type IndicatorSpace = { strip: boolean; composerPill: boolean };
type RoutePreview = { sessionID: string; directory: string; space: IndicatorSpace };
type PreviewSurface = IndicatorSurface | "panel";

type WindowState =
  | { state: "offline" | "disposed" }
  | {
      state: "watching" | "unavailable";
      key: string;
      scope: Scope;
      read(preview?: RoutePreview, surface?: PreviewSurface): Screen;
      stop(): void;
      offline(): void;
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
  const toasts = createWindowToasts(ctx);
  let windowState: WindowState = { state: "offline" };
  function routeKey(session: RuneSession | null) {
    if (session)
      return JSON.stringify([targetServer(session.serverId), session.directory, session.id]);
    const server = targetServer(servers.Current());
    const composerDirectory = ctx.GetService("Composer")?.Directory() || undefined;
    return JSON.stringify(["home", server, composerDirectory ?? null]);
  }
  let version = 0;
  const contributions: RuneContribution[] = [];
  function invalidate() {
    version++;
    for (const item of contributions) item.Refresh();
  }
  const sessionCache = createSessionCache(invalidate);
  let cacheServer: string | undefined;
  let stopCacheEvents: (() => void) | undefined;
  function watchCacheEvents(serverKey: string) {
    if (serverKey === cacheServer) return;
    stopCacheEvents?.();
    sessionCache.reset();
    cacheServer = serverKey;
    const subscriptions = [
      listen.onServer("credential.updated", serverKey, sessionCache.credentialsChanged),
      listen.onServer("credential.switched", serverKey, sessionCache.credentialsChanged),
      listen.onServer("session.model.selected", serverKey, (data) => {
        const selected = data.sessionID == null && isRecord(data.data) ? data.data : data;
        if (typeof selected.sessionID === "string") sessionCache.modelChanged(selected.sessionID);
      }),
      listen.onServer(`rpc.${QUOTA_RPC_ID}.changed`, serverKey, (data, directory) => {
        const from = isRecord(data.eventLocation) ? data.eventLocation.directory : undefined;
        if (from !== undefined && directory !== undefined && from !== directory) return;
        const location = directory ?? from;
        if (typeof location === "string") sessionCache.observe(location, data.snapshot);
      }),
    ];
    stopCacheEvents = () => {
      for (const stop of subscriptions) stop();
    };
  }

  const dialogEditors = createEditors(ctx, invalidate);
  const settingsEditors = createEditors(ctx, invalidate);
  function indicatorSpace(screen: Screen): IndicatorSpace {
    const { sessionID, settings, snapshot } = screen;
    const now = Date.now();
    return {
      strip:
        statusStripShows(settings, {
          home: !sessionID,
          panelOnScreen: !!sessionID && layout.PanelState("quota", sessionID) === "visible",
        }) &&
        (snapshot
          ? pickedGroups(snapshot, settings, "statusLine", now).length > 0
          : screen.state === "error" || screen.holdStrip === true),
      composerPill:
        composerPillShows(settings) &&
        (screen.holdComposerPill === true ||
          (snapshot !== undefined && currentModelPick(snapshot, settings, now) !== undefined)),
    };
  }

  function current(props?: RuneProps, surface?: PreviewSurface) {
    if (windowState.state !== "watching" && windowState.state !== "unavailable") return;
    const session = sessions.Routed();
    if (props) {
      // Local slots may still call the window's own server "sidecar".
      if (props.server !== undefined && targetServer(props.server) !== windowState.scope.server)
        return;
      if ((props.sessionId || undefined) !== session?.id) return;
      // Home and draft slots can name a selected project without a routed session.
      if (session && props.directory && props.directory !== session.directory) return;
    }
    if (routeKey(session) === windowState.key) return windowState.read(undefined, surface);

    // Rune can render the destination before it dispatches RoutedChanged. Keep the
    // indicators in place and let the signal start the new watch outside rendering.
    if (
      !surface ||
      surface === "panel" ||
      !props?.sessionId ||
      !session ||
      windowState.state !== "watching" ||
      windowState.scope.server !== targetServer(session.serverId)
    )
      return;
    const previous = windowState.read();
    if (!previous.sessionID) return;
    return windowState.read({
      sessionID: session.id,
      directory: session.directory,
      space: indicatorSpace(previous),
    });
  }

  function canHoldTitlePill(previous: Screen | undefined, serverKey: string) {
    return (
      previous?.server === serverKey &&
      previous.state !== "error" &&
      previous.settings.collapsed.show &&
      (previous.state === "loading" ||
        pickedGroups(previous.snapshot, previous.settings, "collapsed", Date.now()).length > 0)
    );
  }

  // Give each route its own watch, even within a folder. A stopped client's pending
  // replies cannot publish to the next watch.
  function connect(navigating = false) {
    if (windowState.state === "disposed") return;
    const session = sessions.Routed();
    const key = routeKey(session);
    const old = windowState;
    const previous =
      old.state === "watching" || old.state === "unavailable" ? old.read() : undefined;
    const previousTab = previous && dialog.IsOpen("quota") ? previous.dialog.tab() : "limits";
    if (old.state === "watching") old.stop();
    const serverKey = targetServer(session ? session.serverId : servers.Current());
    watchCacheEvents(serverKey);
    if (!canHoldTitlePill(previous, serverKey)) surfaces.clearTitlePill();
    let scope: Scope = { server: serverKey };
    if (session && session.directory) {
      scope = { server: serverKey, directory: session.directory, sessionID: session.id };
    } else if (!session) {
      // Settings drops the routed session but can leave an unrelated draft in Composer.
      // Keep the local session folder until the selected server or Home draft changes.
      const keepLocal =
        serverKey === "local" &&
        previous?.server === "local" &&
        (previous.sessionID !== undefined || previous.key === key);
      const directory = keepLocal ? previous.directory : ctx.GetService("Composer")?.Directory();
      if (directory) scope = { server: serverKey, directory };
    }
    const { directory, sessionID } = scope;
    const chatTransition =
      navigating &&
      old.state === "watching" &&
      sessionID &&
      previous?.sessionID &&
      old.scope.server === serverKey;
    const heldSpace = chatTransition && previous ? indicatorSpace(previous) : undefined;
    const pendingSettings =
      previous?.server === serverKey && previous.directory === directory
        ? previous.savedSettings
        : undefined;
    const initial =
      !session &&
      directory &&
      targetServer(previous?.server) === serverKey &&
      previous?.directory === directory
        ? previous.snapshot
        : undefined;
    let pending = initial && {
      ...initial,
      sessionID: undefined,
      sessionTokens: undefined,
      currentModelProviderIds: undefined,
      currentModelRowPrefixes: undefined,
    };
    let offline = false;
    const active = (): boolean => windowState === watch && routeKey(sessions.Routed()) === key;
    const cached = navigating && session ? sessionCache.preview(session) : undefined;
    const previewDuration = cached
      ? Math.min(cached.expires - Date.now(), NAVIGATION_PREVIEW_MS)
      : 0;
    let previewUntil = Date.now() + previewDuration;
    const previewTimer =
      previewDuration > 0
        ? setTimeout(() => {
            previewUntil = 0;
            invalidate();
          }, previewDuration)
        : undefined;
    const client = localClient(
      server,
      listen,
      scope,
      directory
        ? () => {
            const capture = sessionCache.capture(directory);
            return (snapshot) => {
              if (active()) capture(snapshot);
            };
          }
        : undefined,
    );
    const quota = createGuiQuota(
      createHostSignalFactory(() => {
        if (active()) invalidate();
      }),
      {
        client: () => client,
        directory: () => directory,
        onSnapshot(snapshot) {
          if (!active()) return;
          if (snapshot.sessionID && snapshot.sessionID === sessionID) {
            if (previewTimer !== undefined) clearTimeout(previewTimer);
            previewUntil = 0;
          }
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
      // The old watch has stopped polling while its server is offline; retry with a fresh one.
      if (offline) {
        connect();
        return;
      }
      activity = "refreshing";
      invalidate();
      try {
        await quota.refresh(directory, sessionID);
      } finally {
        activity = "idle";
        if (active()) invalidate();
      }
    }

    function read(preview?: RoutePreview, surface?: PreviewSurface): Screen {
      const shownSessionID = preview?.sessionID ?? sessionID;
      const live = offline ? undefined : (quota.snapshot(directory, sessionID) ?? pending);
      // A folder event with no session doesn't confirm the new chat's model.
      const liveSnapshot = preview || (heldSpace && !live?.sessionID) ? undefined : live;
      const failure = offline || preview ? undefined : quota.failure(directory);
      const now = Date.now();
      const routed = surface && !preview && now < previewUntil ? sessions.Routed() : undefined;
      const cached =
        !liveSnapshot && !offline && !failure && routed
          ? sessionCache.preview(routed)?.snapshot
          : undefined;
      const savedSettings =
        !offline && (!preview || preview.directory === directory)
          ? (live?.settings ?? (liveSnapshot ? undefined : (cached?.settings ?? pendingSettings)))
          : undefined;
      const settings = surfaceSettings(
        { settings: savedSettings },
        preview ? undefined : preferences.preview(),
      );
      const space = preview?.space ?? heldSpace;
      // If the cache has no quota for a held indicator, keep its loading placeholder
      // until the new session's snapshot confirms what to show.
      const missesHeldIndicator =
        cached &&
        ((surface === "composer" &&
          space?.composerPill &&
          !currentModelPick(cached, settings, now)) ||
          (surface === "strip" &&
            space?.strip &&
            pickedGroups(cached, settings, "statusLine", now).length === 0));
      const snapshot = liveSnapshot ?? (missesHeldIndicator ? undefined : cached);
      const common = {
        ...scope,
        key,
        directory: preview?.directory ?? directory,
        sessionID: shownSessionID,
        preferences,
        dialog: quotaDialog,
        settings,
        savedSettings,
        holdComposerPill: space?.composerPill && !offline && !failure && !snapshot,
        testToast(description: string, seconds: number) {
          if (active() && !offline) toasts.test(description, seconds);
        },
        page: preview ? 0 : page,
        move,
        refresh,
        activity,
        version: JSON.stringify([
          key,
          shownSessionID,
          version,
          theme.Current().id,
          snapshot === cached ? cached?.revision : undefined,
        ]),
        open(tab?: "limits" | "cost" | "tokens") {
          if (!active()) return;
          quotaDialog.ask(tab === "cost" || tab === "tokens" ? tab : "limits");
          dialog.Open("quota");
        },
        paged(next: number) {
          if (!preview) nextPage = next;
        },
      };
      if (offline) return { ...common, state: "error", snapshot, message: en["window.offline"] };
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
      return {
        ...common,
        state: "loading",
        message: en["window.loading"],
        holdStrip: space?.strip,
      };
    }

    let stopped = false;
    let unwatch: (() => void) | undefined;
    const watch: WindowState = {
      state: "watching",
      key,
      scope,
      read,
      offline() {
        offline = true;
      },
      stop() {
        if (stopped) return;
        stopped = true;
        side.cancel();
        unwatch?.();
        stopTurns();
        toasts.clearActive();
        dialogEditors.detach();
        settingsEditors.detach();
        if (previewTimer !== undefined) clearTimeout(previewTimer);
        if (scroll) clearInterval(scroll.timer);
      },
    };
    windowState = watch;
    unwatch = quota.watch(directory, sessionID);
    // A synchronous disconnect can stop the watch before registration returns.
    if (stopped) {
      unwatch();
      return;
    }
    if (previousTab !== "limits") quotaDialog.ask(previousTab);
    invalidate();
  }

  function route() {
    if (windowState.state !== "watching" && windowState.state !== "unavailable") return;
    if (windowState.key !== routeKey(sessions.Routed())) connect(true);
  }

  const desktop = {
    ctx,
    layout,
    current,
    indicators: (props: RuneProps, surface: IndicatorSurface) => current(props, surface),
    quotaSurface: (props: RuneProps) => current(props, "panel"),
    holdTitlePill() {
      if (windowState.state !== "watching") return false;
      const session = sessions.Routed();
      const target = targetServer(session ? session.serverId : servers.Current());
      return canHoldTitlePill(windowState.read(), target);
    },
  };
  const surfaces = addSurfaces(desktop, side);
  contributions.push(...surfaces.items, registerSettings(desktop, settingsEditors));

  const connections = [
    sessions.RoutedChanged.Connect(route),
    sessions.Changed.Connect(route),
    ...(servers.Changed ? [servers.Changed.Connect(route)] : []),
    server.Connected.Connect((online) => {
      // Connected follows the active server, including remote sessions and drafts.
      if (windowState.state === "disposed") return;
      const session = sessions.Routed();
      const target = targetServer(session ? session.serverId : servers.Current());
      if (online) {
        sessionCache.reset();
        connect();
        return;
      }
      if (windowState.state !== "watching" && windowState.state !== "unavailable") return;
      if (windowState.key !== routeKey(session) || windowState.scope.server !== target) return;
      sessionCache.reset();
      if (windowState.state === "watching") windowState.stop();
      surfaces.clearTitlePill();
      if (target === "local") {
        // Keep the existing local disconnect behaviour: hide the surfaces.
        windowState = { state: "offline" };
        invalidate();
        return;
      }
      // A remote server can be offline while its session stays open. Stop polling
      // and clear its figures, but keep an unavailable screen so the user sees why.
      windowState.offline();
      windowState.state = "unavailable";
      invalidate();
    }),
    ctx.Disposing.Connect(() => {
      const previous = windowState;
      windowState = { state: "disposed" };
      if (previous.state === "watching") previous.stop();
      stopCacheEvents?.();
      dialogEditors.dispose();
      settingsEditors.dispose();
      for (const connection of connections) connection.Disconnect();
      if (dialog.IsOpen("quota")) dialog.Close();
      for (const item of contributions) item.Withdraw();
    }),
  ];
  connect();
});
