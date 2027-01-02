/**
 * The TUI's quota data: each folder's last snapshot, kept in signals so every surface
 * redraws when it changes. It asks the server over the quota RPC (`snapshot` when a surface
 * shows, `refresh` after a turn), applies every `changed` event, and asks again every minute
 * in case an event was missed. Nothing reaches OpenCode until a surface shows or a turn ends.
 *
 * Answers can arrive out of order. The newest snapshot per credential source wins; a snapshot
 * from a new `serverId` for the same folder always wins, as its revisions start over, and from
 * then on that folder's old server is ignored. Each folder keeps its own server and snapshots
 * when global tabs switch between folders. A session's model follows its newest revision;
 * its token totals come from the latest call about it.
 *
 * Every TUI on a shared background service hears the `changed` events of every folder, and each
 * folder's server plugin has its own `serverId`. A TUI takes only the events of its current
 * folder (`ownFolderEvents`). Calls keep the folder they named, even if a tab switches before
 * the answer arrives; events name the folder they update.
 */

import type { QuotaSnapshot } from "../core/types.js";
import { sanitizeDisplayText } from "../lib/display-sanitize.js";
import type { SignalFactory } from "../lib/signal.js";
import {
  QuotaRpc,
  type QuotaRpcRefreshInput,
  type QuotaRpcRefreshReason,
  type QuotaRpcSnapshotOutput,
} from "../rpc.js";

const POLL_INTERVAL_MS = 60_000;
const RPC_TIMEOUT_MS = 60_000;
const POLL_ABORT_GRACE_MS = 1_000;
/**
 * Short bounded backoff when OpenCode answers `rpc.unavailable` while a newly booted or
 * hourly-evicted Location is still registering the server plugin's RPC methods.
 */
const RPC_UNAVAILABLE_RETRY_DELAYS_MS = [300, 700, 1500] as const;
/** Expire old sessions outside the most recently read unwatched sessions; always keep watched ones. */
const SESSION_VIEW_KEEP_MS = 5 * 60_000;
const SESSION_VIEW_KEEP_COUNT = 20;

/** Without `location`, OpenCode runs the call in its server's own folder. */
export type QuotaRpcCallOptions = {
  location?: { directory: string };
  signal: AbortSignal;
  cancelTimeout?: () => void;
};

type Methods = (typeof QuotaRpc)["methods"];
/** The type a method's schema carries for TypeScript (`schema<T>` in `rpc.ts`). */
type Carried<Schema> = Schema extends { "~standard": { types?: infer Types } }
  ? NonNullable<Types> extends { output: infer T }
    ? T
    : never
  : never;

/** The quota RPC as OpenCode's TUI client offers it: every method of `QuotaRpc`, and its event. */
export type QuotaRpcClient = {
  [Name in keyof Methods]: (
    input: Carried<Methods[Name]["input"]>,
    options: QuotaRpcCallOptions,
  ) => Promise<Carried<Methods[Name]["output"]>>;
} & {
  events: {
    on(
      name: "changed",
      handler: (event: { location?: { directory: string }; data: QuotaRpcSnapshotOutput }) => void,
      options?: { signal?: AbortSignal },
    ): () => void;
  };
};

/**
 * Where a quota RPC call goes: the TUI's folder. A GUI window (`../gui/`) has a folder only while
 * it shows a session, so it sets `locationOptional`.
 */
export type RpcLocationHost = {
  location?: { directory: string };
  data: { location?: { default: () => { directory: string } } };
  /** True when a call without a folder goes to the server's own folder instead of failing. */
  locationOptional?: boolean;
};

/** What the client needs from the TUI context (or a GUI window). */
export type ClientHost = RpcLocationHost & {
  client: { rpc: (definition: typeof QuotaRpc) => QuotaRpcClient };
  /**
   * When set, a `changed` event is applied only if this answers true for the folder it came from.
   * The TUI and a GUI window hear the events of every folder of their server, so each keeps its
   * folder's only.
   */
  acceptsEventFrom?: (location: { directory: string } | undefined) => boolean;
};

function hostLocation(host: RpcLocationHost): { directory: string } | undefined {
  return host.location ?? host.data.location?.default();
}

/**
 * The `acceptsEventFrom` of a TUI: only events from the folder its calls name, read when each
 * event arrives. An event that names no folder is dropped; the minute poll still updates.
 */
export function ownFolderEvents(
  host: RpcLocationHost,
): (location: { directory: string } | undefined) => boolean {
  return (location) => {
    const own = hostLocation(host);
    return own !== undefined && location?.directory === own.directory;
  };
}

function timeoutSignal(ms: number): QuotaRpcCallOptions {
  if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
    return { signal: AbortSignal.timeout(ms) };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  const cancelTimeout = () => clearTimeout(timer);
  controller.signal.addEventListener("abort", cancelTimeout, { once: true });
  return { signal: controller.signal, cancelTimeout };
}

/**
 * Each call names the TUI's folder, so the server uses that folder's settings, and gives up
 * after a minute. The RPC client itself is made per call, never during setup.
 */
export function quotaCallOptions(host: RpcLocationHost): QuotaRpcCallOptions {
  const location = hostLocation(host);
  if (location) return { location, ...timeoutSignal(RPC_TIMEOUT_MS) };
  if (host.locationOptional) return timeoutSignal(RPC_TIMEOUT_MS);
  throw new Error("OpenCode gave the TUI no location");
}

/** What a snapshot says only about one session. */
type SessionPart = Pick<
  QuotaSnapshot,
  "currentModelProviderIds" | "currentModelRowPrefixes" | "sessionTokens" | "sourceScope"
>;

type SessionRead = { atMs: number };

type FolderState = {
  latest?: QuotaSnapshot;
  sources: Record<string, QuotaSnapshot>;
  defaultScope?: string;
  retiredServers: Set<string>;
};

export type QuotaClient = {
  /** The current folder's latest snapshot with what is known about `sessionID`; undefined before its first answer. */
  snapshot(sessionID?: string): QuotaSnapshot | undefined;
  /** The Home notice line ("" when there is none). */
  homeLine(): string;
  /** A surface shows `sessionID`: load its part now and on every poll until the returned stop. */
  watch(sessionID?: string): () => void;
  /** Loads the Home notice line now and on every poll until the returned stop. */
  watchHome(): () => void;
  /** Asks the server to refresh; answers the new snapshot, or undefined when the call failed. */
  refresh(reason: QuotaRpcRefreshReason, sessionID?: string): Promise<QuotaSnapshot | undefined>;
  /**
   * Starts the minute poll and allows the `changed` subscription, made with the first call;
   * the returned function stops both and drops the answers to calls made before it.
   */
  start(): () => void;
};

/** RPC calls reject with a plain `{ type, message }` object, not an Error. */
export function rpcErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "object" && error !== null && "message" in error) {
    return String(error.message);
  }
  return String(error);
}

/** The toast for a failed call: its reason, cleaned for the terminal. */
export function errorToast(error: unknown, title = "OpenCode Quota") {
  const message = sanitizeDisplayText(rpcErrorMessage(error));
  return { variant: "error", title, message } as const;
}

/** True when OpenCode answered `rpc.unavailable` (no server plugin registered the quota RPC). */
export function isRpcUnavailable(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "type" in error &&
    error.type === "rpc.unavailable"
  );
}

export function reportFailure(error: unknown): void {
  // OpenCode answers rpc.unavailable when no server plugin registered the quota RPC here.
  const hint = isRpcUnavailable(error)
    ? " (OpenCode Quota's server plugin is not loaded for this folder)"
    : "";
  console.warn(`[opencode-quota] failed to load quota: ${rpcErrorMessage(error)}${hint}`);
}

/**
 * @param onSnapshot called with every snapshot the client takes (from any call or event), so
 *   toasts can announce new reset notices.
 * @param onFailure called when a `snapshot` or `refresh` call made since the last `start()`
 *   fails, so a GUI window can say why it shows nothing or an older snapshot. A call made
 *   through an earlier `host.client` (a server since restarted) reports nothing here.
 */
export function createQuotaClient(
  createSignal: SignalFactory,
  host: ClientHost,
  onSnapshot: (snapshot: QuotaSnapshot) => void = () => {},
  onFailure: (error: unknown) => void = () => {},
): QuotaClient {
  const [folders, setFolders] = createSignal<Record<string, FolderState>>({});
  const [sessions, setSessions] = createSignal<Record<string, SessionPart>>({});
  const [homeLine, setHomeLine] = createSignal("");
  /** Sessions on screen, with how many surfaces show each. */
  const watched = new Map<string, number>();
  /** Surfaces on screen without a session (the status line on Home). */
  let globalWatchers = 0;
  let homeWatchers = 0;
  let running = false;
  /** Numbers every call; session token totals come only from a later call than the last one. */
  let calls = 0;
  const sessionCalls = new Map<string, number>();
  const sessionRevisions = new Map<string, { serverId: string; revision: number }>();
  /** Least recently read first, including reads in the same millisecond. */
  const sessionReads = new Map<string, SessionRead>();
  /** Bumped when the TUI stops: answers to calls made before then are dropped. */
  let mount = 0;
  /** Snapshot calls on their way, by session ("" for none), with their call numbers. */
  const loading = new Map<string, number>();
  /** In-flight `notices` call number (0 when idle), keeping retries single-flight. */
  let loadingHomeLine = 0;
  /**
   * Directories where a full `rpc.unavailable` retry burst already exhausted since mount or the
   * last successful call. Subsequent polls probe once until a call succeeds and re-arms the burst.
   */
  const unavailableExhausted = new Set<string>();
  // A watch must not subscribe its caller to the reactive folder map while starting a call.
  const restarts = new Map<string, number>();
  /** Cancels pending attempt, grace and retry timers immediately on `stop()`. */
  const retryCancels = new Set<() => void>();
  /** The `changed` subscription while running, made with the first snapshot call. */
  let events: AbortController | undefined;

  const rpc = () => host.client.rpc(QuotaRpc);

  function waitForRetry(delayMs: number, at: number): Promise<boolean> {
    if (at !== mount) return Promise.resolve(false);
    return new Promise((resolve) => {
      const cancel = () => {
        clearTimeout(timer);
        retryCancels.delete(cancel);
        resolve(false);
      };
      const timer = setTimeout(() => {
        retryCancels.delete(cancel);
        resolve(at === mount);
      }, delayMs);
      retryCancels.add(cancel);
    });
  }

  // Give the transport time to report its own abort error. If it ignores the signal,
  // settle the race once so neither a late answer nor a late error reaches the client.
  async function pollAttempt<T extends object>(
    signal: AbortSignal,
    pending: Promise<T>,
  ): Promise<T | undefined> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let abandon!: () => void;
    const abandoned = new Promise<undefined>((resolve) => {
      abandon = () => resolve(undefined);
    });
    const onAbort = () => {
      timer = setTimeout(abandon, POLL_ABORT_GRACE_MS);
    };
    const cancel = () => {
      signal.removeEventListener("abort", onAbort);
      clearTimeout(timer);
      retryCancels.delete(cancel);
      abandon();
    };
    retryCancels.add(cancel);
    if (signal.aborted) onAbort();
    else signal.addEventListener("abort", onAbort, { once: true });
    try {
      return await Promise.race([pending, abandoned]);
    } finally {
      cancel();
    }
  }

  type RetryOutcome<T> =
    | { status: "ok"; value: T; directory: string }
    | { status: "cancelled" }
    | { status: "error"; error: unknown };

  async function runWithUnavailableRetry<T extends object>(
    at: number,
    invoke: (options: QuotaRpcCallOptions) => Promise<T>,
    mode: "poll" | "refresh" = "refresh",
  ): Promise<RetryOutcome<T>> {
    let initialOptions: QuotaRpcCallOptions;
    try {
      initialOptions = quotaCallOptions(host);
    } catch (error) {
      if (at !== mount) return { status: "cancelled" };
      return { status: "error", error };
    }
    const directory = initialOptions.location?.directory ?? "";
    // A changed event can announce the next server before a reconnect signal arrives.
    const generation = restarts.get(directory);
    const allowBurst = !unavailableExhausted.has(directory);
    const maxRetries = allowBurst ? RPC_UNAVAILABLE_RETRY_DELAYS_MS.length : 0;
    for (let attempt = 0; ; attempt += 1) {
      const options =
        attempt === 0
          ? initialOptions
          : {
              ...(initialOptions.location ? { location: initialOptions.location } : {}),
              ...timeoutSignal(RPC_TIMEOUT_MS),
            };
      const { cancelTimeout } = options;
      if (cancelTimeout) retryCancels.add(cancelTimeout);
      try {
        let value: T;
        try {
          const pending = invoke(options);
          const result =
            mode === "poll" ? await pollAttempt(options.signal, pending) : await pending;
          if (result === undefined) return { status: "cancelled" };
          value = result;
        } finally {
          if (cancelTimeout) {
            cancelTimeout();
            retryCancels.delete(cancelTimeout);
          }
        }
        if (at !== mount) return { status: "cancelled" };
        unavailableExhausted.delete(directory);
        return { status: "ok", value, directory };
      } catch (error) {
        if (at !== mount) return { status: "cancelled" };
        if (generation !== restarts.get(directory)) return { status: "cancelled" };
        if (!isRpcUnavailable(error)) return { status: "error", error };
        if (attempt >= maxRetries) {
          if (allowBurst) unavailableExhausted.add(directory);
          return { status: "error", error };
        }
        if (unavailableExhausted.has(directory)) return { status: "error", error };
        const continued = await waitForRetry(RPC_UNAVAILABLE_RETRY_DELAYS_MS[attempt]!, at);
        if (!continued) return { status: "cancelled" };
        if (unavailableExhausted.has(directory)) return { status: "error", error };
      }
    }
  }

  function forgetInactiveSessions(): void {
    const cutoff = Date.now() - SESSION_VIEW_KEEP_MS;
    const expired: string[] = [];
    let recent = 0;
    for (const [id, read] of [...sessionReads].reverse()) {
      if (watched.has(id)) continue;
      recent += 1;
      if (recent <= SESSION_VIEW_KEEP_COUNT || read.atMs > cutoff) continue;
      sessionReads.delete(id);
      sessionCalls.delete(id);
      sessionRevisions.delete(id);
      expired.push(id);
    }
    if (expired.length === 0) return;
    setSessions((all) => {
      const kept = { ...all };
      for (const id of expired) delete kept[id];
      return kept;
    });
  }

  function readSession(sessionID?: string): SessionRead | undefined {
    forgetInactiveSessions();
    if (!sessionID) return undefined;
    const read = sessionReads.get(sessionID) ?? { atMs: Date.now() };
    read.atMs = Date.now();
    sessionReads.delete(sessionID);
    sessionReads.set(sessionID, read);
    return read;
  }

  /** `call` numbers the request a session's part came from. */
  function apply(
    snapshot: QuotaSnapshot,
    directory: string,
    session?: { id?: string; call: number; notices?: boolean; read?: SessionRead },
  ): void {
    unavailableExhausted.delete(directory);
    forgetInactiveSessions();
    const {
      sessionID: snapshotSessionID,
      currentModelProviderIds,
      currentModelRowPrefixes,
      sessionTokens,
      ...shared
    } = snapshot;
    const folder = {
      ...(folders()[directory] ?? { sources: {}, retiredServers: new Set<string>() }),
    };
    if (folder.retiredServers.has(shared.serverId)) return;
    // Revisions compare only within one folder's current server.
    const current = folder.latest;
    if (current && current.serverId !== shared.serverId) {
      restarts.set(directory, (restarts.get(directory) ?? 0) + 1);
      folder.retiredServers.add(current.serverId);
      folder.sources = {};
    }
    const scope = shared.sourceScope ?? "";
    const previous = folder.sources[scope];
    setFolders((all) => ({
      ...all,
      [directory]: {
        ...folder,
        latest:
          !current || current.serverId !== shared.serverId || current.revision < shared.revision
            ? shared
            : current,
        sources:
          !previous || previous.revision < shared.revision
            ? { ...folder.sources, [scope]: shared }
            : folder.sources,
        defaultScope: session && !session.id ? scope : folder.defaultScope,
      },
    }));
    const sessionID = session?.id ?? snapshotSessionID;
    // An old event or a late answer cannot recreate an expired session's records.
    const read = sessionID ? sessionReads.get(sessionID) : undefined;
    if (sessionID && read && (!session || session.read === read)) {
      const newerCall = session && session.call > (sessionCalls.get(sessionID) ?? 0);
      const model = sessionRevisions.get(sessionID);
      const newerModel =
        !model || model.serverId !== shared.serverId || shared.revision > model.revision;
      if (newerCall) sessionCalls.set(sessionID, session.call);
      if (newerModel) {
        sessionRevisions.set(sessionID, { serverId: shared.serverId, revision: shared.revision });
      }
      setSessions((all) => ({
        ...all,
        [sessionID]: {
          ...(model?.serverId === shared.serverId ? all[sessionID] : {}),
          ...(newerModel
            ? { sourceScope: shared.sourceScope, currentModelProviderIds, currentModelRowPrefixes }
            : {}),
          ...(newerCall ? { sessionTokens } : {}),
        },
      }));
    }
    // Settings are shared; reset notices, like rows, belong only to sources this TUI uses.
    const active = [...watched.keys()].some(
      (id) => sessions()[id] && (sessions()[id].sourceScope ?? "") === scope,
    );
    const requested =
      session?.notices && (!session.id || (sessions()[session.id]?.sourceScope ?? "") === scope);
    onSnapshot(
      requested ||
        active ||
        (globalWatchers > 0 && scope === (folders()[directory]?.defaultScope ?? ""))
        ? snapshot
        : { ...snapshot, resetNotices: [] },
    );
  }

  function subscribe(): void {
    if (!running || events) return;
    events = new AbortController();
    const signal = events.signal;
    try {
      rpc().events.on(
        "changed",
        (event) => {
          if (signal.aborted) return;
          if (host.acceptsEventFrom && !host.acceptsEventFrom(event.location)) return;
          apply(
            event.data.snapshot,
            event.location?.directory ?? hostLocation(host)?.directory ?? "",
          );
        },
        { signal },
      );
    } catch (error) {
      // The poll still updates every minute.
      reportFailure(error);
    }
  }

  function load(sessionID?: string): void {
    // The sidebar and the status line of one session ask together; one call answers both.
    const key = sessionID ?? "";
    if (loading.has(key)) return;
    const read = readSession(sessionID);
    const call = ++calls;
    const at = mount;
    const client = host.client;
    loading.set(key, call);
    subscribe();
    void runWithUnavailableRetry(
      at,
      (options) => client.rpc(QuotaRpc).snapshot(sessionID ? { sessionID } : {}, options),
      "poll",
    )
      .then((outcome) => {
        if (at !== mount) return;
        if (outcome.status === "ok") {
          apply(outcome.value.snapshot, outcome.directory, { id: sessionID, call, read });
        } else if (outcome.status === "error") {
          if (host.client === client) onFailure(outcome.error);
          reportFailure(outcome.error);
        }
      })
      .finally(() => {
        if (loading.get(key) === call) loading.delete(key);
      });
  }

  function loadHomeLine(): void {
    if (loadingHomeLine > 0) return;
    const call = ++calls;
    const at = mount;
    const client = host.client;
    loadingHomeLine = call;
    void runWithUnavailableRetry(at, (options) => client.rpc(QuotaRpc).notices({}, options), "poll")
      .then((outcome) => {
        if (at !== mount) return;
        if (outcome.status === "ok") setHomeLine(outcome.value.homeLine);
        else if (outcome.status === "error") reportFailure(outcome.error);
      })
      .finally(() => {
        if (loadingHomeLine === call) loadingHomeLine = 0;
      });
  }

  function snapshot(
    sessionID?: string,
    directory = hostLocation(host)?.directory ?? "",
  ): QuotaSnapshot | undefined {
    const folder = folders()[directory];
    const shared = folder?.latest;
    if (!shared) return undefined;
    // Track the session signal even before the first answer records its server revision.
    const cachedPart = sessionID ? sessions()[sessionID] : undefined;
    const part =
      sessionID && sessionRevisions.get(sessionID)?.serverId === shared.serverId
        ? cachedPart
        : undefined;
    const read = sessionID ? sessionReads.get(sessionID) : undefined;
    if (sessionID && read) {
      read.atMs = Date.now();
      sessionReads.delete(sessionID);
      sessionReads.set(sessionID, read);
    }
    if (sessionID && !part && shared.sourceScope) return undefined;
    const scope = part
      ? (part.sourceScope ?? "")
      : (folder.defaultScope ?? shared.sourceScope ?? "");
    const source = folder.sources[scope];
    if (!source) return undefined;
    const { sourceScope: _scope, ...common } = shared;
    return {
      ...common,
      providers: source.providers,
      resetNotices: source.resetNotices,
      ...(source.sourceScope ? { sourceScope: source.sourceScope } : {}),
      ...(part ? { ...part, sessionID } : {}),
    };
  }

  function poll(): void {
    forgetInactiveSessions();
    if (globalWatchers > 0) load();
    for (const sessionID of watched.keys()) load(sessionID);
    if (homeWatchers > 0) loadHomeLine();
  }

  return {
    snapshot,
    homeLine,

    watch(sessionID) {
      if (!sessionID) {
        globalWatchers += 1;
        load();
        return () => {
          globalWatchers -= 1;
        };
      }
      watched.set(sessionID, (watched.get(sessionID) ?? 0) + 1);
      load(sessionID);
      return () => {
        const count = (watched.get(sessionID) ?? 1) - 1;
        if (count > 0) watched.set(sessionID, count);
        else watched.delete(sessionID);
      };
    },

    watchHome() {
      homeWatchers += 1;
      loadHomeLine();
      return () => {
        homeWatchers -= 1;
      };
    },

    async refresh(reason, sessionID) {
      const read = readSession(sessionID);
      const call = ++calls;
      const at = mount;
      const client = host.client;
      const input: QuotaRpcRefreshInput = sessionID ? { reason, sessionID } : { reason };
      subscribe();
      const outcome = await runWithUnavailableRetry(at, (options) =>
        client.rpc(QuotaRpc).refresh(input, options),
      );
      if (at !== mount || outcome.status === "cancelled") return undefined;
      if (outcome.status === "error") {
        if (host.client === client) onFailure(outcome.error);
        reportFailure(outcome.error);
        return undefined;
      }
      apply(outcome.value.snapshot, outcome.directory, {
        id: sessionID,
        call,
        notices: true,
        read,
      });
      return snapshot(sessionID, outcome.directory);
    },

    start() {
      running = true;
      // After a reconnect, the surfaces already on screen ask again at once.
      poll();
      const timer = setInterval(poll, POLL_INTERVAL_MS);
      let stopped = false;
      return () => {
        if (stopped) return;
        stopped = true;
        running = false;
        mount += 1;
        for (const cancel of retryCancels) cancel();
        retryCancels.clear();
        unavailableExhausted.clear();
        loading.clear();
        loadingHomeLine = 0;
        events?.abort();
        events = undefined;
        clearInterval(timer);
      };
    },
  };
}
