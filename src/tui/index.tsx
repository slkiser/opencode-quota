/** @jsxImportSource @opentui/solid */
/**
 * OpenCode Quota's TUI plugin. It draws the server's quota snapshot: the Quota panel in the
 * session sidebar, the status line above or below the message box (and on Home when turned on), the
 * toasts, and the quota window that `/quota`, `/quota_usage`, `/quota_status` and
 * `/quota_settings` open above the message box (`window/`).
 * It reads all settings through the quota RPC; plugin storage keeps only the sidebar state.
 *
 * The quota slash commands typed in the prompt run in the TUI: on Enter, before OpenCode submits
 * the prompt, a prompt that starts with /quota, /quota_usage, /quota_status or /quota_settings is
 * cleared and runs its TUI action with the rest of the prompt as its arguments. So no report
 * shows in the chat, and on Home no session is created for one. The "/" list names each once:
 * the server lists /quota, /quota_usage and /quota_status, the TUI /quota_settings.
 * The 4.x and 5.x names run here too: each /tokens_* opens the Usage tab on its range while
 * `system.oldCommands` is on (the server lists them then), and names its /quota_usage range while
 * it is off (an open TUI's "/" list keeps them until OpenCode restarts).
 */
import { Plugin } from "@opencode/plugin/tui";
import type { BoxRenderable, Renderable } from "@opentui/core";
import type { JSX } from "@opentui/solid";
import { createSignal, getOwner, type Owner, onCleanup, Show } from "solid-js";
import { OLD_USAGE_COMMANDS, parseUsageArguments, type UsageRange } from "../core/usage-ranges.js";
import { QuotaRpc } from "../rpc.js";
import {
  type ClientHost,
  createQuotaClient,
  ownFolderEvents,
  quotaCallOptions,
  reportFailure,
} from "./client.js";
import { createFileDisplay } from "./display.js";
import { KEY_LAYERS } from "./key-layers.js";
import { createServerSettings } from "./server-settings.js";
import { SidebarPanel, type SurfaceHost } from "./sidebar.js";
import { HomeFooter, StatusLine, statusLineShows } from "./status-line.js";
import type { Theme } from "./theme.js";
import { createToastShow } from "./toast-colors.js";
import { createToasts, TOAST_TITLE } from "./toasts.js";
import { listenForTurns } from "./turn-events.js";
import { createSettingsEditor } from "./window/settings.js";
import { createQuotaWindow, type WindowHost } from "./window/shell.js";

type SidebarState = { open: boolean };
type TuiEvent = { data?: Record<string, unknown> };

/** What the plugin needs from OpenCode's TUI context, besides the window's needs. */
type TuiContext = WindowHost &
  ClientHost & {
    theme: Theme & WindowHost["theme"];
    storage: {
      store<Value extends object>(
        key: string,
        options: { readonly initial: Value },
      ): readonly [Value, (mutation: (draft: Value) => void) => Promise<void>];
    };
    data: WindowHost["data"] & {
      on: (event: string, handler: (event: TuiEvent) => void) => () => void;
      session: { get: (sessionID: string) => { parentID?: string } | undefined };
    };
    ui: WindowHost["ui"] & {
      slot: (
        claim:
          | { append: "app"; render: () => null }
          | { append: "sidebar.content"; render: (props: { sessionID: string }) => JSX.Element }
          | { append: "prompt.footer"; render: (props: { sessionID?: string }) => JSX.Element }
          | { append: "home.footer.status"; render: () => JSX.Element }
          | {
              append: "session.composer.top";
              render: (props: { sessionID: string }) => JSX.Element;
            },
      ) => () => void;
    };
  };

const plugin = Plugin.define({
  // OpenCode names this plugin's storage files after its id (`plugin.<id>.<key>.json`), so the
  // id may hold only letters, digits, ".", "_" and "-".
  id: "slkiser.opencode-quota",
  setup(context) {
    const api = context as unknown as TuiContext;
    // Plugin storage is first read when a surface draws, never during setup.
    const server = createServerSettings({
      settings: () => api.client.rpc(QuotaRpc).settings({}, quotaCallOptions(api)),
      saveSettings: (input) => api.client.rpc(QuotaRpc).saveSettings(input, quotaCallOptions(api)),
    });
    const display = createFileDisplay(server);
    let sidebarStore: ReturnType<TuiContext["storage"]["store"]> | undefined;
    const sidebarState = () => {
      sidebarStore ??= api.storage.store<SidebarState>("sidebar", { initial: { open: true } });
      return sidebarStore as readonly [
        SidebarState,
        (mutation: (draft: SidebarState) => void) => Promise<void>,
      ];
    };

    const isChildSession = (sessionID: string) =>
      Boolean(api.data.session.get(sessionID)?.parentID);
    let conversionShown = false;
    // `client`, `location` and `data` are read from OpenCode's context at each use, never copied.
    const quotaHost: ClientHost = {
      get client() {
        return api.client;
      },
      get location() {
        return api.location;
      },
      get data() {
        return api.data;
      },
      acceptsEventFrom: ownFolderEvents(api),
    };
    const quota = createQuotaClient(quotaHost, (snapshot) => {
      const current = quota.snapshot()?.settings;
      if (current) server.receive(current);
      toasts.showResetNotices(snapshot);
      if (snapshot.settingsConverted && !conversionShown) {
        conversionShown = true;
        api.ui.toast.show({
          variant: "info",
          title: TOAST_TITLE,
          message: "Your 4.x or 5.x settings are now in settings.jsonc, details in /quota_status",
          duration: 15_000,
        });
      }
    });
    /** The app slot's Solid owner while it is mounted: colored toasts are made under it. */
    let appOwner: Owner | undefined;
    const showToast = createToastShow({
      show: (toast) => api.ui.toast.show(toast),
      theme: () => api.theme,
      display: display.shown,
      owner: () => appOwner,
      root: () => api.renderer.root,
    });
    const [previewOpen, setPreviewOpen] = createSignal(false);
    const toasts = createToasts({
      previewVisible: setPreviewOpen,
      show: showToast,
      display: display.shown,
      terminalWidth: () => api.renderer.width,
      quota,
      isChildSession,
    });
    const settings = createSettingsEditor(api, display, toasts);
    const host: SurfaceHost = {
      theme: () => api.theme,
      display: display.shown,
      quota,
      editing: settings,
      previewOpen,
    };
    const quotaWindow = createQuotaWindow(api, host, settings);
    /** `/quota_usage [range]`: the Usage tab, on the typed range or Today; a wrong range says why. */
    const openUsage = (argumentsText: string) => {
      const parsed = parseUsageArguments(argumentsText);
      if (parsed.ok) quotaWindow.openUsage(parsed);
      else api.ui.toast.show({ variant: "warning", title: TOAST_TITLE, message: parsed.error });
    };
    /** A 4.x or 5.x `/tokens_*` command: `/quota_usage` on its range, or a hint while off. */
    const oldUsage = (range: UsageRange, argumentsText: string) => {
      if (server.value("system.oldCommands") === true) {
        openUsage(`${range} ${argumentsText}`.trim());
        return;
      }
      const now = range === "between" ? "between YYYY-MM-DD YYYY-MM-DD" : range;
      api.ui.toast.show({
        variant: "info",
        title: TOAST_TITLE,
        message: `Use /quota_usage ${now}. The old /tokens_* names turn on in /quota_status.`,
      });
    };
    const quotaCommands: Record<string, (argumentsText: string) => void> = {
      quota: () => quotaWindow.open("limits"),
      quota_usage: openUsage,
      quota_status: () => quotaWindow.open("system"),
      quota_settings: () => quotaWindow.open("settings"),
      ...Object.fromEntries(
        Object.entries(OLD_USAGE_COMMANDS).map(([name, range]) => [
          name,
          (argumentsText: string) => oldUsage(range, argumentsText),
        ]),
      ),
    };

    let disposeMount: (() => void) | undefined;
    const disposeApp = api.ui.slot({
      append: "app",
      render: () => {
        // OpenCode mounts this slot again when it reconnects to its server, which can also
        // happen right after it starts. Leaving a mount drops its keymap layers and event
        // listeners, so each mount stops the last one's and registers everything again.
        disposeMount?.();
        const owner = getOwner() ?? undefined;
        appOwner = owner;
        const stopQuota = quota.start();
        let disposed = false;
        // Load settings on Home too, including switches for otherwise hidden surfaces.
        queueMicrotask(() => {
          if (disposed) return;
          try {
            quota.watch()();
          } catch (error) {
            reportFailure(error);
          }
        });
        api.keymap.layer(() => ({
          mode: "global",
          commands: [
            {
              id: "quota.limits",
              title: "Quota limits",
              group: "OpenCode Quota",
              palette: true,
              run: () => quotaWindow.open("limits"),
            },
            {
              id: "quota.usage",
              title: "Quota usage: tokens and API cost",
              group: "OpenCode Quota",
              palette: true,
              run: () => quotaWindow.open("usage"),
            },
            {
              id: "quota.status",
              title: "Quota status report",
              group: "OpenCode Quota",
              palette: true,
              run: () => quotaWindow.open("system"),
            },
            {
              id: "quota.settings",
              title: "Quota: settings",
              group: "OpenCode Quota",
              palette: true,
              // The server lists /quota, /quota_usage and /quota_status; this one is TUI-only.
              slash: { name: "quota_settings" },
              run: () => quotaWindow.open("settings"),
            },
          ],
        }));
        // The typed quota commands. Above OpenCode's textarea layer, which submits the prompt on
        // Enter; without a mode, so it is off while the "/" list or a dialog is open.
        api.keymap.layer(() => ({
          priority: KEY_LAYERS.typedCommand,
          commands: [
            {
              bind: "return",
              // Synchronous on purpose: a returned promise counts as handled.
              run: () => {
                const editor = api.renderer.currentFocusedEditor;
                const trimmed = editor?.plainText.trim() ?? "";
                if (!editor || !trimmed.startsWith("/")) return false;
                // As in OpenCode, the command name ends at the first whitespace.
                const name = trimmed.slice(1).split(/\s/, 1)[0] ?? "";
                if (!Object.hasOwn(quotaCommands, name)) return false;
                editor.clear();
                quotaCommands[name](trimmed.slice(1 + name.length).trim());
              },
            },
          ],
        }));
        const stopTurns = listenForTurns((type, handler) => api.data.on(type, handler), {
          afterTurn: (trigger, sessionID) => {
            void toasts.afterTurn(trigger, sessionID).catch(reportFailure);
          },
          stepEnded: (sessionID) => {
            if (!isChildSession(sessionID)) void quota.refresh("turn", sessionID);
          },
        });
        const dispose = () => {
          if (disposed) return;
          disposed = true;
          if (disposeMount === dispose) disposeMount = undefined;
          if (appOwner === owner) appOwner = undefined;
          stopQuota();
          toasts.cancel();
          stopTurns();
        };
        disposeMount = dispose;
        onCleanup(dispose);
        return null;
      },
    });
    const disposeSidebar = api.ui.slot({
      append: "sidebar.content",
      render: (props) => {
        const [state, update] = sidebarState();
        return (
          <SidebarPanel
            host={host}
            sessionID={props.sessionID}
            open={() => state.open}
            setOpen={(open) => {
              void update((draft) => {
                draft.open = open;
              }).catch(reportFailure);
            }}
          />
        );
      },
    });
    // The composer slot survives when OpenCode replaces the prompt with a permission,
    // form, panel or missing-location screen. Follow the actual footer, including Find,
    // which hides a prompt ancestor without unmounting it. Dialogs only blur the prompt.
    const [prompt, setPrompt] = createSignal<() => string | undefined>();
    function trackPrompt(box: BoxRenderable, session: () => string | undefined) {
      const measure = () => {
        let visible = !box.isDestroyed && !!box.parent;
        for (let node: Renderable | null = box; visible && node; node = node.parent) {
          visible = node.visible;
        }
        setPrompt((current) => (visible ? session : current === session ? undefined : current));
      };
      api.renderer.root.on("layout-changed", measure);
      onCleanup(() => {
        api.renderer.root.off("layout-changed", measure);
        setPrompt((current) => (current === session ? undefined : current));
      });
    }
    const disposePrompt = api.ui.slot({
      append: "prompt.footer",
      // Home has a message box too; Home's status line sits in its own footer instead.
      render: (props) => (
        <Show when={props.sessionID && statusLineShows(host)}>
          <Show
            when={host.display().statusLine.position === "below"}
            fallback={
              <box
                position="absolute"
                width={0}
                height={0}
                ref={(box: BoxRenderable) => trackPrompt(box, () => props.sessionID)}
              />
            }
          >
            <StatusLine
              host={host}
              sessionID={props.sessionID}
              terminalWidth={() => api.renderer.width}
            />
          </Show>
        </Show>
      ),
    });
    const disposeHome = api.ui.slot({
      append: "home.footer.status",
      render: () => <HomeFooter host={host} />,
    });
    const disposeWindow = api.ui.slot({
      append: "session.composer.top",
      render: (props) => {
        const above = () =>
          host.display().statusLine.position === "above" &&
          prompt()?.() === props.sessionID &&
          !isChildSession(props.sessionID) &&
          statusLineShows(host);
        return (
          <Show when={quotaWindow.isOpen() || above()}>
            <quotaWindow.Slot sessionID={props.sessionID} />
            <Show when={above()}>
              <StatusLine host={host} sessionID={props.sessionID} above />
            </Show>
          </Show>
        );
      },
    });
    return () => {
      disposeMount?.();
      disposeApp();
      disposeSidebar();
      disposePrompt();
      disposeHome();
      disposeWindow();
    };
  },
});

export default plugin;
