import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { writeSavedState } from "../src/core/persist.js";
import {
  createQuotaStore,
  type CheckForExport,
  type ProviderFetch,
  type ProviderIdentity,
  type QuotaStore,
  type StoreProvider,
} from "../src/core/store.js";
import type { QuotaRow, QuotaSnapshot, SessionModel } from "../src/core/types.js";
import { withFileLock } from "../src/lib/file-lock.js";
import { quotaRow } from "./helpers/fake-answers.js";

const START_MS = Date.parse("2026-10-10T12:00:00.000Z");
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
/** The weekly window's reset, an hour after the start, and the reset after it. */
const RESETS_AT = new Date(START_MS + HOUR).toISOString();
const NEXT_RESETS_AT = new Date(START_MS + 8 * 24 * HOUR).toISOString();

/** A Copilot row of a weekly window. */
const row = (key: string, percentRemaining: number, extra: Partial<QuotaRow> = {}) =>
  quotaRow(`copilot.${key}`, { window: "week", percentRemaining, ...extra });

function ok(rows: QuotaRow[]): ProviderFetch {
  return { rows, debug: [{ key: "source", value: "test" }] };
}

/** A provider whose identity and answers the test sets. */
function fakeProvider(id = "copilot") {
  let identity: ProviderIdentity = { key: "alice", persist: true };
  const fetch = vi.fn<() => Promise<ProviderFetch>>(async () => ok([row("allowance", 50)]));
  const provider: StoreProvider = {
    id,
    label: "Copilot",
    identity: async () => identity,
    fetch,
  };
  return {
    provider,
    fetch,
    signInAs(key: string, persist = true) {
      identity = { key, persist };
    },
  };
}

function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe("quota store", () => {
  let dir: string;
  let file: string;
  let clock: number;
  const stores: QuotaStore[] = [];

  function makeStore(
    providers: StoreProvider[],
    minIntervalMs = 5 * MINUTE,
    path: string | null = file,
    providerIdsForModel?: (model: SessionModel) => string[],
  ) {
    const store = createQuotaStore({
      source: async () => ({
        providers,
        minIntervalMs,
        ...(providerIdsForModel ? { providerIdsForModel } : {}),
      }),
      file: path,
      now: () => clock,
      log: () => {},
    });
    stores.push(store);
    return store;
  }

  /** A store that saw the weekly row at 5% before its reset; then 2 hours pass. */
  async function storePastWeeklyReset(
    copilot: ReturnType<typeof fakeProvider>,
    extra: Partial<QuotaRow> = {},
  ) {
    copilot.fetch.mockResolvedValue(ok([row("weekly", 5, { resetsAt: RESETS_AT, ...extra })]));
    const store = makeStore([copilot.provider], 0);
    await store.refresh({ reason: "poll" });
    clock += 2 * HOUR;
    return store;
  }

  /** The weekly row refilled, with its next reset. */
  const refilled = (extra: Partial<QuotaRow> = {}) =>
    ok([row("weekly", 100, { resetsAt: NEXT_RESETS_AT, ...extra })]);

  function only(snapshot: QuotaSnapshot) {
    const [provider] = snapshot.providers;
    if (!provider) throw new Error("no provider in the snapshot");
    return provider;
  }

  async function savedFile(): Promise<{
    entries: Record<string, { rows: Array<{ login: string; row: QuotaRow }> }>;
    lastChecks: Record<string, unknown>;
  }> {
    return JSON.parse(await readFile(file, "utf8"));
  }

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "opencode-quota-store-"));
    file = join(dir, "state", "snapshot-v6.json");
    clock = START_MS;
  });

  afterEach(async () => {
    // A store may still be fetching or writing; let it finish before the folder goes.
    await Promise.all(stores.splice(0).map((store) => store.dispose()));
    await rm(dir, { recursive: true, force: true });
  });

  it("answers at once from the snapshot file after a restart", async () => {
    const first = fakeProvider();
    await makeStore([first.provider]).refresh({ reason: "manual" });

    const second = fakeProvider();
    const pending = deferred<ProviderFetch>();
    second.fetch.mockReturnValue(pending.promise);
    clock += 10 * MINUTE;
    const snapshot = await makeStore([second.provider]).snapshot();

    expect(only(snapshot)).toEqual({
      providerId: "copilot",
      label: "Copilot",
      rows: [row("allowance", 50)],
      okAtMs: START_MS,
      checkedAtMs: START_MS,
      refreshing: true,
      // Debug details stay in the memory of the process that checked.
      debug: [],
    });
    // The poll it started is still running; the answer did not wait for it.
    expect(second.fetch).toHaveBeenCalledOnce();
    pending.resolve(ok([row("allowance", 40)]));
  });

  it("only marks complete identity-backed session snapshots for navigation previews", async () => {
    const copilot = fakeProvider();
    const model = { providerID: "github-copilot", id: "test-model" };
    const session = { sessionID: "chat", model };
    const store = makeStore([copilot.provider], MINUTE, null);
    expect(await store.refresh({ ...session, reason: "manual" })).toMatchObject({
      generation: 0,
      previewModel: model,
    });
    expect(await store.snapshot({ model, refresh: false })).not.toHaveProperty("previewModel");

    const local = fakeProvider("cursor");
    local.signInAs("unknown", false);
    const mixed = makeStore([copilot.provider, local.provider], MINUTE, null);
    const snapshot = await mixed.refresh({ ...session, reason: "manual" });
    expect(snapshot.providers).toHaveLength(2);
    expect(snapshot).not.toHaveProperty("previewModel");

    const aggregate = fakeProvider();
    const grouped = makeStore(
      [copilot.provider, { ...aggregate.provider, key: "another-quota-check" }],
      MINUTE,
      null,
    );
    expect(await grouped.refresh({ ...session, reason: "manual" })).not.toHaveProperty(
      "previewModel",
    );
    copilot.signInAs("other");
    store.invalidateIdentity();
    expect(await store.snapshot({ ...session, refresh: false })).toMatchObject({
      generation: 1,
    });
  });

  it("requires a reusable, completed check for empty providers in a preview", async () => {
    const session = { sessionID: "chat", model: { providerID: "copilot", id: "test" } };
    const copilot = fakeProvider();
    const empty = fakeProvider("cursor");
    empty.signInAs("empty");
    empty.fetch.mockResolvedValue({ rows: [], empty: true, debug: [] });
    const store = makeStore([copilot.provider, empty.provider], MINUTE, null);
    expect(await store.refresh({ ...session, reason: "manual" })).toMatchObject({
      previewModel: session.model,
    });

    clock += 2 * MINUTE;
    const pending = deferred<ProviderFetch>();
    empty.fetch.mockReturnValueOnce(pending.promise);
    const refreshing = await store.snapshot(session);
    pending.resolve({ rows: [], empty: true, debug: [] });
    expect(refreshing.providers[1].refreshing).toBe(true);
    expect(refreshing).not.toHaveProperty("previewModel");
    await store.dispose();

    empty.signInAs("temporary", false);
    const mixed = makeStore([copilot.provider, empty.provider], MINUTE, null);
    expect(await mixed.refresh({ ...session, reason: "manual" })).not.toHaveProperty(
      "previewModel",
    );
    empty.signInAs("unchecked");
    const unchecked = await mixed.snapshot({ ...session, refresh: false });
    expect(unchecked.providers[1].checkedAtMs).toBeUndefined();
    expect(unchecked).not.toHaveProperty("previewModel");
  });

  it("does nothing at all until asked", async () => {
    const source = vi.fn();
    createQuotaStore({ source, file, now: () => clock });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(source).not.toHaveBeenCalled();
    await expect(readFile(file)).rejects.toThrow();
  });

  it("expires unread session views before broadcasts and settings discovery, keeping polled ones", async () => {
    const copilot = fakeProvider();
    const identity = vi.fn(copilot.provider.identity);
    copilot.provider.identity = identity;
    const source = vi.fn(async () => ({ providers: [copilot.provider], minIntervalMs: HOUR }));
    const sessionModel = vi.fn(async (_sessionID: string) => ({
      id: "model",
      providerID: "copilot",
    }));
    const store = createQuotaStore({ source, sessionModel, file: null, now: () => clock });
    stores.push(store);
    const seen: QuotaSnapshot[] = [];
    store.subscribe((snapshot) => seen.push(snapshot));
    for (let index = 0; index < 100; index += 1) {
      await store.snapshot({ sessionID: `session-${index}`, refresh: false });
    }
    // Both a snapshot reader and a refresh caller keep their sessions alive.
    clock += 4 * MINUTE;
    await store.snapshot({ sessionID: "session-0", refresh: false });
    await store.refresh({ sessionID: "session-1", reason: "manual" });
    clock += MINUTE;
    seen.length = 0;
    await store.refresh({ sessionID: "session-0", reason: "manual" });
    expect(seen.map((snapshot) => snapshot.sessionID).sort()).toEqual(["session-0", "session-1"]);

    source.mockClear();
    sessionModel.mockClear();
    identity.mockClear();
    store.settingsChanged({ recheck: false });
    await vi.waitFor(() => expect(source).toHaveBeenCalledTimes(2));
    await store.dispose();
    expect(sessionModel.mock.calls.map(([id]) => id).sort()).toEqual(["session-0", "session-1"]);
    expect(identity).toHaveBeenCalledTimes(2);
  });

  it("does not extend session lifetimes with settings, model events or provider broadcasts", async () => {
    const copilot = fakeProvider();
    const source = vi.fn(async () => ({ providers: [copilot.provider], minIntervalMs: HOUR }));
    const store = createQuotaStore({ source, file: null, now: () => clock });
    stores.push(store);
    await store.refresh({ sessionID: "old", reason: "manual" });
    clock += 4 * MINUTE;
    store.settingsChanged({ recheck: false });
    await vi.waitFor(() => expect(source).toHaveBeenCalledTimes(2));
    store.sessionModelChanged("old");
    await vi.waitFor(() => expect(source).toHaveBeenCalledTimes(3));
    await store.refresh({ sessionID: "active", reason: "manual" });

    clock += MINUTE;
    source.mockClear();
    store.sessionModelChanged("old");
    await store.dispose();
    expect(source).not.toHaveBeenCalled();
  });

  it("rebuilds an expired session with its current model and source and the shared cached rows", async () => {
    const copilot = fakeProvider();
    const openai = fakeProvider("openai");
    openai.fetch.mockResolvedValue(ok([quotaRow("openai.allowance", { providerId: "openai" })]));
    let model = { id: "old", providerID: "copilot" };
    const sessionModel = vi.fn(async () => model);
    const source = vi.fn(async (selected?: SessionModel) => ({
      scope: selected?.providerID,
      providers: [selected?.providerID === "copilot" ? copilot.provider : openai.provider],
      minIntervalMs: HOUR,
      providerIdsForModel: (current: SessionModel) => [current.providerID!],
    }));
    const store = createQuotaStore({ source, sessionModel, file: null, now: () => clock });
    stores.push(store);
    const seen: QuotaSnapshot[] = [];
    store.subscribe((snapshot) => seen.push(snapshot));
    const before = await store.refresh({ sessionID: "reopened", reason: "manual" });
    clock += 5 * MINUTE;
    model = { id: "new", providerID: "openai" };
    await store.refresh({ sessionID: "active", reason: "manual" });

    const reopened = await store.snapshot({ sessionID: "reopened", refresh: false });
    expect(sessionModel).toHaveBeenLastCalledWith("reopened");
    expect(source).toHaveBeenLastCalledWith(
      model,
      expect.objectContaining({ freshAvailability: false }),
    );
    expect(reopened.sourceScope).not.toBe(before.sourceScope);
    expect(reopened.currentModelProviderIds).toEqual(["openai"]);
    expect(only(reopened).rows).toEqual([quotaRow("openai.allowance", { providerId: "openai" })]);
    expect(openai.fetch).toHaveBeenCalledOnce();
    seen.length = 0;
    await store.refresh({ sessionID: "active", reason: "manual" });
    expect(seen.map((snapshot) => snapshot.sessionID).sort()).toEqual(["active", "reopened"]);
  });

  it("asks each provider once at a time", async () => {
    const copilot = fakeProvider();
    const pending = deferred<ProviderFetch>();
    copilot.fetch.mockReturnValueOnce(pending.promise);
    const store = makeStore([copilot.provider]);

    const first = store.refresh({ reason: "manual" });
    const second = store.refresh({ reason: "manual" });
    const instant = await store.snapshot();
    expect(only(instant).refreshing).toBe(true);
    pending.resolve(ok([row("allowance", 30)]));

    const [a, b] = await Promise.all([first, second]);
    expect(copilot.fetch).toHaveBeenCalledOnce();
    expect(only(a).rows).toEqual([row("allowance", 30)]);
    expect(only(b).rows).toEqual([row("allowance", 30)]);
    expect(only(b).refreshing).toBe(false);
  });

  it("lets a manual check pass a poll waiting on a different process", async () => {
    const owner = fakeProvider();
    const pending = deferred<ProviderFetch>();
    owner.fetch.mockReturnValueOnce(pending.promise);
    const started = makeStore([owner.provider]);
    const held = started.refresh({ reason: "poll" });
    await vi.waitFor(() => expect(owner.fetch).toHaveBeenCalledOnce());
    const caller = fakeProvider();
    const store = makeStore([caller.provider]);
    try {
      await store.snapshot();
      const manual = store.refresh({ reason: "manual" });
      await vi.waitFor(() => expect(caller.fetch).toHaveBeenCalledOnce(), { timeout: 5_000 });
      expect(only(await manual).rows).toEqual([row("allowance", 50)]);
    } finally {
      pending.resolve(ok([row("allowance", 45)]));
      await held;
    }
  });

  it("notifies subscribers when a different store saved the due check", async () => {
    const other = fakeProvider();
    const caller = fakeProvider();
    const store = makeStore([caller.provider]);
    const heard = vi.fn();
    store.subscribe(heard);
    await store.snapshot({ refresh: false });
    heard.mockClear();
    await makeStore([other.provider]).refresh({ reason: "poll" });
    clock += 10 * SECOND;
    await store.refresh({ reason: "turn" });
    expect(caller.fetch).not.toHaveBeenCalled();
    expect(heard).toHaveBeenCalledOnce();
    expect(only(heard.mock.lastCall?.[0]).rows).toEqual([row("allowance", 50)]);
  });

  it("starts a manual check after a poll publishes its rows, even while the file is still saving", async () => {
    const copilot = fakeProvider();
    const store = makeStore([copilot.provider]);
    const published = deferred<void>();
    store.subscribe((snapshot) => {
      if (only(snapshot).checkedAtMs !== undefined) published.resolve();
    });
    await mkdir(dirname(file), { recursive: true });
    const writer = file + ".lock";
    await writeFile(writer, JSON.stringify({ pid: process.pid, token: "another writer" }));
    const poll = store.refresh({ reason: "poll" });
    await published.promise;
    clock += SECOND;
    copilot.fetch.mockResolvedValueOnce(ok([row("allowance", 42)]));
    const manual = store.refresh({ reason: "manual" });
    try {
      await vi.waitFor(() => expect(copilot.fetch).toHaveBeenCalledTimes(2));
    } finally {
      await rm(writer);
      await poll;
    }
    expect(only(await manual).rows).toEqual([row("allowance", 42)]);
    expect(Object.values((await savedFile()).entries)[0]?.rows[0]?.row).toEqual(
      row("allowance", 42),
    );
  });

  it("holds the login lock through the write, even if a waiter times out, without blocking other providers", async () => {
    const owner = fakeProvider();
    const checking = makeStore([owner.provider]);
    const recorded = deferred<void>();
    checking.subscribe((snapshot) => {
      if (only(snapshot).checkedAtMs !== undefined) recorded.resolve();
    });
    const dir = dirname(file);
    await mkdir(dir, { recursive: true });
    const writer = file + ".lock";
    await writeFile(writer, JSON.stringify({ pid: process.pid, token: "another writer" }));
    const held = checking.refresh({ reason: "poll" });
    const caller = fakeProvider();
    const other = fakeProvider("openai");
    const waiting = createQuotaStore({
      source: async () => ({ providers: [caller.provider, other.provider], minIntervalMs: MINUTE }),
      file,
      now: () => clock,
      timeouts: { readMs: 100, fetchMs: 2_000 },
    });
    stores.push(waiting);
    try {
      await recorded.promise;
      const lock = (await readdir(dir)).find((name) => name.includes(".check-"));
      expect(lock).toBeDefined();
      await utimes(join(dir, lock!), 0, 0);
      await waiting.refresh({ reason: "poll", providerIds: ["copilot"] });
      expect(caller.fetch).not.toHaveBeenCalled();
      expect(await readdir(dir)).toContain(lock);
      await waiting.snapshot();
      expect(other.fetch).toHaveBeenCalledOnce();
    } finally {
      await rm(writer);
      await held;
    }
    expect(only(await waiting.refresh({ reason: "turn" })).rows).toEqual([row("allowance", 50)]);
    expect(caller.fetch).not.toHaveBeenCalled();
  });

  it("shares a timed-out check and releases both locks", async () => {
    const stuck = fakeProvider();
    stuck.fetch.mockReturnValueOnce(new Promise<never>(() => {}));
    const checking = createQuotaStore({
      source: async () => ({ providers: [stuck.provider], minIntervalMs: 0 }),
      file,
      now: () => clock,
      timeouts: { readMs: 2_000, fetchMs: 100 },
    });
    stores.push(checking);
    const caller = fakeProvider();
    const store = makeStore([caller.provider], 0);
    await store.snapshot({ refresh: false });
    expect(only(await checking.refresh({ reason: "poll" })).error?.code).toBe("timeout");
    expect(only(await store.refresh({ reason: "turn" })).error?.code).toBe("timeout");
    expect(caller.fetch).not.toHaveBeenCalled();
    expect(await readdir(dirname(file))).toEqual(["snapshot-v6.json"]);
  });

  it("holds the login lock through a writer timeout and shares the full Anthropic cooldown", async () => {
    const owner = fakeProvider("anthropic");
    const caller = fakeProvider("anthropic");
    const error = { code: "rate_limited", status: 429, retryAtMs: START_MS + HOUR } as const;
    owner.fetch.mockResolvedValue({ rows: [], debug: [], error });
    const timedOut = deferred<void>();
    const first = createQuotaStore({
      source: async () => ({ providers: [owner.provider], minIntervalMs: 5 * MINUTE }),
      file,
      now: () => clock,
      log: (message) => {
        if (message.includes("another process holds")) timedOut.resolve();
      },
    });
    stores.push(first);
    const second = makeStore([caller.provider]);
    // Release the writer only once the first real two-second lock wait expires.
    await withFileLock(
      `${file}.lock`,
      async () => {
        await first.snapshot();
        await second.snapshot();
        await timedOut.promise;
        clock += 59 * MINUTE;
      },
      { waitMs: 2_000, busyMessage: "busy" },
    );
    const waiting = await second.refresh({ reason: "poll" });
    expect(caller.fetch).not.toHaveBeenCalled();
    expect(only(waiting).error).toEqual(error);
    expect(owner.fetch).toHaveBeenCalledOnce();
    expect(await readdir(dirname(file))).toEqual(["snapshot-v6.json"]);
  });

  it("keeps the minimum interval for polls, 30 s after a turn, none for manual", async () => {
    const copilot = fakeProvider();
    const store = makeStore([copilot.provider], 5 * MINUTE);
    await store.refresh({ reason: "poll" });
    expect(copilot.fetch).toHaveBeenCalledTimes(1);

    clock += 20 * SECOND;
    await store.refresh({ reason: "poll" });
    await store.refresh({ reason: "turn" });
    expect(copilot.fetch).toHaveBeenCalledTimes(1);

    clock += 11 * SECOND;
    await store.refresh({ reason: "turn" });
    expect(copilot.fetch).toHaveBeenCalledTimes(2);

    clock += 2 * MINUTE;
    await store.refresh({ reason: "poll" });
    expect(copilot.fetch).toHaveBeenCalledTimes(2);
    await store.refresh({ reason: "manual" });
    expect(copilot.fetch).toHaveBeenCalledTimes(3);

    clock += 5 * MINUTE;
    await store.refresh({ reason: "poll" });
    expect(copilot.fetch).toHaveBeenCalledTimes(4);
  });

  it("uses a provider's own interval and a turn floor never above the setting", async () => {
    const local = fakeProvider("cursor");
    local.provider.minIntervalMs = 0;
    const remote = fakeProvider("copilot");
    const store = makeStore([local.provider, remote.provider], 10 * SECOND);
    await store.refresh({ reason: "poll" });
    clock += 11 * SECOND;
    await store.refresh({ reason: "turn" });
    await store.refresh({ reason: "poll" });
    expect(local.fetch).toHaveBeenCalledTimes(3);
    expect(remote.fetch).toHaveBeenCalledTimes(2);
  });

  it("refreshes only the providers asked for", async () => {
    const copilot = fakeProvider("copilot");
    const openai = fakeProvider("openai");
    const store = makeStore([copilot.provider, openai.provider]);
    const snapshot = await store.refresh({ reason: "manual", providerIds: ["openai"] });
    expect(copilot.fetch).not.toHaveBeenCalled();
    expect(openai.fetch).toHaveBeenCalledOnce();
    expect(snapshot.providers.map((provider) => provider.providerId)).toEqual([
      "copilot",
      "openai",
    ]);
  });

  it("keeps the last rows when a refresh fails and backs off", async () => {
    const copilot = fakeProvider();
    const store = makeStore([copilot.provider], 0);
    await store.refresh({ reason: "poll" });

    clock += MINUTE;
    copilot.fetch.mockRejectedValue(new Error("fetch failed"));
    const failed = only(await store.refresh({ reason: "poll" }));
    expect(failed).toMatchObject({
      rows: [row("allowance", 50)],
      okAtMs: START_MS,
      checkedAtMs: START_MS + MINUTE,
      error: { code: "network", detail: "fetch failed" },
    });

    // 1 minute after the first failure, then 2 minutes after the second.
    clock += 59 * SECOND;
    await store.refresh({ reason: "poll" });
    expect(copilot.fetch).toHaveBeenCalledTimes(2);
    clock += SECOND;
    await store.refresh({ reason: "poll" });
    expect(copilot.fetch).toHaveBeenCalledTimes(3);
    clock += 119 * SECOND;
    await store.refresh({ reason: "turn" });
    expect(copilot.fetch).toHaveBeenCalledTimes(3);
    clock += SECOND;
    copilot.fetch.mockResolvedValue(ok([row("allowance", 20)]));
    const recovered = only(await store.refresh({ reason: "poll" }));
    expect(copilot.fetch).toHaveBeenCalledTimes(4);
    expect(recovered.rows).toEqual([row("allowance", 20)]);
    expect(recovered).not.toHaveProperty("error");
  });

  it("waits until the provider's own retry time after a rate limit", async () => {
    const copilot = fakeProvider();
    copilot.fetch.mockResolvedValue({
      rows: [],
      error: { code: "rate_limited", retryAtMs: START_MS + 10 * MINUTE },
      debug: [],
    });
    const store = makeStore([copilot.provider], 0);
    await store.refresh({ reason: "poll" });
    clock += 5 * MINUTE;
    await store.refresh({ reason: "turn" });
    expect(copilot.fetch).toHaveBeenCalledTimes(1);
    clock += 5 * MINUTE;
    await store.refresh({ reason: "poll" });
    expect(copilot.fetch).toHaveBeenCalledTimes(2);
    // A manual refresh is the user's call and always asks.
    await store.refresh({ reason: "manual" });
    expect(copilot.fetch).toHaveBeenCalledTimes(3);
  });

  it.each([
    { name: "hours away", retryInMs: 3 * 60 * MINUTE, waitMs: 3 * 60 * MINUTE },
    { name: "days away, at most a day", retryInMs: 3 * 24 * 60 * MINUTE, waitMs: 24 * 60 * MINUTE },
  ])("waits for a retry time $name", async ({ retryInMs, waitMs }) => {
    const copilot = fakeProvider();
    copilot.fetch.mockResolvedValue({
      rows: [],
      error: { code: "rate_limited", retryAtMs: START_MS + retryInMs },
      debug: [],
    });
    const store = makeStore([copilot.provider], 0);
    await store.refresh({ reason: "poll" });
    clock += waitMs - SECOND;
    await store.refresh({ reason: "poll" });
    expect(copilot.fetch).toHaveBeenCalledTimes(1);
    clock += SECOND;
    await store.refresh({ reason: "poll" });
    expect(copilot.fetch).toHaveBeenCalledTimes(2);
  });

  it.each([true, false])(
    "after a settings change (recheck %s), shows a new snapshot and checks a failed provider again only for a recheck",
    async (recheck) => {
      const copilot = fakeProvider();
      copilot.fetch.mockRejectedValueOnce(new Error("Request timeout after 5s"));
      const store = makeStore([copilot.provider]);
      await store.refresh({ reason: "manual" });
      const seen: QuotaSnapshot[] = [];
      store.subscribe((snapshot) => seen.push(snapshot));

      store.settingsChanged({ recheck });

      // A recheck answers with fresh rows; otherwise the failure and its backoff stay.
      await vi.waitFor(() => expect(seen.map((one) => !only(one).error)).toContain(recheck));
      await store.dispose();
      expect(copilot.fetch).toHaveBeenCalledTimes(recheck ? 2 : 1);
    },
  );

  it("records an empty answer as nothing reported", async () => {
    const copilot = fakeProvider();
    copilot.fetch.mockResolvedValue({ rows: [], debug: [] });
    const snapshot = await makeStore([copilot.provider]).refresh({ reason: "manual" });
    expect(only(snapshot)).toMatchObject({ rows: [], error: { code: "no_data" } });
    expect(only(snapshot)).not.toHaveProperty("okAtMs");
  });

  it("clears the last rows without an error when the provider answers it has nothing", async () => {
    const copilot = fakeProvider();
    const store = makeStore([copilot.provider], 0);
    await store.refresh({ reason: "manual" });
    clock += MINUTE;
    copilot.fetch.mockResolvedValue({ rows: [], empty: true, debug: [] });

    const snapshot = await store.refresh({ reason: "manual" });

    expect(only(snapshot).rows).toEqual([]);
    expect(only(snapshot)).not.toHaveProperty("error");
    expect(only(snapshot).okAtMs).toBe(clock);
  });

  it.each([
    { name: "success", rows: [row("allowance", 30)], replaces: true },
    { name: "authoritative empty", rows: [], empty: true, replaces: true },
    { name: "unmarked empty", rows: [], code: "no_data", replaces: false },
    { name: "partial", rows: [row("allowance", 30)], error: true, replaces: true },
    { name: "failure", rows: [], error: true, replaces: false },
    { name: "empty with error", rows: [], empty: true, error: true, replaces: false },
    { name: "empty with rows", rows: [row("allowance", 30)], empty: true, replaces: true },
    {
      name: "empty with rows and error",
      rows: [row("allowance", 30)],
      empty: true,
      error: true,
      replaces: true,
    },
  ])("records $name with its check rows, timestamps and backoff", async (answer) => {
    const copilot = fakeProvider();
    const store = makeStore([copilot.provider], 0, null);
    await store.refresh({ reason: "manual" });
    clock += MINUTE;
    const error = answer.error ? { code: "network" as const } : undefined;
    const buildExportPart = vi.fn((_check: CheckForExport) => ({ status: "unavailable" as const }));
    copilot.fetch.mockResolvedValue({
      rows: answer.rows,
      ...(answer.empty ? { empty: true } : {}),
      ...(error ? { error } : {}),
      debug: [],
      buildExportPart,
    });

    const snapshot = only(await store.refresh({ reason: "poll" }));
    const recordedError = error ?? (answer.code ? { code: answer.code } : undefined);
    expect(snapshot.rows).toEqual(answer.replaces ? answer.rows : [row("allowance", 50)]);
    expect(snapshot.okAtMs).toBe(answer.replaces ? clock : START_MS);
    expect(snapshot.checkedAtMs).toBe(clock);
    expect(snapshot.error).toEqual(recordedError);
    expect(buildExportPart).toHaveBeenCalledExactlyOnceWith({
      rows: answer.rows,
      ...(recordedError ? { error: recordedError } : {}),
      checkedAtMs: clock,
    });
    clock += 30 * SECOND;
    await store.refresh({ reason: "poll" });
    expect(copilot.fetch).toHaveBeenCalledTimes(recordedError ? 2 : 3);
  });

  it("exports only a partial check's fresh rows with their retained-login numbering", async () => {
    const copilot = fakeProvider();
    copilot.fetch.mockResolvedValue({
      ...ok([row("allowance", 50, { account: "Pro" }), row("allowance", 40, { account: "Pro" })]),
      rowLogins: ["first", "second"],
    });
    const store = makeStore([copilot.provider], 0, null);
    const before = only(await store.refresh({ reason: "manual" })).rows;
    const buildExportPart = vi.fn((_check: CheckForExport) => ({ status: "unavailable" as const }));
    clock += MINUTE;
    copilot.fetch.mockResolvedValue({
      ...ok([row("allowance", 30, { account: "Pro" })]),
      rowLogins: ["second"],
      error: { code: "login_expired" },
      buildExportPart,
    });
    const after = only(await store.refresh({ reason: "manual" }));
    expect(after.rows).toHaveLength(2);
    expect(buildExportPart).toHaveBeenCalledExactlyOnceWith({
      rows: [row("allowance", 30, { account: before[1]?.account })],
      error: { code: "login_expired" },
      checkedAtMs: clock,
    });
  });

  it("shows rows only to the account that fetched them", async () => {
    const copilot = fakeProvider();
    const store = makeStore([copilot.provider]);
    await store.refresh({ reason: "manual" });

    copilot.signInAs("bob");
    const pending = deferred<ProviderFetch>();
    copilot.fetch.mockReturnValueOnce(pending.promise);
    const asBob = only(await store.snapshot());
    expect(asBob.rows).toEqual([]);
    expect(asBob).not.toHaveProperty("okAtMs");
    pending.resolve(ok([row("allowance", 90)]));
    await store.refresh({ reason: "poll" });

    copilot.signInAs("alice");
    const back = only(await store.snapshot());
    expect(back.rows).toEqual([row("allowance", 50)]);
    expect(copilot.fetch).toHaveBeenCalledTimes(2);

    // The file keeps both accounts, under hashed keys that never show the account itself.
    const saved = await savedFile();
    expect(Object.keys(saved.entries)).toHaveLength(2);
    for (const entry of Object.values(saved.entries)) expect(entry).not.toHaveProperty("persist");
    expect(JSON.stringify(saved)).not.toContain("alice");
    expect(JSON.stringify(saved)).not.toContain("bob");
  });

  it("drops a fetch when the login changed while it ran", async () => {
    const copilot = fakeProvider();
    const pending = deferred<ProviderFetch>();
    copilot.fetch.mockReturnValueOnce(pending.promise);
    const store = makeStore([copilot.provider]);
    const running = store.refresh({ reason: "manual" });
    await vi.waitFor(() => expect(copilot.fetch).toHaveBeenCalled());
    copilot.signInAs("bob");
    pending.resolve(ok([row("allowance", 10)]));
    const snapshot = await running;
    expect(only(snapshot).rows).toEqual([]);
  });

  it("keeps rows of a login that can't be told apart in memory only", async () => {
    const copilot = fakeProvider();
    copilot.signInAs("settings-only", false);
    const store = makeStore([copilot.provider]);
    const snapshot = await store.refresh({ reason: "manual" });
    expect(only(snapshot).rows).toEqual([row("allowance", 50)]);
    expect((await savedFile()).entries).toEqual({});

    const listener = vi.fn();
    store.subscribe(listener);
    const pending = deferred<ProviderFetch>();
    copilot.fetch.mockReturnValueOnce(pending.promise);
    store.invalidateIdentity();
    await vi.waitFor(() => expect(copilot.fetch).toHaveBeenCalledTimes(2));
    expect(only(await store.snapshot()).rows).toEqual([]);
    pending.resolve(ok([row("allowance", 70)]));
    await vi.waitFor(() =>
      expect(only(listener.mock.lastCall?.[0]).rows).toEqual([row("allowance", 70)]),
    );
  });

  it.each([
    ["successful check", undefined, 30 * SECOND],
    ["failure backoff", { code: "network" }, 5 * MINUTE],
    ["rate limit", { code: "rate_limited", retryAtMs: START_MS + 10 * MINUTE }, 10 * MINUTE],
  ] as const)("honors a restored %s without saved rows", async (_name, error, waitMs) => {
    const first = fakeProvider();
    first.signInAs("settings-only", false);
    first.fetch.mockResolvedValue({
      rows: error ? [] : [row("allowance", 50)],
      ...(error ? { error } : {}),
      debug: [],
    });
    await makeStore([first.provider]).refresh({ reason: "poll" });
    // The file keeps when the provider was last checked, and nothing of the login.
    const saved = await savedFile();
    expect(saved.entries).toEqual({});
    expect(saved.lastChecks).toEqual({
      copilot: {
        checkedAtMs: START_MS,
        failures: error ? 1 : 0,
        ...(error && "retryAtMs" in error ? { retryAtMs: error.retryAtMs } : {}),
      },
    });

    const second = fakeProvider();
    second.signInAs("settings-only", false);
    const store = makeStore([second.provider]);
    clock += waitMs - SECOND;
    expect(only(await store.snapshot()).rows).toEqual([]);
    await store.refresh({ reason: "poll" });
    expect(second.fetch).not.toHaveBeenCalled();
    clock += SECOND;
    await store.refresh({ reason: "poll" });
    expect(second.fetch).toHaveBeenCalledOnce();
    expect(only(await store.snapshot({ refresh: false })).rows).toEqual([row("allowance", 50)]);
    clock += 5 * MINUTE - SECOND;
    await store.refresh({ reason: "poll" });
    expect(second.fetch).toHaveBeenCalledOnce();
  });

  it("checks a login that can't be saved at once after a login change, not after the file's wait", async () => {
    const first = fakeProvider();
    first.signInAs("settings-only", false);
    await makeStore([first.provider]).refresh({ reason: "poll" });

    const second = fakeProvider();
    second.signInAs("settings-only", false);
    const store = makeStore([second.provider]);
    clock += 29 * SECOND;
    await store.refresh({ reason: "poll" });
    expect(second.fetch).not.toHaveBeenCalled();
    store.invalidateIdentity();
    await vi.waitFor(() => expect(second.fetch).toHaveBeenCalledOnce());
  });

  it("checks a new login at once when the login change comes before the file is read", async () => {
    const first = fakeProvider();
    first.signInAs("settings-only", false);
    await makeStore([first.provider]).refresh({ reason: "poll" });

    const second = fakeProvider();
    second.signInAs("settings-only", false);
    const store = makeStore([second.provider]);
    clock += MINUTE;
    store.invalidateIdentity();
    await vi.waitFor(() => expect(second.fetch).toHaveBeenCalledOnce());
  });

  it("starts the backoff over on a settings recheck that comes while the file is read", async () => {
    await mkdir(dirname(file), { recursive: true });
    await writeFile(
      file,
      JSON.stringify({
        version: 2,
        entries: {},
        lastChecks: { copilot: { checkedAtMs: START_MS, failures: 4 } },
      }),
    );
    const copilot = fakeProvider();
    copilot.signInAs("settings-only", false);
    copilot.fetch.mockResolvedValue({ rows: [], error: { code: "network" }, debug: [] });
    const store = makeStore([copilot.provider]);
    const reading = store.snapshot({ refresh: false });
    store.settingsChanged({ recheck: true });
    await reading;
    await vi.waitFor(() => expect(copilot.fetch).toHaveBeenCalledOnce());
    await store.dispose();
    expect((await savedFile()).lastChecks).toEqual({
      copilot: { checkedAtMs: START_MS, failures: 1 },
    });
  });

  it("replaces a last check dated after now once the clock went back", async () => {
    const first = fakeProvider();
    first.signInAs("settings-only", false);
    clock = START_MS + HOUR;
    await makeStore([first.provider]).refresh({ reason: "poll" });

    clock = START_MS;
    const second = fakeProvider();
    second.signInAs("settings-only", false);
    second.fetch.mockResolvedValue({
      rows: [],
      error: { code: "rate_limited", retryAtMs: START_MS + 10 * MINUTE },
      debug: [],
    });
    await makeStore([second.provider], MINUTE).refresh({ reason: "poll" });
    expect(second.fetch).toHaveBeenCalledOnce();

    const third = fakeProvider();
    third.signInAs("settings-only", false);
    clock += 2 * MINUTE;
    await makeStore([third.provider], MINUTE).refresh({ reason: "poll" });
    expect(third.fetch).not.toHaveBeenCalled();
  });

  it("waits for another process's snapshot write and keeps what it saved", async () => {
    await mkdir(dirname(file), { recursive: true });
    // Another process holds the lock: it read the file and is about to write its own check.
    const lock = `${file}.lock`;
    await writeFile(lock, JSON.stringify({ pid: process.pid, token: "other" }));
    const ours = { checkedAtMs: START_MS, failures: 0 };
    let written = false;
    const writing = writeSavedState(
      file,
      { entries: new Map(), lastChecks: new Map([["copilot", ours]]) },
      { now: () => START_MS, noticeMaxAgeMs: HOUR },
    ).then(() => {
      written = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(written).toBe(false);

    const theirs = { checkedAtMs: START_MS, failures: 1, retryAtMs: START_MS + HOUR };
    await writeFile(
      file,
      JSON.stringify({ version: 2, entries: {}, lastChecks: { anthropic: theirs } }),
    );
    await rm(lock);
    await writing;
    expect((await savedFile()).lastChecks).toEqual({ anthropic: theirs, copilot: ours });
    expect(existsSync(lock)).toBe(false);
  });

  it("keeps a newer check another process saved while this one waited for the lock", async () => {
    await mkdir(dirname(file), { recursive: true });
    const lock = `${file}.lock`;
    await writeFile(lock, JSON.stringify({ pid: process.pid, token: "other" }));
    const copilot = fakeProvider();
    copilot.signInAs("settings-only", false);
    const store = makeStore([copilot.provider]);
    const checked = deferred<void>();
    store.subscribe((snapshot) => {
      if (only(snapshot).checkedAtMs !== undefined) checked.resolve();
    });
    const refreshing = store.refresh({ reason: "poll" });
    await checked.promise;

    // While this store waits to write its check, the other process saves a later 429 and lets go.
    clock += MINUTE;
    const theirs = { checkedAtMs: clock, failures: 1, retryAtMs: clock + HOUR };
    await writeFile(
      file,
      JSON.stringify({ version: 2, entries: {}, lastChecks: { anthropic: theirs } }),
    );
    clock += MINUTE;
    await rm(lock);
    await refreshing;
    expect((await savedFile()).lastChecks).toEqual({
      anthropic: theirs,
      copilot: { checkedAtMs: START_MS, failures: 0 },
    });
  });

  it("writes nothing while another process keeps the lock, and saves it all later", async () => {
    await mkdir(dirname(file), { recursive: true });
    // Another process holds the lock: it read the file and stalls before its write.
    const lock = `${file}.lock`;
    await writeFile(lock, JSON.stringify({ pid: process.pid, token: "other" }));
    const copilot = fakeProvider();
    copilot.signInAs("settings-only", false);
    const store = makeStore([copilot.provider]);
    // After 2 s this store gives up on the lock.
    await store.refresh({ reason: "poll" });
    expect(existsSync(file)).toBe(false);

    // The other process writes what it read and its own check, and lets go.
    const theirs = { checkedAtMs: START_MS, failures: 1, retryAtMs: START_MS + HOUR };
    await writeFile(
      file,
      JSON.stringify({ version: 2, entries: {}, lastChecks: { anthropic: theirs } }),
    );
    await rm(lock);
    await store.dispose();
    expect((await savedFile()).lastChecks).toEqual({
      anthropic: theirs,
      copilot: { checkedAtMs: START_MS, failures: 0 },
    });
  });

  it("records a reset notice once when a window refills", async () => {
    const copilot = fakeProvider();
    const store = await storePastWeeklyReset(copilot, { account: "pro" });
    copilot.fetch.mockResolvedValue(refilled({ account: "pro" }));
    const notice = {
      id: `copilot.weekly|pro||${RESETS_AT}`,
      rowId: "copilot.weekly",
      providerId: "copilot",
      account: "pro",
      label: "weekly",
      window: "week",
      percentRemaining: 100,
      atMs: START_MS + 2 * HOUR,
    };
    expect((await store.refresh({ reason: "poll" })).resetNotices).toEqual([notice]);

    clock += MINUTE;
    expect((await store.refresh({ reason: "poll" })).resetNotices).toEqual([notice]);
    // Another process sees it too.
    expect((await makeStore([copilot.provider], 0).snapshot()).resetNotices).toEqual([notice]);

    clock += HOUR;
    expect((await store.refresh({ reason: "poll" })).resetNotices).toEqual([]);
  });

  it("keeps a reset notice's full 80-character label and account in the file", async () => {
    const long = "😀".repeat(80);
    const copilot = fakeProvider();
    const store = await storePastWeeklyReset(copilot, { label: long, account: long });
    copilot.fetch.mockResolvedValue(refilled({ label: long, account: long }));
    await store.refresh({ reason: "poll" });

    const [notice] = (await makeStore([copilot.provider], 0).snapshot()).resetNotices;
    expect(notice).toMatchObject({ label: long, account: long });
  });

  it("gives no reset notice for windows that don't refill or rows that didn't reset", async () => {
    const later = new Date(START_MS + 5 * HOUR).toISOString();
    const copilot = fakeProvider();
    copilot.fetch.mockResolvedValue(
      ok([
        row("session", 5, { window: "session", resetsAt: RESETS_AT }),
        row("weekly", 5, { resetsAt: RESETS_AT }),
        row("budget", 5, { type: "budget", resetsAt: RESETS_AT }),
      ]),
    );
    const store = makeStore([copilot.provider], 0);
    await store.refresh({ reason: "poll" });
    clock += 2 * HOUR;
    copilot.fetch.mockResolvedValue(
      ok([
        row("session", 100, { window: "session", resetsAt: later }),
        row("weekly", 3, { resetsAt: later }),
        row("budget", 100, { type: "budget", resetsAt: later }),
      ]),
    );
    expect((await store.refresh({ reason: "poll" })).resetNotices).toEqual([]);
  });

  it("tells subscribers about every change until they leave", async () => {
    const copilot = fakeProvider();
    const store = makeStore([copilot.provider]);
    const listener = vi.fn();
    const broken = vi.fn(() => {
      throw new Error("subscriber broke");
    });
    store.subscribe(broken);
    const leave = store.subscribe(listener);
    await store.refresh({ reason: "manual" });
    // First the providers it has (none checked yet), then the fetched rows.
    expect(listener).toHaveBeenCalledTimes(2);
    expect(only(listener.mock.lastCall?.[0]).rows).toEqual([row("allowance", 50)]);

    leave();
    await store.refresh({ reason: "manual" });
    expect(listener).toHaveBeenCalledTimes(2);
    expect(broken).toHaveBeenCalledTimes(3);
  });

  it("tells subscribers about the rows read from the file and about providers turned on or off", async () => {
    const copilot = fakeProvider("copilot");
    await makeStore([copilot.provider]).refresh({ reason: "manual" });

    const providers = [copilot.provider];
    const restarted = makeStore(providers, HOUR);
    const listener = vi.fn();
    restarted.subscribe(listener);
    await restarted.snapshot();
    expect(listener).toHaveBeenCalledOnce();
    expect(only(listener.mock.lastCall?.[0]).rows).toEqual([row("allowance", 50)]);

    await restarted.snapshot();
    expect(listener).toHaveBeenCalledOnce();

    providers.push(fakeProvider("openai").provider);
    await restarted.snapshot();
    expect(listener).toHaveBeenCalledTimes(2);
    expect(
      listener.mock.lastCall?.[0].providers.map((p: { providerId: string }) => p.providerId),
    ).toEqual(["copilot", "openai"]);
  });

  it("ignores a broken file and skips bad rows in a good one", async () => {
    const copilot = fakeProvider();
    await makeStore([copilot.provider]).refresh({ reason: "manual" });
    const saved = await savedFile();
    const [key] = Object.keys(saved.entries);
    if (!key) throw new Error("nothing saved");
    saved.entries[key]?.rows.push({ login: "", row: { ...row("bad", 1), id: "openai.stolen" } });
    await writeFile(file, JSON.stringify(saved));
    const restarted = only(await makeStore([copilot.provider], HOUR).snapshot());
    expect(restarted.rows).toEqual([row("allowance", 50)]);

    await writeFile(file, "{ not json");
    const fresh = only(await makeStore([copilot.provider], HOUR).snapshot());
    expect(fresh.rows).toEqual([]);
  });

  it("reads a file that still holds debug details and leaves them out of the next write", async () => {
    const copilot = fakeProvider();
    await makeStore([copilot.provider]).refresh({ reason: "manual" });
    const saved = await savedFile();
    const [key] = Object.keys(saved.entries);
    if (!key) throw new Error("nothing saved");
    expect(saved.entries[key]).not.toHaveProperty("debug");
    // As an older plugin wrote it.
    await writeFile(
      file,
      JSON.stringify({
        ...saved,
        entries: { [key]: { ...saved.entries[key], debug: [{ key: "source", value: "old" }] } },
      }),
    );

    const restarted = makeStore([copilot.provider], HOUR);
    expect(only(await restarted.snapshot())).toMatchObject({
      rows: [row("allowance", 50)],
      debug: [],
    });
    clock += 2 * HOUR;
    await restarted.refresh({ reason: "manual" });
    expect((await savedFile()).entries[key]).not.toHaveProperty("debug");
  });

  it("keeps a failing login's last rows and backs off when another login answers", async () => {
    const copilot = fakeProvider();
    copilot.fetch.mockResolvedValue({
      ...ok([row("allowance", 50, { account: "Home" }), row("allowance", 40, { account: "Work" })]),
      rowLogins: ["home-login", "work-login"],
    });
    const store = makeStore([copilot.provider], 0);
    await store.refresh({ reason: "poll" });

    clock += MINUTE;
    copilot.fetch.mockResolvedValue({
      rows: [row("allowance", 30, { account: "Home" })],
      rowLogins: ["home-login"],
      error: { code: "login_expired", detail: "Work: token expired" },
      debug: [],
    });
    const partial = only(await store.refresh({ reason: "poll" }));
    expect(partial.rows).toEqual([
      row("allowance", 30, { account: "Home" }),
      row("allowance", 40, { account: "Work" }),
    ]);
    expect(partial).toMatchObject({ okAtMs: START_MS + MINUTE, error: { code: "login_expired" } });

    clock += 30 * SECOND;
    await store.refresh({ reason: "poll" });
    expect(copilot.fetch).toHaveBeenCalledTimes(2);
    clock += 30 * SECOND;
    await store.refresh({ reason: "poll" });
    expect(copilot.fetch).toHaveBeenCalledTimes(3);
  });

  it("redacts credentials from a thrown error before it is shown or saved", async () => {
    const copilot = fakeProvider();
    copilot.fetch.mockRejectedValue(
      new Error("HTTP 401 Authorization: Bearer CANARYtoken0value0123 api_key=CANARYkey0value"),
    );
    const snapshot = await makeStore([copilot.provider]).refresh({ reason: "manual" });
    expect(only(snapshot).error).toMatchObject({ code: "login_expired" });
    expect(JSON.stringify(snapshot)).not.toContain("CANARY");
    expect(await readFile(file, "utf8")).not.toContain("CANARY");
  });

  it("keeps reset notices with the account that saw them", async () => {
    const copilot = fakeProvider();
    const store = await storePastWeeklyReset(copilot);
    copilot.fetch.mockResolvedValue(refilled());
    expect((await store.refresh({ reason: "poll" })).resetNotices).toHaveLength(1);

    // Bob never sees Alice's notice, nor does a process where the provider is off.
    copilot.signInAs("bob");
    expect((await makeStore([copilot.provider], HOUR).snapshot()).resetNotices).toEqual([]);
    expect((await makeStore([], HOUR).snapshot()).resetNotices).toEqual([]);
    copilot.signInAs("alice");
    expect((await makeStore([copilot.provider], HOUR).snapshot()).resetNotices).toHaveLength(1);
  });

  it("keeps a memory-only login's reset notices out of the file", async () => {
    const copilot = fakeProvider();
    copilot.signInAs("settings-only", false);
    const store = await storePastWeeklyReset(copilot);
    copilot.fetch.mockResolvedValue(refilled());
    expect((await store.refresh({ reason: "poll" })).resetNotices).toHaveLength(1);
    await makeStore([fakeProvider("openai").provider]).refresh({ reason: "manual" });
    expect(await readFile(file, "utf8")).not.toContain("copilot.weekly");

    store.invalidateIdentity();
    expect((await store.snapshot()).resetNotices).toEqual([]);
  });

  it("notices a reset that a provider reports only after repeating the old reset time", async () => {
    const copilot = fakeProvider();
    const store = await storePastWeeklyReset(copilot);

    // The provider's data lags: after the reset time it still reports the old window.
    expect((await store.refresh({ reason: "poll" })).resetNotices).toEqual([]);
    clock += HOUR;
    copilot.fetch.mockResolvedValue(refilled());
    const { resetNotices } = await store.refresh({ reason: "poll" });
    expect(resetNotices.map((notice) => notice.id)).toEqual([`copilot.weekly|||${RESETS_AT}`]);
  });

  it("drops a memory-only fetch that ran across a login change and shows that at once", async () => {
    const copilot = fakeProvider();
    copilot.signInAs("settings-only", false);
    const store = makeStore([copilot.provider]);
    await store.refresh({ reason: "manual" });

    const oldAccount = deferred<ProviderFetch>();
    copilot.fetch.mockReturnValueOnce(oldAccount.promise);
    copilot.fetch.mockResolvedValue(ok([row("allowance", 70)]));
    const running = store.refresh({ reason: "manual" });
    await vi.waitFor(() => expect(copilot.fetch).toHaveBeenCalledTimes(2));

    const listener = vi.fn();
    store.subscribe(listener);
    store.invalidateIdentity();
    // Cleared rows first, before any fetch answers; then the new login's rows.
    await vi.waitFor(() => expect(listener).toHaveBeenCalled());
    expect(only(listener.mock.calls[0]?.[0]).rows).toEqual([]);
    await vi.waitFor(() =>
      expect(only(listener.mock.lastCall?.[0]).rows).toEqual([row("allowance", 70)]),
    );
    expect(copilot.fetch).toHaveBeenCalledTimes(3);

    oldAccount.resolve(ok([row("allowance", 10)]));
    // The refresh started for the old login answers with the new login's rows.
    expect(only(await running).rows).toEqual([row("allowance", 70)]);
    expect(only(await store.snapshot()).rows).toEqual([row("allowance", 70)]);
    const seen = listener.mock.calls.flatMap(([snapshot]) => only(snapshot).rows);
    expect(seen).not.toContainEqual(row("allowance", 10));
  });

  it("disposes while another store still holds the check lock without starting a fetch", async () => {
    const owner = fakeProvider("anthropic");
    const pending = deferred<ProviderFetch>();
    owner.fetch.mockReturnValueOnce(pending.promise);
    const checking = makeStore([owner.provider]);
    const caller = fakeProvider("anthropic");
    const waiting = makeStore([caller.provider], 0);
    await checking.snapshot();
    await waiting.snapshot();
    const disposed = vi.fn();
    const disposing = waiting.dispose().then(disposed);
    try {
      await vi.waitFor(() => expect(disposed).toHaveBeenCalledOnce());
      expect((await readdir(dirname(file))).some((name) => name.endsWith(".lock"))).toBe(true);
    } finally {
      pending.resolve(ok([quotaRow("anthropic.week")]));
      await Promise.all([checking.dispose(), disposing]);
    }
    expect(caller.fetch).not.toHaveBeenCalled();
  });

  it("waits for running fetches and the last write when disposed", async () => {
    const copilot = fakeProvider();
    const pending = deferred<ProviderFetch>();
    copilot.fetch.mockReturnValueOnce(pending.promise);
    const store = makeStore([copilot.provider]);
    await store.snapshot();
    let disposed = false;
    const disposing = store.dispose().then(() => {
      disposed = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(disposed).toBe(false);

    pending.resolve(ok([row("allowance", 30)]));
    await disposing;
    expect(Object.values((await savedFile()).entries).map((entry) => entry.rows)).toEqual([
      [{ login: "", row: row("allowance", 30) }],
    ]);
    // A disposed store refuses new work.
    await expect(store.snapshot()).rejects.toThrow("disposed");
    expect(copilot.fetch).toHaveBeenCalledOnce();
  });

  it("keeps both entries when two stores write the same file at once", async () => {
    const copilot = fakeProvider("copilot");
    const openai = fakeProvider("openai");
    const one = makeStore([copilot.provider]);
    const two = makeStore([openai.provider]);
    await Promise.all([one.refresh({ reason: "manual" }), two.refresh({ reason: "manual" })]);
    const saved = await savedFile();
    expect(
      Object.keys(saved.entries)
        .map((key) => key.split("|")[0])
        .sort(),
    ).toEqual(["copilot", "openai"]);
  });

  it("names the providers serving the session's model, from the same settings read", async () => {
    const copilot = fakeProvider("copilot");
    const openai = fakeProvider("openai");
    const forModel = vi.fn((model: SessionModel) =>
      model.providerID === "openai" ? ["openai", "azure"] : [],
    );
    const store = makeStore([copilot.provider, openai.provider], HOUR, file, forModel);
    const snapshot = await store.snapshot({ model: { id: "gpt-5", providerID: "openai" } });
    expect(snapshot.currentModelProviderIds).toEqual(["openai"]);
    expect(await store.snapshot()).not.toHaveProperty("currentModelProviderIds");
    expect(await store.snapshot({ model: {} })).not.toHaveProperty("currentModelProviderIds");
  });

  it("refreshes only the providers serving the model when asked to", async () => {
    const copilot = fakeProvider("copilot");
    const openai = fakeProvider("openai");
    const forModel = (model: SessionModel) => (model.providerID === "openai" ? ["openai"] : []);
    const store = makeStore([copilot.provider, openai.provider], 0, file, forModel);
    const onlyModelProviders = true;
    const answered = await store.refresh({
      reason: "retry",
      model: { id: "gpt-5", providerID: "openai" },
      onlyModelProviders,
    });
    expect(answered.currentModelProviderIds).toEqual(["openai"]);
    expect([copilot.fetch.mock.calls.length, openai.fetch.mock.calls.length]).toEqual([0, 1]);

    await store.refresh({ reason: "retry", model: { id: "other" }, onlyModelProviders });
    await store.refresh({ reason: "retry", onlyModelProviders });
    expect([copilot.fetch.mock.calls.length, openai.fetch.mock.calls.length]).toEqual([0, 1]);
  });

  it("never answers a refresh with the old login's rows after a login change", async () => {
    const copilot = fakeProvider();
    const identity = vi.fn(async (): Promise<ProviderIdentity> => ({
      key: "alice",
      persist: true,
    }));
    copilot.provider.identity = identity;
    const store = makeStore([copilot.provider]);
    await store.refresh({ reason: "manual" });

    // The check after the next fetch is slow; Bob signs in meanwhile.
    const aliceLookup = deferred<ProviderIdentity>();
    identity
      .mockImplementationOnce(async () => ({ key: "alice", persist: true }))
      .mockImplementationOnce(() => aliceLookup.promise)
      .mockImplementation(async () => ({ key: "bob", persist: true }));
    copilot.fetch.mockResolvedValue(ok([row("allowance", 40)]));
    const running = store.refresh({ reason: "manual" });
    await vi.waitFor(() => expect(identity).toHaveBeenCalledTimes(4));
    const listener = vi.fn();
    store.subscribe(listener);
    store.invalidateIdentity();
    await vi.waitFor(() => expect(copilot.fetch).toHaveBeenCalledTimes(3));
    await vi.waitFor(() =>
      expect(only(listener.mock.lastCall?.[0]).rows).toEqual([row("allowance", 40)]),
    );

    aliceLookup.resolve({ key: "alice", persist: true });
    // The refresh Alice started answers with Bob's rows.
    expect(only(await running).rows).toEqual([row("allowance", 40)]);
    // Later answers are Bob's.
    copilot.fetch.mockResolvedValue(ok([row("allowance", 99)]));
    expect(only(await store.refresh({ reason: "manual" })).rows).toEqual([row("allowance", 99)]);
  });

  it("waits for a refresh still reading its providers and refuses work after dispose", async () => {
    const copilot = fakeProvider();
    const providersRead = deferred<void>();
    const store = createQuotaStore({
      source: async () => {
        await providersRead.promise;
        return { providers: [copilot.provider], minIntervalMs: 0 };
      },
      file,
      now: () => clock,
      log: () => {},
    });
    stores.push(store);
    const refreshing = store.refresh({ reason: "manual" });
    const disposing = store.dispose();
    providersRead.resolve();
    await disposing;

    await expect(refreshing).resolves.toBeDefined();
    expect(copilot.fetch).not.toHaveBeenCalled();
    await expect(readFile(file)).rejects.toThrow();
    await expect(store.refresh({ reason: "manual" })).rejects.toThrow("disposed");
    await expect(store.snapshot()).rejects.toThrow("disposed");
  });

  it(
    "gives up on a login, provider list or fetch that never answers",
    { timeout: 2000 },
    async () => {
      const never = () => new Promise<never>(() => {});
      const stuck: StoreProvider = {
        id: "copilot",
        label: "Copilot",
        identity: never,
        fetch: never,
      };
      const timeouts = { readMs: 20, fetchMs: 20 };
      const store = createQuotaStore({
        source: async () => ({ providers: [stuck], minIntervalMs: 0 }),
        file,
        now: () => clock,
        log: () => {},
        timeouts,
      });
      const snapshot = await store.refresh({ reason: "manual" });
      expect(only(snapshot).error).toMatchObject({ code: "timeout" });
      await store.dispose();

      const noProviders = createQuotaStore({ source: never, file, now: () => clock, timeouts });
      await expect(noProviders.refresh({ reason: "manual" })).rejects.toThrow("timed out");
      await noProviders.dispose();
    },
  );

  it("numbers logins that share a name by login, so one failing keeps its number", async () => {
    const copilot = fakeProvider();
    copilot.fetch.mockResolvedValue({
      ...ok([row("allowance", 50, { account: "Pro" }), row("allowance", 40, { account: "Pro" })]),
      rowLogins: ["first", "second"],
    });
    const store = makeStore([copilot.provider], 0);
    const before = only(await store.refresh({ reason: "poll" })).rows;
    const accountOf = (rows: QuotaRow[], percent: number) =>
      rows.find((item) => item.percentRemaining === percent)?.account;
    expect([accountOf(before, 50), accountOf(before, 40)].sort()).toEqual(["Pro", "Pro 2"]);

    // The first login fails; the second answers alone.
    clock += MINUTE;
    copilot.fetch.mockResolvedValue({
      rows: [row("allowance", 30, { account: "Pro" })],
      rowLogins: ["second"],
      error: { code: "login_expired", detail: "first: token expired" },
      debug: [],
    });
    const after = only(await store.refresh({ reason: "poll" })).rows;
    expect(after).toHaveLength(2);
    expect(accountOf(after, 50)).toBe(accountOf(before, 50));
    expect(accountOf(after, 30)).toBe(accountOf(before, 40));
  });

  it("numbers logins around names rows already have and gives each login its own notice", async () => {
    const copilot = fakeProvider();
    // Two logins without a name and one named "Account 2", all on the same window.
    const answer = (percent: number, at: string): ProviderFetch => ({
      rows: [
        row("weekly", percent, { resetsAt: at }),
        row("weekly", percent, { resetsAt: at }),
        row("weekly", percent, { resetsAt: at, account: "Account 2" }),
      ],
      rowLogins: ["first", "second", "third"],
      debug: [],
    });
    const accounts = (items: Array<{ account?: string }>) =>
      items.map((item) => item.account ?? "(none)").sort();
    copilot.fetch.mockResolvedValue(answer(5, RESETS_AT));
    const store = makeStore([copilot.provider], 0);
    const before = only(await store.refresh({ reason: "poll" })).rows;
    expect(accounts(before)).toEqual(["(none)", "Account 2", "Account 3"]);
    expect(before[2]?.account).toBe("Account 2");

    // All three reset at once: three notices.
    clock += 2 * HOUR;
    copilot.fetch.mockResolvedValue(answer(100, NEXT_RESETS_AT));
    const { resetNotices } = await store.refresh({ reason: "poll" });
    expect(accounts(resetNotices)).toEqual(["(none)", "Account 2", "Account 3"]);
    expect(new Set(resetNotices.map((notice) => notice.id)).size).toBe(3);
  });

  it("still fetches after a login change when an older refresh finishes reading with it", async () => {
    const copilot = fakeProvider();
    const identityRead = deferred<ProviderIdentity>();
    const identity = vi.fn(() => identityRead.promise);
    copilot.provider.identity = identity;
    const store = makeStore([copilot.provider], 0);
    const listener = vi.fn();
    store.subscribe(listener);
    const old = store.refresh({ reason: "manual" });
    await vi.waitFor(() => expect(identity).toHaveBeenCalledTimes(1));
    store.invalidateIdentity();
    await vi.waitFor(() => expect(identity).toHaveBeenCalledTimes(2));

    // Both operations read who is signed in from the same answer, in the same tick.
    identityRead.resolve({ key: "bob", persist: true });
    // The older refresh runs again for Bob.
    expect(only(await old).rows).toEqual([row("allowance", 50)]);
    expect(copilot.fetch).toHaveBeenCalled();
    await vi.waitFor(() =>
      expect(only(listener.mock.lastCall?.[0]).rows).toEqual([row("allowance", 50)]),
    );
  });

  it("treats a snapshot file of another version exactly like no file", async () => {
    const copilot = fakeProvider();
    async function firstLook() {
      const store = makeStore([copilot.provider]);
      // Each store names itself with a new server id.
      const snapshot = { ...(await store.snapshot()), serverId: "" };
      await store.dispose();
      return { snapshot, saved: await readFile(file, "utf8") };
    }
    const withoutFile = await firstLook();
    const [key] = Object.keys((await savedFile()).entries);
    if (!key) throw new Error("nothing saved");
    // A recent entry: had it been read, the store would show it and not fetch.
    const entry = {
      providerId: "copilot",
      rows: [row("old", 10)],
      okAtMs: clock,
      checkedAtMs: clock,
      failures: 0,
      debug: [],
      notices: [],
      resetSeenAtMs: {},
    };
    for (const version of [1, 3]) {
      await writeFile(file, JSON.stringify({ version, entries: { [key]: entry } }));
      expect(await firstLook()).toEqual(withoutFile);
    }
    expect(copilot.fetch).toHaveBeenCalledTimes(3);
  });

  it("works without a file", async () => {
    const copilot = fakeProvider();
    const store = makeStore([copilot.provider], 5 * MINUTE, null);
    expect(only(await store.refresh({ reason: "manual" })).rows).toEqual([row("allowance", 50)]);
    await expect(readFile(file)).rejects.toThrow();
  });
});
