/** @jsxImportSource @opentui/solid */
/**
 * The quota window's Plugin tab: the maintainer notices, the switches for other tools (each
 * saves straight away), and the status report with Copy, each under its own title. Each show
 * asks the server again; an answer that arrives after a newer question is dropped.
 */
import type { JSX } from "@opentui/solid";
import { createSignal } from "solid-js";
import { sanitizeDisplayText } from "../../lib/display-sanitize.js";
import { QuotaRpc } from "../../rpc.js";
import { errorToast, quotaCallOptions, rpcErrorMessage } from "../client.js";
import { activateLine, type OptionLine, stepLine, stepSelection } from "./option-line.js";
import { OptionRow, type SettingsEditor } from "./settings.js";
import type { WindowHost } from "./shell.js";
import { type NoticeReport, NoticesView, type StatusReport, StatusView } from "./views.js";

type SystemSwitch = { key: string; group: string; title: string; note?: string };

/** Plugin's switches (`system`), under their group's title; each saves straight away. */
const SYSTEM_SWITCHES: ReadonlyArray<SystemSwitch> = [
  {
    key: "system.oldCommands",
    group: "Commands",
    title: "Old command names",
    note: "4.x/5.x /tokens_* commands; / list updates after restart",
  },
  {
    key: "system.settingsMenu",
    group: "Commands",
    title: "Settings menu",
    note: "TUI only; Classic uses the old Layout and Colors tabs",
  },
  {
    key: "system.exportFile",
    group: "For other tools",
    title: "Quota file (JSON)",
    note: "for status bars and scripts; opencode-quota CLI works either way",
  },
  { key: "system.telemetry", group: "For other tools", title: "OpenTelemetry metrics" },
];

/** Copies `text` and says in a toast titled `title` whether the terminal let it. */
export type CopyWithToast = (
  text: string,
  title: string,
  messages: { copied: string; failed: string },
) => void;

export type PluginTab = ReturnType<typeof createPluginTab>;

export function createPluginTab(api: WindowHost, settings: SettingsEditor, copy: CopyWithToast) {
  const [selected, setSelected] = createSignal("");
  const [notices, setNotices] = createSignal<NoticeReport>({ state: "loading" });
  const [status, setStatus] = createSignal<StatusReport>({ state: "loading" });
  /** Numbers the notice and status requests; only the newest one's answer shows. */
  let noticeRequest = 0;
  let statusRequest = 0;
  /** Plugin switches whose save is not back yet; another flip of the same one is ignored. */
  const savingSwitches = new Set<string>();
  // The RPC client is made per call, so nothing reaches OpenCode during plugin setup.
  const rpc = () => api.client.rpc(QuotaRpc);
  const options = () => quotaCallOptions(api);

  async function loadNotices(): Promise<void> {
    const request = ++noticeRequest;
    setNotices({ state: "loading" });
    try {
      const board = await rpc().noticeList({}, options());
      if (request === noticeRequest) setNotices({ state: "ready", board });
    } catch (error) {
      if (request !== noticeRequest) return;
      setNotices({ state: "failed", message: sanitizeDisplayText(rpcErrorMessage(error)) });
    }
  }

  async function loadStatus(sessionID: string | undefined): Promise<void> {
    const request = ++statusRequest;
    setStatus({ state: "loading" });
    try {
      const output = await rpc().status(sessionID ? { sessionID } : {}, options());
      if (request === statusRequest) setStatus({ state: "ready", text: output.text });
    } catch (error) {
      if (request !== statusRequest) return;
      setStatus({ state: "failed", message: sanitizeDisplayText(rpcErrorMessage(error)) });
    }
  }

  async function flipSwitch(key: string): Promise<void> {
    if (savingSwitches.has(key)) return;
    savingSwitches.add(key);
    try {
      await settings.saveSwitch(key);
    } catch (error) {
      api.ui.toast.show(errorToast(error));
    } finally {
      savingSwitches.delete(key);
    }
  }

  function copyReport(): void {
    const report = status();
    if (report.state !== "ready") return;
    copy(report.text, "Status report", {
      copied: "Copied.",
      failed: "Copy unavailable; select text manually.",
    });
  }

  /**
   * The lines that ↑↓ can select, under the notices: the switches (‹ on ›) once the saved
   * settings arrived, then Copy (▸) above the status report.
   */
  function lines(): OptionLine[] {
    const copyLine: OptionLine = {
      id: "copy",
      group: "Status report",
      title: "Copy the report",
      value: () => "copy",
      run: copyReport,
      note: () => "for GitHub issues",
    };
    const switches = SYSTEM_SWITCHES.flatMap(({ key, group, title, note }, index): OptionLine[] => {
      const value = settings.savedSwitch(key);
      if (value === undefined) return [];
      return [
        {
          id: key,
          ...(group !== SYSTEM_SWITCHES[index - 1]?.group ? { group } : {}),
          title,
          value: () => value,
          cycle: () => void flipSwitch(key),
          ...(note ? { note: () => note } : {}),
        },
      ];
    });
    return [...switches, copyLine];
  }

  const selectedLine = () => lines().find((line) => line.id === selected());

  return {
    /**
     * The tab shows: the notices and the status report are asked again, and the saved settings
     * read, so the switches show even if a snapshot is late. Copy is selected, so enter copies.
     */
    show(sessionID: string | undefined): void {
      void loadNotices();
      void loadStatus(sessionID);
      settings.loadSaved().catch(() => {});
      setSelected("copy");
    },
    switches: () => lines().filter((line) => line.id !== "copy"),
    selected,
    selectSwitch(id: string): void {
      setSelected(id);
    },
    /** ↑↓: the next line; false past the first or last one, where the window scrolls. */
    select(delta: number): boolean {
      const ids = lines().map((line) => line.id);
      const next = stepSelection(ids.length, ids.indexOf(selected()), delta);
      if (next === undefined) return false;
      setSelected(ids[next] as string);
      return true;
    },
    /** Space or enter. */
    activate(): void {
      const line = selectedLine();
      if (line) activateLine(line);
    },
    /** ←/→. */
    step(delta: number): void {
      const line = selectedLine();
      if (line) stepLine(line, delta);
    },
    View(props: { width: number }): JSX.Element {
      return (
        <>
          <NoticesView theme={api.theme} report={notices()} />
          {lines().map((line) => (
            <OptionRow
              line={line}
              theme={api.theme}
              active={selected() === line.id}
              click={settings.click}
              press={() => setSelected(line.id)}
              use={() => activateLine(line)}
              valueWidth={line.cycle ? Math.max(3, line.value().length) : 9}
              width={props.width}
            />
          ))}
          <StatusView theme={api.theme} report={status()} width={props.width} />
        </>
      );
    },
  };
}
