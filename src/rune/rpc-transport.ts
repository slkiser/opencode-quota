import type { QuotaRpcClient, QuotaRpcCallOptions } from "../client/quota-client.js";
import type { QuotaSnapshot } from "../core/types.js";
import { isRecord } from "../lib/json-guards.js";
import { QUOTA_RPC_ID } from "../rpc.js";
import type { RuneSignal, RuneEvent, RuneServer } from "./host-types.js";

export type Scope = { server?: string; directory?: string; sessionID?: string };
type Method = Exclude<keyof QuotaRpcClient, "events">;

/** Desktop names its own server "local"; older windows also call it "sidecar". */
export function targetServer(server?: string | null): string {
  return server == null || server === "local" || server === "sidecar" ? "local" : server;
}

function snapshotFor(value: unknown, scope: Scope): value is QuotaSnapshot {
  return (
    isRecord(value) &&
    typeof value.serverId === "string" &&
    Number.isFinite(value.revision) &&
    Array.isArray(value.providers) &&
    Array.isArray(value.resetNotices) &&
    (value.sessionID === undefined || value.sessionID === scope.sessionID)
  );
}

/** OnEvent allocates a host signal. Reuse each prefix across route and connection changes. */
export function localEvents(server: RuneServer) {
  const signals = new Map<string, RuneSignal<RuneEvent>>();
  function onServer(
    type: string,
    serverKey: string,
    receive: (data: Record<string, unknown>, directory?: string) => void,
  ) {
    const target = targetServer(serverKey);
    const key = target + ":" + type;
    let signal = signals.get(key);
    if (!signal) {
      signal = server.OnEvent(type, { server: target });
      signals.set(key, signal);
    }
    const connection = signal.Connect((event) => {
      if (event.serverId !== target || event.type !== type || !isRecord(event.data)) return;
      receive(event.data, event.directory);
    });
    return () => connection.Disconnect();
  }
  function listen(type: string, scope: Scope, receive: (data: Record<string, unknown>) => void) {
    if (!scope.directory) return () => {};
    return onServer(type, targetServer(scope.server), (payload, directory) => {
      // Session events identify the session, often with no folder at all. RPC changes
      // are folder-scoped. Reject conflicting locations even on a nested turn payload.
      const turn = type.startsWith("session.");
      const data =
        turn && payload.sessionID == null && isRecord(payload.data) ? payload.data : payload;
      if (directory !== undefined && directory !== scope.directory) return;
      for (const location of [payload.eventLocation, data.eventLocation]) {
        if (
          location !== undefined &&
          (!isRecord(location) || location.directory !== scope.directory)
        )
          return;
      }
      if (turn) {
        if (!scope.sessionID || data.sessionID !== scope.sessionID) return;
      } else if (directory === undefined && data.eventLocation === undefined) return;
      receive(data);
    });
  }
  return Object.assign(listen, { onServer });
}

export function localClient(
  server: RuneServer,
  listen: ReturnType<typeof localEvents>,
  scope: Scope,
  captureSnapshot?: () => (snapshot: QuotaSnapshot) => void,
) {
  async function call<T>(method: Method, input: unknown, options: QuotaRpcCallOptions): Promise<T> {
    const capture = method === "snapshot" || method === "refresh" ? captureSnapshot?.() : undefined;
    const response = await server.RpcAsync(QUOTA_RPC_ID, method, input, {
      server: targetServer(scope.server),
      timeout: 60,
      ...(scope.directory ? { directory: scope.directory } : {}),
    });
    if (options.signal.aborted) throw new Error("Quota request timed out");
    const body = response.json;
    if (!response.ok) {
      if (isRecord(body) && typeof body.type === "string") throw body;
      throw new Error(response.error || `Quota request failed (${response.status})`);
    }
    if (!isRecord(body) || !("output" in body)) throw new Error("Missing quota response");
    const output = body.output;
    if (method === "snapshot" || method === "refresh") {
      if (!isRecord(output) || !snapshotFor(output.snapshot, scope))
        throw new Error("Invalid quota snapshot");
      capture?.(output.snapshot);
    }
    return output as T;
  }

  const rpc: QuotaRpcClient = {
    snapshot: (input, options) => call("snapshot", input, options),
    refresh: (input, options) => call("refresh", input, options),
    notices: (input, options) => call("notices", input, options),
    noticeList: (input, options) => call("noticeList", input, options),
    status: (input, options) => call("status", input, options),
    usage: (input, options) => call("usage", input, options),
    downloadPrices: (input, options) => call("downloadPrices", input, options),
    settings: (input, options) => call("settings", input, options),
    saveSettings: (input, options) => call("saveSettings", input, options),
    settingsSchema: (input, options) => call("settingsSchema", input, options),
    events: {
      on(name, handler, options) {
        const stop = listen(`rpc.${QUOTA_RPC_ID}.${name}`, scope, (data) => {
          if (scope.directory && snapshotFor(data.snapshot, scope)) {
            handler({
              location: { directory: scope.directory },
              data: { snapshot: data.snapshot },
            });
          }
        });
        options?.signal?.addEventListener("abort", stop, { once: true });
        return stop;
      },
    },
  };
  return { rpc: () => rpc };
}
