import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import type { QuotaSnapshot } from "../src/core/types.js";
import { createQuotaClient, ownFolderEvents } from "../src/tui/client.js";

const NOW = Date.parse("2026-10-10T12:00:00.000Z");

function snapshot(revision: number, input = 0, serverId = "server-1"): QuotaSnapshot {
  return {
    version: 6,
    providers: [],
    resetNotices: [],
    generatedAtMs: NOW,
    serverId,
    revision,
    sessionTokens: { input, cachedInput: 0, output: 0 },
  };
}

/** A quota RPC whose calls wait until the test answers them, oldest first or not. */
function fakeRpc(own?: { directory: string }) {
  const waiting: Array<(snapshot: QuotaSnapshot) => void> = [];
  const call = () =>
    new Promise<{ snapshot: QuotaSnapshot }>((resolve) =>
      waiting.push((answer) => resolve({ snapshot: answer })),
    );
  let changed: (snapshot: QuotaSnapshot, directory?: string) => void = () => {};
  const rpc = {
    snapshot: vi.fn(call),
    refresh: vi.fn(call),
    notices: vi.fn(async () => ({ homeLine: "" })),
    command: vi.fn(),
    events: {
      on: vi.fn(
        (
          _name: string,
          handler: (event: {
            location?: { directory: string };
            data: { snapshot: QuotaSnapshot };
          }) => void,
        ) => {
          changed = (answer, directory) =>
            handler({
              ...(directory ? { location: { directory } } : {}),
              data: { snapshot: answer },
            });
          return () => {};
        },
      ),
    },
  };
  const host = {
    location: { directory: process.cwd() },
    data: {},
    client: { rpc: () => rpc },
  };
  const client = createQuotaClient(
    own ? { ...host, acceptsEventFrom: ownFolderEvents(host) } : host,
  );
  return {
    client,
    host,
    rpc,
    answer: (index: number, answer: QuotaSnapshot) => waiting[index]?.(answer),
    changed: (answer: QuotaSnapshot, directory?: string) => changed(answer, directory),
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("TUI quota client", () => {
  afterEach(() => vi.useRealTimers());

  it("keeps the snapshot with the highest revision, even one built in the same millisecond", async () => {
    const { client, answer, changed } = fakeRpc();
    const stop = client.start();
    client.watch();
    changed(snapshot(2));
    answer(0, snapshot(1));
    await settle();
    expect(client.snapshot()?.revision).toBe(2);
    stop();
  });

  it("takes the snapshots of a restarted server, whose revisions start over", async () => {
    const { client, changed } = fakeRpc();
    const stop = client.start();
    client.watch();
    changed(snapshot(5));
    changed(snapshot(1, 0, "server-2"));
    await settle();
    expect(client.snapshot()).toMatchObject({ serverId: "server-2", revision: 1 });
    changed(snapshot(2, 0, "server-2"));
    changed(snapshot(1, 0, "server-2"));
    expect(client.snapshot()).toMatchObject({ serverId: "server-2", revision: 2 });
    stop();
  });

  it("applies folder A again after a folder B answer, keeping revisions and sessions separate", async () => {
    const { client, host, answer, changed } = fakeRpc();
    const stop = client.start();
    const folderA = host.location;
    for (const [index, directory, serverId, revision] of [
      [0, folderA.directory, "server-a", 5],
      [1, "/folder-b", "server-b", 50],
      [2, folderA.directory, "server-a", 6],
    ] as const) {
      host.location = { directory };
      const unwatch = client.watch(`session-${index}`);
      const value = { ...snapshot(revision, index, serverId), sourceScope: "shared-scope" };
      answer(index, value);
      await settle();
      expect(client.snapshot(`session-${index}`)).toMatchObject(value);
      unwatch();
    }
    changed({ ...snapshot(4, 99, "server-a"), sourceScope: "shared-scope" });
    expect(client.snapshot("session-0")).toMatchObject(snapshot(6, 0, "server-a"));
    host.location = { directory: "/folder-b" };
    expect(client.snapshot("session-1")).toMatchObject(snapshot(50, 1, "server-b"));
    stop();
  });

  it("retires only the restarted folder's old server and resets its model revisions", async () => {
    const { client, host, answer, changed } = fakeRpc();
    const stop = client.start();
    const folderA = host.location;
    for (const [index, directory, serverId, revision] of [
      [0, folderA.directory, "server-a", 50],
      [1, "/folder-b", "server-b", 60],
      [2, folderA.directory, "server-a-new", 1],
    ] as const) {
      host.location = { directory };
      const request = client.refresh("turn", directory);
      answer(index, {
        ...snapshot(revision, index, serverId),
        currentModelProviderIds: [serverId],
      });
      await request;
    }
    changed(snapshot(100, 99, "server-a"), folderA.directory);
    expect(client.snapshot(folderA.directory)).toMatchObject({
      serverId: "server-a-new",
      revision: 1,
      currentModelProviderIds: ["server-a-new"],
    });
    host.location = { directory: "/folder-b" };
    changed(snapshot(61, 0, "server-b"), "/folder-b");
    expect(client.snapshot("/folder-b")).toMatchObject({
      serverId: "server-b",
      revision: 61,
      currentModelProviderIds: ["server-b"],
    });
    stop();
  });

  it("asks again once a call outlives its time limit without settling", async () => {
    vi.useFakeTimers();
    const { client, rpc, answer } = fakeRpc();
    const stop = client.start();

    // OpenCode keeps this call open and never answers it.
    client.watch("ses_1");
    await vi.advanceTimersByTimeAsync(0);
    expect(rpc.snapshot).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(rpc.snapshot).toHaveBeenCalledTimes(1);

    // The minute polls after the time limit ask again.
    await vi.advanceTimersByTimeAsync(90_000);
    expect(rpc.snapshot).toHaveBeenCalledTimes(2);
    answer(1, snapshot(2));
    await vi.advanceTimersByTimeAsync(0);
    expect(client.snapshot("ses_1")?.revision).toBe(2);

    // The stuck call's late answer does not undo the newer one.
    answer(0, snapshot(1));
    await vi.advanceTimersByTimeAsync(0);
    expect(client.snapshot("ses_1")?.revision).toBe(2);
    stop();
  });

  it("ignores a late error from a call released after its time limit", async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const onFailure = vi.fn();
    const pending: Array<{
      resolve: (value: { snapshot: QuotaSnapshot }) => void;
      reject: (error: unknown) => void;
    }> = [];
    const rpc = {
      snapshot: vi.fn(
        () =>
          new Promise<{ snapshot: QuotaSnapshot }>((resolve, reject) => {
            pending.push({ resolve, reject });
          }),
      ),
      refresh: vi.fn(),
      notices: vi.fn(async () => ({ homeLine: "" })),
      command: vi.fn(),
      events: { on: vi.fn(() => () => {}) },
    };
    const host = {
      location: { directory: process.cwd() },
      data: {},
      client: { rpc: () => rpc },
    };
    const client = createQuotaClient(host, undefined, onFailure);
    const stop = client.start();
    try {
      client.watch("ses_1");
      await vi.advanceTimersByTimeAsync(0);
      expect(rpc.snapshot).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(120_000);
      expect(rpc.snapshot).toHaveBeenCalledTimes(2);

      pending[1]!.resolve({ snapshot: snapshot(2) });
      await vi.advanceTimersByTimeAsync(0);
      expect(client.snapshot("ses_1")?.revision).toBe(2);

      pending[0]!.reject(new Error("Transport: socket closed"));
      await vi.advanceTimersByTimeAsync(0);
      expect(client.snapshot("ses_1")?.revision).toBe(2);
      expect(onFailure).not.toHaveBeenCalled();
      expect(warn).not.toHaveBeenCalled();
    } finally {
      stop();
      warn.mockRestore();
    }
  });

  it("asks again for Home notices after a call outlives its time limit and ignores its late error", async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const onFailure = vi.fn();
    const pending: Array<{
      resolve: (value: { homeLine: string }) => void;
      reject: (error: unknown) => void;
    }> = [];
    const rpc = {
      snapshot: vi.fn(),
      refresh: vi.fn(),
      notices: vi.fn(
        () =>
          new Promise<{ homeLine: string }>((resolve, reject) => {
            pending.push({ resolve, reject });
          }),
      ),
      command: vi.fn(),
      events: { on: vi.fn(() => () => {}) },
    };
    const host = {
      location: { directory: process.cwd() },
      data: {},
      client: { rpc: () => rpc },
    };
    const client = createQuotaClient(host, undefined, onFailure);
    const stop = client.start();
    try {
      client.watchHome();
      await vi.advanceTimersByTimeAsync(0);
      expect(rpc.notices).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(120_000);
      expect(rpc.notices).toHaveBeenCalledTimes(2);

      pending[1]!.resolve({ homeLine: "New notice" });
      await vi.advanceTimersByTimeAsync(0);
      expect(client.homeLine()).toBe("New notice");

      pending[0]!.reject(new Error("Transport: socket closed"));
      await vi.advanceTimersByTimeAsync(0);
      expect(client.homeLine()).toBe("New notice");
      expect(onFailure).not.toHaveBeenCalled();
      expect(warn).not.toHaveBeenCalled();
    } finally {
      stop();
      warn.mockRestore();
    }
  });

  it("ignores a late Home notice answer from a released call", async () => {
    vi.useFakeTimers();
    const pending: Array<(value: { homeLine: string }) => void> = [];
    const rpc = {
      snapshot: vi.fn(),
      refresh: vi.fn(),
      notices: vi.fn(
        () =>
          new Promise<{ homeLine: string }>((resolve) => {
            pending.push(resolve);
          }),
      ),
      command: vi.fn(),
      events: { on: vi.fn(() => () => {}) },
    };
    const host = {
      location: { directory: process.cwd() },
      data: {},
      client: { rpc: () => rpc },
    };
    const client = createQuotaClient(host);
    const stop = client.start();
    try {
      client.watchHome();
      await vi.advanceTimersByTimeAsync(0);
      expect(rpc.notices).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(120_000);
      expect(rpc.notices).toHaveBeenCalledTimes(2);

      pending[1]!({ homeLine: "New notice" });
      await vi.advanceTimersByTimeAsync(0);
      expect(client.homeLine()).toBe("New notice");

      pending[0]!({ homeLine: "Old notice" });
      await vi.advanceTimersByTimeAsync(0);
      expect(client.homeLine()).toBe("New notice");
    } finally {
      stop();
    }
  });

  it("keeps a late answer with the folder named when its call started", async () => {
    const { client, host, answer } = fakeRpc();
    const folderA = host.location;
    const first = client.refresh("turn", "session-a");
    host.location = { directory: "/folder-b" };
    const second = client.refresh("turn", "session-b");
    answer(1, snapshot(50, 2, "server-b"));
    await second;
    answer(0, snapshot(5, 1, "server-a"));
    expect(await first).toMatchObject(snapshot(5, 1, "server-a"));
    expect(client.snapshot("session-b")).toMatchObject(snapshot(50, 2, "server-b"));
    host.location = folderA;
    expect(client.snapshot("session-a")).toMatchObject(snapshot(5, 1, "server-a"));
  });

  it("keeps its own folder's server when another folder's server, on the same service, speaks", async () => {
    const own = process.cwd();
    const { client, answer, changed } = fakeRpc({ directory: own });
    const stop = client.start();
    client.watch("ses_1");
    changed(snapshot(5), own);
    changed(snapshot(1, 0, "server-2"), "/other/folder");
    changed(snapshot(1, 0, "server-2"));
    answer(0, snapshot(6, 300));
    await settle();
    expect(client.snapshot("ses_1")).toMatchObject({
      serverId: "server-1",
      revision: 6,
      sessionTokens: { input: 300 },
    });
    stop();
  });

  it("still follows a restarted server of its own folder", async () => {
    const own = process.cwd();
    const { client, changed } = fakeRpc({ directory: own });
    const stop = client.start();
    client.watch();
    changed(snapshot(5), own);
    changed(snapshot(1, 0, "server-2"), own);
    await settle();
    expect(client.snapshot()).toMatchObject({ serverId: "server-2", revision: 1 });
    stop();
  });

  it("ignores a late answer from the server it moved away from", async () => {
    const { client, answer, changed } = fakeRpc();
    const stop = client.start();
    const pending = client.refresh("turn", "ses_1");
    changed(snapshot(20));
    changed(snapshot(1, 0, "server-2"));
    answer(0, snapshot(21, 500));
    await pending;
    // Neither its snapshot nor what it says about the session is taken.
    const shown = client.snapshot("ses_1");
    expect([shown?.serverId, shown?.revision, shown?.sessionTokens]).toEqual([
      "server-2",
      1,
      undefined,
    ]);
    stop();
  });

  it("keeps a session's part from the latest call that asked about it", async () => {
    const { client, answer } = fakeRpc();
    const stop = client.start();
    const first = client.refresh("turn", "ses_1");
    const second = client.refresh("turn", "ses_1");
    answer(1, snapshot(2, 200));
    await second;
    answer(0, snapshot(3, 100));
    await first;
    expect(client.snapshot("ses_1")).toMatchObject({
      revision: 3,
      sessionTokens: { input: 200 },
    });
    stop();
  });

  it("keeps which custom sources serve a session's model to that session", async () => {
    const { client, answer } = fakeRpc();
    const stop = client.start();
    const prefixes = { "quota-providers": ["quota-providers.custom.alpha."] };
    const asked = client.refresh("turn", "ses_1");
    answer(0, { ...snapshot(2), currentModelRowPrefixes: prefixes });
    await asked;
    expect(client.snapshot("ses_1")?.currentModelRowPrefixes).toEqual(prefixes);
    expect(client.snapshot("ses_2")?.currentModelRowPrefixes).toBeUndefined();
    expect(client.snapshot()?.currentModelRowPrefixes).toBeUndefined();
    stop();
  });

  it("drops answers to calls made before the TUI stopped", async () => {
    const { client, rpc, answer, changed } = fakeRpc();
    const stop = client.start();
    client.watch("ses_1");
    stop();
    stop();
    answer(0, snapshot(1));
    changed(snapshot(2));
    await settle();
    expect(client.snapshot("ses_1")).toBeUndefined();

    // Started again, the surface still on screen asks again at once.
    const again = client.start();
    expect(rpc.snapshot).toHaveBeenCalledTimes(2);
    answer(1, snapshot(3));
    await settle();
    expect(client.snapshot("ses_1")?.revision).toBe(3);
    again();
  });

  it("expires inactive session data and ignores later events for those sessions", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    const { client, answer, changed } = fakeRpc();
    const stop = client.start();
    for (let index = 0; index < 100; index += 1) {
      const request = client.refresh("turn", `session-${index}`);
      answer(index, { ...snapshot(index + 1, index + 1), currentModelProviderIds: ["old"] });
      await request;
    }
    vi.setSystemTime(NOW + 4 * 60_000);
    changed({ ...snapshot(101), sessionID: "session-0", currentModelProviderIds: ["stale"] });
    vi.setSystemTime(NOW + 5 * 60_000);
    changed({ ...snapshot(102), sessionID: "session-0", currentModelProviderIds: ["stale"] });
    for (let index = 0; index < 80; index += 1) {
      expect(client.snapshot(`session-${index}`)?.sessionTokens).toBeUndefined();
      expect(client.snapshot(`session-${index}`)?.currentModelProviderIds).toBeUndefined();
    }
    for (let index = 80; index < 100; index += 1) {
      expect(client.snapshot(`session-${index}`)).toMatchObject({
        sessionTokens: { input: index + 1 },
        currentModelProviderIds: ["old"],
      });
    }
    // A new request restores all session fields from its answer.
    const reopened = client.refresh("turn", "session-0");
    answer(100, { ...snapshot(103, 300), currentModelProviderIds: ["new"] });
    await reopened;
    expect(client.snapshot("session-0")).toMatchObject({
      sessionTokens: { input: 300 },
      currentModelProviderIds: ["new"],
    });
    stop();
  });

  it("shows cached session data immediately when reopened after five minutes within the newest 20 unwatched sessions", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    const { client, rpc, answer, changed } = fakeRpc();
    const stop = client.start();
    const cached: QuotaSnapshot = {
      ...snapshot(1, 123),
      sourceScope: "session-scope",
      providers: [{ providerId: "copilot", label: "Session quota", refreshing: false, rows: [] }],
      currentModelProviderIds: ["copilot"],
      currentModelRowPrefixes: { copilot: ["copilot.premium."] },
    };
    const unwatch = client.watch("reopened");
    answer(0, cached);
    await settle();
    unwatch();
    for (let index = 0; index < 19; index += 1) {
      const request = client.refresh("turn", `session-${index}`);
      answer(index + 1, snapshot(index + 2));
      await request;
    }
    // Watched sessions do not use any of the 20 unwatched cache slots.
    const unwatchOther = client.watch("on-screen");
    answer(20, snapshot(21));
    await settle();
    vi.setSystemTime(NOW + 6 * 60_000);
    changed(snapshot(22));

    const unwatchReopened = client.watch("reopened");
    expect(rpc.snapshot).toHaveBeenLastCalledWith({ sessionID: "reopened" }, expect.anything());
    expect(client.snapshot("reopened")).toMatchObject({
      sourceScope: cached.sourceScope,
      providers: cached.providers,
      sessionTokens: cached.sessionTokens,
      currentModelProviderIds: cached.currentModelProviderIds,
      currentModelRowPrefixes: cached.currentModelRowPrefixes,
    });
    // The fresh answer is still pending when the cached fields above are read.
    answer(21, {
      ...cached,
      revision: 23,
      sessionTokens: { input: 456, cachedInput: 0, output: 0 },
    });
    await settle();
    expect(client.snapshot("reopened")?.sessionTokens?.input).toBe(456);
    unwatchReopened();
    unwatchOther();
    stop();
  });

  it("keeps the most recently read sessions even when their reads share a millisecond", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    const { client, answer, changed } = fakeRpc();
    const stop = client.start();
    for (let index = 0; index < 21; index += 1) {
      const request = client.refresh("turn", `session-${index}`);
      answer(index, snapshot(index + 1, index + 1));
      await request;
    }
    expect(client.snapshot("session-0")?.sessionTokens?.input).toBe(1);
    vi.setSystemTime(NOW + 6 * 60_000);
    changed(snapshot(22));
    expect(client.snapshot("session-0")?.sessionTokens?.input).toBe(1);
    expect(client.snapshot("session-1")?.sessionTokens).toBeUndefined();
    stop();
  });

  it("keeps every watched session until its last surface leaves, then expires it outside the newest 20", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    const { client, answer, changed } = fakeRpc();
    const stop = client.start();
    const unwatch = client.watch("active");
    const unwatchSecond = client.watch("active");
    answer(0, snapshot(1, 123));
    await settle();
    for (let index = 0; index < 20; index += 1) {
      const request = client.refresh("turn", `session-${index}`);
      answer(index + 1, snapshot(index + 2));
      await request;
    }
    unwatch();
    vi.setSystemTime(NOW + 6 * 60_000);
    changed({ ...snapshot(22), sessionID: "active", currentModelProviderIds: ["new"] });
    expect(client.snapshot("active")).toMatchObject({
      sessionTokens: { input: 123 },
      currentModelProviderIds: ["new"],
    });
    unwatchSecond();
    for (let index = 0; index < 20; index += 1) {
      client.snapshot(`session-${index}`);
    }
    vi.setSystemTime(NOW + 11 * 60_000);
    changed(snapshot(23));
    expect(client.snapshot("active")?.sessionTokens).toBeUndefined();
    stop();
  });

  it("does not let an expired request overwrite a reopened session, even with a higher revision", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    const { client, answer, changed } = fakeRpc();
    const stop = client.start();
    const old = client.refresh("turn", "reopened");
    for (let index = 0; index < 20; index += 1) {
      const request = client.refresh("turn", `session-${index}`);
      answer(index + 1, snapshot(1));
      await request;
    }
    vi.setSystemTime(NOW + 5 * 60_000);
    changed(snapshot(1));
    const fresh = client.refresh("turn", "reopened");
    answer(21, { ...snapshot(2, 200), currentModelProviderIds: ["fresh"] });
    await fresh;
    answer(0, { ...snapshot(3, 100), currentModelProviderIds: ["stale"] });
    await old;
    expect(client.snapshot("reopened")).toMatchObject({
      revision: 3,
      sessionTokens: { input: 200 },
      currentModelProviderIds: ["fresh"],
    });
    stop();
  });

  it("does not warn when in-flight quota calls reject after the TUI stops", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const onFailure = vi.fn();
    let rejectSnapshot: (error: unknown) => void = () => {};
    let rejectRefresh: (error: unknown) => void = () => {};
    let rejectNotices: (error: unknown) => void = () => {};
    const rpc = {
      snapshot: vi.fn(
        () =>
          new Promise<{ snapshot: QuotaSnapshot }>((_resolve, reject) => {
            rejectSnapshot = reject;
          }),
      ),
      refresh: vi.fn(
        () =>
          new Promise<{ snapshot: QuotaSnapshot }>((_resolve, reject) => {
            rejectRefresh = reject;
          }),
      ),
      notices: vi.fn(
        () =>
          new Promise<{ homeLine: string }>((_resolve, reject) => {
            rejectNotices = reject;
          }),
      ),
      command: vi.fn(),
      events: { on: vi.fn(() => () => {}) },
    };
    const host = {
      location: { directory: process.cwd() },
      data: {},
      client: { rpc: () => rpc },
    };
    const client = createQuotaClient(host, undefined, onFailure);
    const stop = client.start();
    client.watch("ses_1");
    client.watchHome();
    const pendingRefresh = client.refresh("turn", "ses_1");

    stop();

    const resetError = new Error("Transport: ECONNRESET: The socket connection was closed");
    rejectSnapshot(resetError);
    rejectNotices(resetError);
    rejectRefresh(resetError);
    expect(await pendingRefresh).toBeUndefined();
    await settle();

    expect(warn).not.toHaveBeenCalled();
    expect(onFailure).not.toHaveBeenCalled();

    // Failures while running still warn and notify onFailure.
    const again = client.start();
    const liveRefresh = client.refresh("turn", "ses_1");
    rejectRefresh(new Error("server unavailable"));
    expect(await liveRefresh).toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(onFailure).toHaveBeenCalledTimes(1);

    again();
    warn.mockRestore();
  });

  it("drops settled RPC outcomes and errors when stop() runs before the consumer microtask", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      for (const mode of ["resolve", "reject"] as const) {
        const onSnapshot = vi.fn();
        const onFailure = vi.fn();
        const rpc = {
          snapshot: vi.fn(() =>
            mode === "resolve"
              ? Promise.resolve({ snapshot: snapshot(1, 50) })
              : Promise.reject(new Error("late snapshot failure")),
          ),
          refresh: vi.fn(() =>
            mode === "resolve"
              ? Promise.resolve({ snapshot: snapshot(2, 60) })
              : Promise.reject(new Error("late refresh failure")),
          ),
          notices: vi.fn(() =>
            mode === "resolve"
              ? Promise.resolve({ homeLine: "Late notice" })
              : Promise.reject(new Error("late notices failure")),
          ),
          command: vi.fn(),
          events: { on: vi.fn(() => () => {}) },
        };
        const host = {
          location: { directory: process.cwd() },
          data: {},
          client: { rpc: () => rpc },
        };
        const client = createQuotaClient(host, onSnapshot, onFailure);
        const stop = client.start();
        client.watch("ses_1");
        client.watchHome();
        const pendingRefresh = client.refresh("turn", "ses_1");
        queueMicrotask(stop);

        expect(await pendingRefresh).toBeUndefined();
        await settle();

        expect(client.snapshot("ses_1")).toBeUndefined();
        expect(client.homeLine()).toBe("");
        expect(onSnapshot).not.toHaveBeenCalled();
        expect(onFailure).not.toHaveBeenCalled();
        expect(warn).not.toHaveBeenCalled();
      }
    } finally {
      warn.mockRestore();
    }
  });

  describe("transient rpc.unavailable retry", () => {
    const RPC_UNAVAILABLE = { type: "rpc.unavailable", message: "RPC method not registered" };

    function retryHarness() {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const onFailure = vi.fn();
      const rpc = {
        snapshot: vi.fn<() => Promise<{ snapshot: QuotaSnapshot }>>(),
        refresh: vi.fn<() => Promise<{ snapshot: QuotaSnapshot }>>(),
        notices: vi.fn<() => Promise<{ homeLine: string }>>(async () => ({ homeLine: "" })),
        command: vi.fn(),
        events: { on: vi.fn(() => () => {}) },
      };
      const host = {
        location: { directory: "/workspace/a" },
        data: {},
        client: { rpc: () => rpc },
      };
      const client = createQuotaClient(host, undefined, onFailure);
      return { client, host, rpc, onFailure, warn };
    }

    it("recovers from transient rpc.unavailable on load, loadHomeLine, and refresh while keeping single-flight dedupe", async () => {
      vi.useFakeTimers();
      const { client, rpc, onFailure, warn } = retryHarness();
      try {
        rpc.snapshot
          .mockRejectedValueOnce(RPC_UNAVAILABLE)
          .mockRejectedValueOnce(RPC_UNAVAILABLE)
          .mockResolvedValueOnce({ snapshot: snapshot(9, 42) });
        rpc.notices
          .mockRejectedValueOnce(RPC_UNAVAILABLE)
          .mockResolvedValueOnce({ homeLine: "Notice ready" });
        rpc.refresh
          .mockRejectedValueOnce(RPC_UNAVAILABLE)
          .mockResolvedValueOnce({ snapshot: snapshot(8, 99) });

        const stop = client.start();
        client.watch("ses_1");
        client.watchHome();
        const refreshed = client.refresh("turn", "ses_2");

        // Flush attempt 0 rejections; intermediate retries must not report failures.
        await vi.advanceTimersByTimeAsync(0);
        expect(rpc.snapshot).toHaveBeenCalledTimes(1);
        expect(rpc.notices).toHaveBeenCalledTimes(1);
        expect(rpc.refresh).toHaveBeenCalledTimes(1);
        expect(onFailure).not.toHaveBeenCalled();
        expect(warn).not.toHaveBeenCalled();

        // A second surface watching the same session during retry must share the in-flight call.
        const unwatchDuplicate = client.watch("ses_1");
        expect(rpc.snapshot).toHaveBeenCalledTimes(1);

        // Retry 1 at +300ms: notices and refresh recover, snapshot fails once more.
        await vi.advanceTimersByTimeAsync(300);
        expect(rpc.snapshot).toHaveBeenCalledTimes(2);
        expect(rpc.notices).toHaveBeenCalledTimes(2);
        expect(rpc.refresh).toHaveBeenCalledTimes(2);
        expect(client.homeLine()).toBe("Notice ready");
        expect((await refreshed)?.revision).toBe(8);
        expect(onFailure).not.toHaveBeenCalled();
        expect(warn).not.toHaveBeenCalled();

        // Retry 2 at +700ms: snapshot recovers silently.
        await vi.advanceTimersByTimeAsync(700);
        expect(rpc.snapshot).toHaveBeenCalledTimes(3);
        expect(client.snapshot("ses_1")).toMatchObject({
          revision: 9,
          sessionTokens: { input: 42 },
        });
        expect(onFailure).not.toHaveBeenCalled();
        expect(warn).not.toHaveBeenCalled();

        unwatchDuplicate();
        stop();
      } finally {
        warn.mockRestore();
      }
    });

    it("reports once after burst exhaustion and probes only once on subsequent 60s polls", async () => {
      vi.useFakeTimers();
      const { client, rpc, onFailure, warn } = retryHarness();
      try {
        rpc.snapshot.mockRejectedValue(RPC_UNAVAILABLE);
        const stop = client.start();
        client.watch("ses_1");

        // Initial attempt + 3 bounded retries (300, 700, 1500 ms) = 4 total attempts.
        await vi.advanceTimersByTimeAsync(0);
        expect(rpc.snapshot).toHaveBeenCalledTimes(1);
        expect(onFailure).not.toHaveBeenCalled();

        await vi.advanceTimersByTimeAsync(300);
        expect(rpc.snapshot).toHaveBeenCalledTimes(2);
        expect(onFailure).not.toHaveBeenCalled();

        await vi.advanceTimersByTimeAsync(700);
        expect(rpc.snapshot).toHaveBeenCalledTimes(3);
        expect(onFailure).not.toHaveBeenCalled();
        expect(warn).not.toHaveBeenCalled();

        await vi.advanceTimersByTimeAsync(1500);
        expect(rpc.snapshot).toHaveBeenCalledTimes(4);
        expect(onFailure).toHaveBeenCalledTimes(1);
        expect(onFailure).toHaveBeenCalledWith(RPC_UNAVAILABLE);
        expect(warn).toHaveBeenCalledTimes(1);

        // Next 60s poll fires at t = 60_000 (57_500ms later) and must only send a single probe.
        await vi.advanceTimersByTimeAsync(57_500);
        expect(rpc.snapshot).toHaveBeenCalledTimes(5);
        expect(onFailure).toHaveBeenCalledTimes(2);
        expect(warn).toHaveBeenCalledTimes(2);

        // Advancing past the retry window must not trigger any re-burst.
        await vi.advanceTimersByTimeAsync(5_000);
        expect(rpc.snapshot).toHaveBeenCalledTimes(5);
        expect(onFailure).toHaveBeenCalledTimes(2);

        stop();
      } finally {
        warn.mockRestore();
      }
    });

    it("re-arms the retry burst after a successful call so hourly Location evictions recover", async () => {
      vi.useFakeTimers();
      const { client, rpc, onFailure, warn } = retryHarness();
      try {
        rpc.snapshot.mockRejectedValue(RPC_UNAVAILABLE);
        const stop = client.start();
        client.watch("ses_1");

        // Exhaust the initial burst (4 calls over 2500ms).
        await vi.advanceTimersByTimeAsync(2_500);
        expect(rpc.snapshot).toHaveBeenCalledTimes(4);
        expect(onFailure).toHaveBeenCalledTimes(1);
        expect(warn).toHaveBeenCalledTimes(1);

        // Next 60s poll succeeds and re-arms the retry burst.
        rpc.snapshot.mockResolvedValueOnce({ snapshot: snapshot(10, 100) });
        await vi.advanceTimersByTimeAsync(57_500);
        expect(rpc.snapshot).toHaveBeenCalledTimes(5);
        expect(client.snapshot("ses_1")?.revision).toBe(10);

        // Later poll hits transient rpc.unavailable (hourly Location eviction) and recovers via burst.
        rpc.snapshot
          .mockRejectedValueOnce(RPC_UNAVAILABLE)
          .mockRejectedValueOnce(RPC_UNAVAILABLE)
          .mockResolvedValueOnce({ snapshot: snapshot(1, 200, "server-2") });
        await vi.advanceTimersByTimeAsync(60_000);
        expect(rpc.snapshot).toHaveBeenCalledTimes(6);
        await vi.advanceTimersByTimeAsync(1_000);
        expect(rpc.snapshot).toHaveBeenCalledTimes(8);
        expect(client.snapshot("ses_1")).toMatchObject({
          serverId: "server-2",
          revision: 1,
          sessionTokens: { input: 200 },
        });
        expect(onFailure).toHaveBeenCalledTimes(1);
        expect(warn).toHaveBeenCalledTimes(1);

        stop();
      } finally {
        warn.mockRestore();
      }
    });

    it("cancels pending retry timers cleanly on stop() without leaking timers or reporting errors", async () => {
      vi.useFakeTimers();
      const { client, rpc, onFailure, warn } = retryHarness();
      try {
        rpc.snapshot.mockRejectedValue(RPC_UNAVAILABLE);
        rpc.notices.mockRejectedValue(RPC_UNAVAILABLE);
        rpc.refresh.mockRejectedValue(RPC_UNAVAILABLE);

        const stop = client.start();
        client.watch("ses_1");
        client.watchHome();
        const pendingRefresh = client.refresh("manual", "ses_1");

        await vi.advanceTimersByTimeAsync(0);
        expect(rpc.snapshot).toHaveBeenCalledTimes(1);
        expect(rpc.notices).toHaveBeenCalledTimes(1);
        expect(rpc.refresh).toHaveBeenCalledTimes(1);
        expect(vi.getTimerCount()).toBeGreaterThan(1);

        stop();
        expect(vi.getTimerCount()).toBe(0);
        expect(await pendingRefresh).toBeUndefined();

        await vi.advanceTimersByTimeAsync(10_000);
        expect(rpc.snapshot).toHaveBeenCalledTimes(1);
        expect(rpc.notices).toHaveBeenCalledTimes(1);
        expect(rpc.refresh).toHaveBeenCalledTimes(1);
        expect(onFailure).not.toHaveBeenCalled();
        expect(warn).not.toHaveBeenCalled();
      } finally {
        warn.mockRestore();
      }
    });

    it("fails immediately without retrying on non-rpc.unavailable errors", async () => {
      vi.useFakeTimers();
      const { client, rpc, onFailure, warn } = retryHarness();
      try {
        const boom = { type: "rpc.internal", message: "boom" };
        rpc.snapshot.mockRejectedValue(boom);
        rpc.refresh.mockRejectedValue(new Error("transport failed"));

        const stop = client.start();
        client.watch("ses_1");
        const refreshed = client.refresh("manual", "ses_1");

        await vi.advanceTimersByTimeAsync(0);
        expect(await refreshed).toBeUndefined();
        expect(rpc.snapshot).toHaveBeenCalledTimes(1);
        expect(rpc.refresh).toHaveBeenCalledTimes(1);
        expect(onFailure).toHaveBeenCalledTimes(2);
        expect(warn).toHaveBeenCalledTimes(2);
        // Only the 60s poll interval should remain active (no retry timers).
        expect(vi.getTimerCount()).toBe(1);

        await vi.advanceTimersByTimeAsync(5_000);
        expect(rpc.snapshot).toHaveBeenCalledTimes(1);
        expect(rpc.refresh).toHaveBeenCalledTimes(1);

        stop();
      } finally {
        warn.mockRestore();
      }
    });

    it("tracks exhausted rpc.unavailable bursts per directory", async () => {
      vi.useFakeTimers();
      const { client, host, rpc, onFailure, warn } = retryHarness();
      try {
        rpc.snapshot.mockRejectedValue(RPC_UNAVAILABLE);
        const stop = client.start();
        const unwatchA = client.watch("ses_a");

        // Exhaust burst for /workspace/a.
        await vi.advanceTimersByTimeAsync(2_500);
        expect(rpc.snapshot).toHaveBeenCalledTimes(4);
        expect(onFailure).toHaveBeenCalledTimes(1);
        unwatchA();

        // /workspace/b still gets its own boot retry burst and recovers on retry 1.
        host.location = { directory: "/workspace/b" };
        rpc.snapshot
          .mockRejectedValueOnce(RPC_UNAVAILABLE)
          .mockResolvedValueOnce({ snapshot: snapshot(3, 55, "server-b") });
        const unwatchB = client.watch("ses_b");
        await vi.advanceTimersByTimeAsync(300);
        expect(rpc.snapshot).toHaveBeenCalledTimes(6);
        expect(client.snapshot("ses_b")).toMatchObject({
          serverId: "server-b",
          revision: 3,
          sessionTokens: { input: 55 },
        });
        expect(onFailure).toHaveBeenCalledTimes(1);

        unwatchB();
        stop();
      } finally {
        warn.mockRestore();
      }
    });
  });
});
