/**
 * The GUI window's quota data: the quota snapshot through the shared quota client
 * (`quota-client.ts`: newest snapshot wins, `changed` events, a poll every minute), a manual
 * check of the providers, and the usage report, settings, setup check and notices the TUI's quota
 * window reads, and its settings saves. The window gets this data over the quota RPC
 * (`../rpc.ts`) from the active server.
 *
 * A call names the folder of the session on screen or the selected Home folder; when no folder is
 * selected, it names none and the server uses its own folder.
 *
 * Each folder has its own quota client, so one folder's snapshots and events never show in
 * another. A folder's client runs (polls, listens to events) only while something watches that
 * folder; when the last watcher stops, answers to its calls still on their way are dropped. While
 * it runs, it checks every few seconds whether the server's client was replaced (the server
 * restarted) and then starts again on the new one.
 *
 * A folder nothing watches is forgotten once the current update ends, so a surface that moves to
 * another session of the same folder (its old watch stops, its new one starts) keeps the folder's
 * snapshot. Reads follow the folders: a read of a folder that is added or forgotten runs again.
 */

import type { QuotaSnapshot } from "../core/types.js";
import type { UsageQuery, UsageReport } from "../core/usage.js";
import type { SignalFactory } from "../lib/signal.js";
import {
  type Notice,
  type QuotaRpcDownloadPricesOutput,
  QuotaRpc,
  type QuotaRpcRefreshReason,
  type QuotaRpcSaveSettingsInput,
  type QuotaRpcSaveSettingsOutput,
  type QuotaRpcSettingsSchemaOutput,
} from "../rpc.js";
import type { ClientSettings } from "../settings/index.js";
import {
  type ClientHost,
  createQuotaClient,
  type QuotaClient,
  type QuotaRpcClient,
  type QuotaRpcCallOptions,
  quotaCallOptions,
  type RpcLocationHost,
  rpcErrorMessage,
} from "./quota-client.js";

const CLIENT_CHECK_MS = 5_000;

type ServerClient = { rpc: (definition: typeof QuotaRpc) => QuotaRpcClient };

export type GuiQuotaHost = {
  /** Read the active server's client on every call in case the server restarted. */
  client(): ServerClient;
  /** The active session or Home folder, if selected. Settings can retain the local session folder. */
  directory(): string | undefined;
  /**
   * Called with every snapshot any folder's client takes, and its folder (none: the server's
   * own), so toasts can announce reset notices.
   */
  onSnapshot?(snapshot: QuotaSnapshot, directory: string | undefined): void;
};

/** Why a folder has no snapshot: no quota RPC on the server, or a failed call. */
export type GuiQuotaFailure = { kind: "unavailable" } | { kind: "error"; message: string };

export type GuiQuota = {
  /**
   * The folder's latest snapshot (none: the server's own folder), with what it says about
   * `sessionID` (its tokens, the providers serving its model) once a watch of it loaded that;
   * undefined before its first answer.
   */
  snapshot(directory: string | undefined, sessionID?: string): QuotaSnapshot | undefined;
  /** Why the folder's last snapshot or refresh call failed; undefined once a snapshot arrives. */
  failure(directory: string | undefined): GuiQuotaFailure | undefined;
  /**
   * A surface shows the folder, and `sessionID` in it: load its snapshot now and keep it current
   * until the returned stop.
   */
  watch(directory: string | undefined, sessionID?: string): () => void;
  /**
   * Asks the server to check the folder's providers now ("manual"), or when due ("turn", after a
   * turn); resolves once the new snapshot is in. A failed check shows in `failure`; answers after
   * the last watcher stopped, and failures from the client of a server since restarted, are
   * dropped.
   */
  refresh(
    directory: string | undefined,
    sessionID?: string,
    reason?: QuotaRpcRefreshReason,
  ): Promise<void>;
  /** Tokens and cost from OpenCode's history for one range, in a folder (none: the server's own). */
  usage(query: UsageQuery, directory: string | undefined): Promise<UsageReport>;
  settings(): Promise<ClientSettings>;
  /** A patch of settings.jsonc, through the server's settings code; see `QuotaRpc`. */
  saveSettings(input: QuotaRpcSaveSettingsInput): Promise<QuotaRpcSaveSettingsOutput>;
  /** Every setting's rule, and where settings.jsonc is. */
  settingsSchema(): Promise<QuotaRpcSettingsSchemaOutput>;
  /** The /quota_status report as text, with the session's model when it names one. */
  status(sessionID?: string): Promise<string>;
  /** The active maintainer notices. */
  notices(): Promise<Notice[]>;
  downloadPrices(): Promise<QuotaRpcDownloadPricesOutput>;
};

type Folder = {
  quota: QuotaClient;
  failure: () => GuiQuotaFailure | undefined;
  clearFailure(): void;
  watchers: number;
  /** While the folder runs: stops its quota client and its client check. */
  stop?: () => void;
};

function failureOf(error: unknown): GuiQuotaFailure {
  // OpenCode answers rpc.unavailable when no server plugin registered the quota RPC.
  if (typeof error === "object" && error !== null && "type" in error) {
    if (error.type === "rpc.unavailable") return { kind: "unavailable" };
  }
  return { kind: "error", message: rpcErrorMessage(error) };
}

export function createGuiQuota(createSignal: SignalFactory, host: GuiQuotaHost): GuiQuota {
  /** By folder ("" for none). */
  const folders = new Map<string, Folder>();
  /** Changes when a folder is added or forgotten: a read of the map runs again. */
  const [foldersChanged, setFoldersChanged] = createSignal(0);
  const changeFolders = () => setFoldersChanged((count) => count + 1);
  /** The folder's entry, without adding one; a reactive read. */
  const folderIn = (directory: string | undefined): Folder | undefined => {
    foldersChanged();
    return folders.get(directory ?? "");
  };

  function hostFor(directory: string | undefined): RpcLocationHost {
    return directory
      ? { location: { directory }, data: {}, locationOptional: true }
      : { data: {}, locationOptional: true };
  }

  function folderFor(directory: string | undefined): Folder {
    const key = directory ?? "";
    const existing = folders.get(key);
    if (existing) return existing;
    const clientHost: ClientHost = {
      ...hostFor(directory),
      get client() {
        return host.client();
      },
      // Events name the folder they are about; without one, the folder the server uses is
      // unknown here, so that folder gets its updates from the poll alone.
      acceptsEventFrom: (location) => directory !== undefined && location?.directory === directory,
    };
    const [failure, setFailure] = createSignal<GuiQuotaFailure | undefined>(undefined);
    const folder: Folder = {
      quota: createQuotaClient(
        createSignal,
        clientHost,
        (snapshot) => {
          setFailure(undefined);
          host.onSnapshot?.(snapshot, directory);
        },
        (error) => setFailure(failureOf(error)),
      ),
      failure,
      clearFailure: () => setFailure(undefined),
      watchers: 0,
    };
    folders.set(key, folder);
    changeFolders();
    return folder;
  }

  /** Forgets the folder once the current update ends, unless something watches it by then. */
  function forgetLater(key: string, folder: Folder): void {
    void Promise.resolve().then(() => {
      if (folder.watchers > 0 || folders.get(key) !== folder) return;
      folders.delete(key);
      changeFolders();
    });
  }

  function start(folder: Folder): void {
    const client = host.client();
    folder.clearFailure();
    const stopQuota = folder.quota.start();
    const check = setInterval(() => {
      if (host.client() === client) return;
      stop(folder);
      start(folder);
    }, CLIENT_CHECK_MS);
    folder.stop = () => {
      clearInterval(check);
      stopQuota();
    };
  }

  function stop(folder: Folder): void {
    folder.stop?.();
    folder.stop = undefined;
  }

  const rpc = () => host.client().rpc(QuotaRpc);
  async function call<T>(
    invoke: (options: QuotaRpcCallOptions) => Promise<T>,
    location = hostFor(host.directory()),
  ) {
    const options = quotaCallOptions(location);
    try {
      return await invoke(options);
    } finally {
      options.cancelTimeout?.();
    }
  }

  return {
    snapshot: (directory, sessionID) => folderIn(directory)?.quota.snapshot(sessionID),
    failure: (directory) => folderIn(directory)?.failure(),

    watch(directory, sessionID) {
      const key = directory ?? "";
      const folder = folderFor(directory);
      folder.watchers += 1;
      if (folder.watchers === 1) start(folder);
      const unwatchQuota = folder.quota.watch(sessionID);
      let unwatched = false;
      return () => {
        if (unwatched) return;
        unwatched = true;
        unwatchQuota();
        folder.watchers -= 1;
        if (folder.watchers > 0) return;
        stop(folder);
        // A folder nothing watches is forgotten; watching it again asks the server afresh.
        forgetLater(key, folder);
      };
    },

    async refresh(directory, sessionID, reason = "manual") {
      await folderFor(directory).quota.refresh(reason, sessionID);
    },

    usage: async (query, directory) =>
      (await call((options) => rpc().usage(query, options), hostFor(directory))).report,
    downloadPrices: () => call((options) => rpc().downloadPrices({}, options)),
    settings: () => call((options) => rpc().settings({}, options)),
    saveSettings: (input) => call((options) => rpc().saveSettings(input, options)),
    settingsSchema: () => call((options) => rpc().settingsSchema({}, options)),
    status: async (sessionID) =>
      (await call((options) => rpc().status(sessionID ? { sessionID } : {}, options))).text,
    notices: async () => (await call((options) => rpc().noticeList({}, options))).notices,
  };
}
