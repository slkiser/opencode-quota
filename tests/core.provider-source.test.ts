import { createHash } from "node:crypto";
import { readFile, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { readSavedState } from "../src/core/persist.js";
import {
  createCachedProviderSource,
  keyedLogins,
  loadProviderSource,
  providerContext,
} from "../src/core/provider-source.js";
import { createQuotaStore } from "../src/core/store.js";
import type { QuotaProvider } from "../src/lib/entries.js";
import { bindCredentialSource } from "../src/lib/opencode-auth.js";
import { buildQuotaExportFromSnapshot } from "../src/lib/quota-export.js";
import {
  __resetResolvedAuthIdentityForTests,
  deriveResolvedAuthIdentity,
  getResolvedAuthIdentityKeyPath,
} from "../src/lib/resolved-auth-identity.js";
import * as windowsAcl from "../src/lib/windows-identity-acl.js";
import type { ProviderFetchResult } from "../src/providers/contract.js";
import { deepseekProvider } from "../src/providers/deepseek.js";
import { googleAgyAcpProvider } from "../src/providers/google-agy-acp.js";
import { minimaxChinaCodingPlanProvider } from "../src/providers/minimax-coding-plan.js";
import { defaultSettings } from "../src/settings/index.js";
import { answer, percentRow, quotaRow } from "./helpers/fake-answers.js";
import { useOpencodeFolders } from "./helpers/opencode-folders.js";
import { fakeHttp } from "./helpers/provider-fetch.js";

const runtime = useOpencodeFolders();
/** The registered providers every host below names. */
const registry = { providers: [] as QuotaProvider[] };

const POSIX_IDENTITY_STORAGE = process.platform !== "win32" && typeof process.getuid === "function";
const EMAIL = "alice@example.com";

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

/** A provider that is always available and answers with `fetch`. */
function fakeProvider(id: string, fetch: () => Promise<ProviderFetchResult>): QuotaProvider {
  return { id, cachePolicy: { kind: "account-neutral" }, isAvailable: async () => true, fetch };
}

function hostFor(...providers: QuotaProvider[]) {
  registry.providers = providers;
  const loaded = {
    path: "settings.jsonc",
    exists: true,
    settings: defaultSettings(),
    issues: [],
    fromFile: [],
    notRead: [],
  };
  return {
    listProviderIds: async () => [],
    workspaceRoot: runtime.root,
    locationDirectory: runtime.root,
    settings: () => loaded,
    providers: () => registry.providers,
  };
}

/** A store over `provider` with the default settings, saving to this test's snapshot file. */
function storeFor(provider: QuotaProvider) {
  const host = hostFor(provider);
  return createQuotaStore({
    source: () => loadProviderSource(host),
    file: join(runtime.root, "state", "snapshot-v6.json"),
    log: () => {},
  });
}

/** One Copilot login on the "pro" plan with its premium requests left. */
function copilotPlan(login: string, percentRemaining: number) {
  return {
    name: "Copilot (pro)",
    login,
    rows: [percentRow("allowance", "Premium requests", percentRemaining, { window: "month" })],
  };
}

describe("server provider availability", () => {
  it("shares only the same Location and model's checks until the read expires", async () => {
    vi.useFakeTimers({ toFake: ["performance"] });
    try {
      const isAvailable = vi.fn().mockResolvedValue(true);
      const host = hostFor({ ...fakeProvider("copilot", async () => answer()), isAvailable });
      const first = createCachedProviderSource(host);
      const second = createCachedProviderSource({
        ...host,
        locationDirectory: join(runtime.root, "second"),
      });
      const model = { providerID: "github-copilot", id: "first" };
      await Promise.all([first.load(model), first.load({ ...model })]);
      vi.advanceTimersByTime(29_999);
      await first.load(model);
      expect(isAvailable).toHaveBeenCalledOnce();

      await first.load({ ...model, id: "other" });
      await second.load(model);
      expect(isAvailable).toHaveBeenCalledTimes(3);

      vi.advanceTimersByTime(1);
      isAvailable.mockResolvedValue(false);
      expect((await first.load(model)).providers).toEqual([]);
      expect(isAvailable).toHaveBeenCalledTimes(4);
    } finally {
      vi.useRealTimers();
    }
  });

  it("can retry a failed availability check on the next read", async () => {
    const isAvailable = vi
      .fn()
      .mockRejectedValueOnce(new Error("not ready"))
      .mockResolvedValue(true);
    const source = createCachedProviderSource(
      hostFor({ ...fakeProvider("copilot", async () => answer()), isAvailable }),
    );
    expect((await source.load()).providers).toEqual([]);
    expect((await source.load()).providers.map(({ id }) => id)).toEqual(["copilot"]);
    expect(isAvailable).toHaveBeenCalledTimes(2);
  });

  it("rediscovers the same model when its credential scope changes without an event", async () => {
    let credentialScope = "first-login";
    const isAvailable = vi.fn(async () => credentialScope === "first-login");
    const source = createCachedProviderSource(
      hostFor({
        ...fakeProvider("copilot", async () => answer()),
        cachePolicy: {
          kind: "resolved-auth",
          resolveScope: async () => credentialScope,
          resolveIdentity: async () => null,
        },
        isAvailable,
      }),
    );
    const model = { providerID: "github-copilot", id: "first" };
    expect((await source.load(model)).providers).toHaveLength(1);
    credentialScope = "other-login";
    expect((await source.load(model)).providers).toEqual([]);
    expect((await source.load(model)).providers).toEqual([]);
    expect(isAvailable).toHaveBeenCalledTimes(2);
  });

  it("starts the TTL when availability checks finish", async () => {
    vi.useFakeTimers({ toFake: ["performance"] });
    const started = Promise.withResolvers<void>();
    const blocked = Promise.withResolvers<boolean>();
    const isAvailable = vi.fn(async () => {
      started.resolve();
      return blocked.promise;
    });
    const source = createCachedProviderSource(
      hostFor({ ...fakeProvider("copilot", async () => answer()), isAvailable }),
    );
    try {
      const first = source.load();
      await started.promise;
      vi.advanceTimersByTime(10_000);
      blocked.resolve(true);
      await first;
      vi.advanceTimersByTime(29_999);
      await source.load();
      expect(isAvailable).toHaveBeenCalledOnce();
      vi.advanceTimersByTime(1);
      await source.load();
      expect(isAvailable).toHaveBeenCalledTimes(2);
    } finally {
      blocked.resolve(false);
      vi.useRealTimers();
    }
  });

  it("starts a new check on the next snapshot after a provider read times out", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const started = Promise.withResolvers<void>();
    const blocked = Promise.withResolvers<boolean>();
    const isAvailable = vi
      .fn()
      .mockResolvedValue(true)
      .mockImplementationOnce(() => {
        started.resolve();
        return blocked.promise;
      });
    const source = createCachedProviderSource(
      hostFor({ ...fakeProvider("copilot", async () => answer()), isAvailable }),
    );
    const store = createQuotaStore({
      source: source.load,
      file: null,
      timeouts: { readMs: 100, fetchMs: 100 },
    });
    try {
      const first = expect(store.snapshot({ refresh: false })).rejects.toThrow(
        "reading the quota providers timed out",
      );
      await started.promise;
      await vi.advanceTimersByTimeAsync(100);
      await first;

      const next = store.snapshot({ refresh: false });
      await expect(next).resolves.toMatchObject({ providers: [{ providerId: "copilot" }] });
      blocked.resolve(false);
      await expect(store.snapshot({ refresh: false })).resolves.toMatchObject({
        providers: [{ providerId: "copilot" }],
      });
      expect(isAvailable).toHaveBeenCalledTimes(2);
    } finally {
      blocked.resolve(false);
      vi.useRealTimers();
      await store.dispose();
    }
  });

  it("shares a pending check until the last reader aborts", async () => {
    const started = Promise.withResolvers<void>();
    const blocked = Promise.withResolvers<boolean>();
    const isAvailable = vi
      .fn()
      .mockResolvedValue(true)
      .mockImplementationOnce(() => {
        started.resolve();
        return blocked.promise;
      });
    const source = createCachedProviderSource(
      hostFor({ ...fakeProvider("copilot", async () => answer()), isAvailable }),
    );
    const first = new AbortController();
    const second = new AbortController();
    const third = new AbortController();
    const requests = [source.load(undefined, { signal: first.signal, freshAvailability: false })];
    try {
      await started.promise;
      requests.push(source.load(undefined, { signal: second.signal, freshAvailability: false }));
      await new Promise<void>((resolve) => setImmediate(resolve));
      first.abort();

      requests.push(source.load(undefined, { signal: third.signal, freshAvailability: false }));
      await new Promise<void>((resolve) => setImmediate(resolve));
      expect(isAvailable).toHaveBeenCalledOnce();

      second.abort();
      third.abort();
      expect((await source.load()).providers).toHaveLength(1);
      expect(isAvailable).toHaveBeenCalledTimes(2);
    } finally {
      blocked.resolve(false);
      await Promise.allSettled(requests);
    }
  });

  it("keeps a read that started before invalidation out of the new cache", async () => {
    const waiting = Promise.withResolvers<string>();
    const scopeStarted = Promise.withResolvers<void>();
    const host = hostFor({
      ...fakeProvider("copilot", async () => answer()),
      cachePolicy: {
        kind: "resolved-auth",
        resolveIdentity: async () => null,
        resolveScope: vi
          .fn()
          .mockImplementationOnce(() => {
            scopeStarted.resolve();
            return waiting.promise;
          })
          .mockResolvedValue("scope"),
      },
      isAvailable: async (ctx) => !ctx.config.openaiCodexCliSource,
    });
    const source = createCachedProviderSource(host);
    const old = source.load();
    await scopeStarted.promise;
    host.settings().settings.providers.openai.codexCliSource = true;
    source.invalidate();
    waiting.resolve("scope");
    expect((await old).providers).toHaveLength(1);
    expect((await source.load()).providers).toEqual([]);
  });
});

describe("provider source logins", () => {
  beforeEach(() => {
    __resetResolvedAuthIdentityForTests();
  });

  afterEach(() => {
    __resetResolvedAuthIdentityForTests();
  });

  it("checks found and later registered providers unless their id is switched off", async () => {
    const first = fakeProvider("copilot", async () => answer());
    const later = fakeProvider("future-provider", async () => answer());
    registry.providers = [first];
    const loaded = {
      path: "settings.jsonc",
      exists: true,
      settings: defaultSettings(),
      issues: [],
      fromFile: [],
      notRead: [],
    };
    const host = {
      listProviderIds: async () => [],
      workspaceRoot: runtime.root,
      locationDirectory: runtime.root,
      settings: () => loaded,
      providers: () => registry.providers,
    };
    expect((await loadProviderSource(host)).providers.map(({ id }) => id)).toEqual(["copilot"]);
    loaded.settings.providers.off = ["copilot"];
    registry.providers = [first, later];
    expect((await loadProviderSource(host)).providers.map(({ id }) => id)).toEqual([
      "future-provider",
    ]);
    expect(providerContext(host).config.enabledProviders).toEqual(["future-provider"]);
  });

  it("aborts a pending DeepSeek request at the store deadline and backs off with cached rows", async () => {
    vi.stubEnv("DEEPSEEK_API_KEY", "test-key");
    const host = hostFor(deepseekProvider);
    host.settings().settings.providers.checking.minIntervalMs = 0;
    let now = Date.parse("2026-01-01T12:00:00Z");
    const store = createQuotaStore({
      source: () => loadProviderSource(host),
      file: null,
      now: () => now,
      timeouts: { readMs: 2_000, fetchMs: 1_000 },
    });
    const unbind = bindCredentialSource({
      kind: "opencode-integration-api",
      readRows: async () => [],
    });
    const http = fakeHttp(() => ({ is_available: true }));
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const [first] = (await store.refresh({ reason: "manual" })).providers;
      expect(first.rows).toHaveLength(1);
      now += 1_000;
      const pending = Promise.withResolvers<AbortSignal>();
      http.mockImplementationOnce((_url, init) => {
        const signal = init!.signal!;
        pending.resolve(signal);
        return new Promise((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(new Error("network failure")));
        });
      });
      const refresh = store.refresh({ reason: "manual" });
      const signal = await pending.promise;
      expect(signal.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(signal.aborted).toBe(true);
      expect((await refresh).providers[0]).toMatchObject({
        error: { code: "timeout" },
        rows: first.rows,
        okAtMs: first.okAtMs,
        checkedAtMs: now,
        refreshing: false,
      });
      now += 59_999;
      await store.refresh({ reason: "poll" });
      expect(http).toHaveBeenCalledTimes(2);
      now++;
      expect((await store.refresh({ reason: "poll" })).providers[0].error).toBeUndefined();
      expect(http).toHaveBeenCalledTimes(3);
    } finally {
      unbind();
      await store.dispose();
    }
  });

  it("raises only a provider's own floor to a longer checking interval", async () => {
    const host = hostFor(
      { ...fakeProvider("anthropic", async () => answer()), minIntervalMs: 300_000 },
      fakeProvider("copilot", async () => answer()),
      fakeProvider("cursor", async () => answer()),
    );
    const intervals = async (configured: number) => {
      host.settings().settings.providers.checking.minIntervalMs = configured;
      return (await loadProviderSource(host)).providers.map(({ minIntervalMs }) => minIntervalMs);
    };
    expect(await intervals(60_000)).toEqual([300_000, undefined, 0]);
    expect(await intervals(600_000)).toEqual([600_000, undefined, 0]);
  });

  it("shares one automatic Anthropic check and saved login across different Cursor plans", async () => {
    const reply = Promise.withResolvers<ProviderFetchResult>();
    const fetch = vi.fn(() => reply.promise);
    const anthropic = { ...fakeProvider("anthropic", fetch), minIntervalMs: 300_000 };
    const file = join(runtime.root, "snapshot-v6.json");
    const open = (plan: "none" | "pro") => {
      const host = hostFor(anthropic);
      host.settings().settings.providers.cursor.plan = plan;
      return createQuotaStore({ source: () => loadProviderSource(host), file });
    };
    const first = open("none");
    const second = open("pro");
    try {
      await first.snapshot();
      await second.snapshot();
      const locks = (await readdir(runtime.root)).filter((name) => name.endsWith(".lock"));
      expect(locks).toHaveLength(1);
      expect(fetch).toHaveBeenCalledOnce();
      reply.resolve(
        answer({ name: "Work", login: "work", rows: [percentRow("week", "Week", 73)] }),
      );
      const [a, b] = await Promise.all(
        [first, second].map((store) => store.refresh({ reason: "poll" })),
      );
      expect(a.providers[0]?.rows).toMatchObject([{ percentRemaining: 73 }]);
      expect(b.providers[0]?.rows).toEqual(a.providers[0]?.rows);
      expect((await readSavedState(file)).entries.size).toBe(1);
      expect(fetch).toHaveBeenCalledOnce();
    } finally {
      reply.resolve(answer());
      await Promise.all([first.dispose(), second.dispose()]);
    }
  });

  it("changes only the relevant quota identity when provider settings change", async () => {
    const ids = ["anthropic", "cursor", "opencode", "opencode-go", "copilot"];
    const host = hostFor(...ids.map((id) => fakeProvider(id, async () => answer())));
    const settings = host.settings().settings.providers;
    const keys = async () => {
      const { providers } = await loadProviderSource(host);
      return Promise.all(providers.map(async (provider) => (await provider.identity()).key));
    };
    let before = await keys();
    const changedOnly = async (id: string) => {
      const after = await keys();
      expect(ids.filter((_, index) => before[index] !== after[index])).toEqual([id]);
      before = after;
    };
    settings.anthropic.binaryPath = "/custom/claude";
    await changedOnly("anthropic");
    settings.cursor.plan = "pro";
    await changedOnly("cursor");
    settings.cursor.includedApiUsd = 25;
    await changedOnly("cursor");
    settings.cursor.billingCycleStartDay = 14;
    await changedOnly("cursor");
    settings.opencode.monthlyLimitUsd = 42;
    await changedOnly("opencode");
  });

  it.each([
    { runtimeId: "minimax", expected: [] },
    { runtimeId: "minimax-china-coding-plan", expected: ["minimax-china-coding-plan"] },
  ])(
    "discovers and matches MiniMax China with default settings for $runtimeId",
    async ({ runtimeId, expected }) => {
      vi.stubEnv("MINIMAX_CHINA_CODING_PLAN_API_KEY", "china-key");
      registry.providers = [minimaxChinaCodingPlanProvider];
      const loaded = {
        path: "settings.jsonc",
        exists: true,
        settings: defaultSettings(),
        issues: [],
        fromFile: [],
        notRead: [],
      };
      const host = {
        listProviderIds: async () => [runtimeId],
        workspaceRoot: runtime.root,
        locationDirectory: runtime.root,
        settings: () => loaded,
        providers: () => registry.providers,
      };

      const source = await loadProviderSource(host);

      expect(loaded.settings.providers.off).toEqual([]);
      expect(source.providers.map(({ id }) => id)).toEqual(expected);
      expect(source.providerIdsForModel?.({ id: "MiniMax-M2.7", providerID: runtimeId })).toEqual(
        expected,
      );
      expect(source.providerIdsForModel?.({ id: `${runtimeId}/MiniMax-M2.7` })).toEqual(expected);
    },
  );

  it("limits Google AGY (ACP) rows to the selected model's family", async () => {
    const source = await loadProviderSource({
      ...hostFor(googleAgyAcpProvider),
      listProviderIds: async () => ["google-agy-acp"],
    });
    const prefixes = (id: string) =>
      source.rowPrefixesForModel?.({ id, providerID: "google-agy-acp" })?.["google-agy-acp"];

    expect(prefixes("gemini-4-neon-medium")).toEqual(["google-agy-acp.gemini."]);
    expect(prefixes("claude-sonnet-4-6")).toEqual(["google-agy-acp.claude_gpt."]);
  });

  it.runIf(POSIX_IDENTITY_STORAGE)(
    "keys logins with the install's protected key, so a saved login can't be matched to an email",
    async () => {
      const [login, none] = await keyedLogins("google-gemini-cli", [EMAIL, ""]);
      expect(none).toBe("");
      expect(login).not.toContain("alice");
      expect(await keyedLogins("google-gemini-cli", [EMAIL])).toEqual([login]);
      expect(await keyedLogins("google-agy", [EMAIL])).not.toEqual([login]);

      // The store saves a hash of the keyed id, never one anyone can recompute from an email.
      const row = quotaRow("google-gemini-cli.pro", {
        label: "Pro",
        window: "day",
        percentRemaining: 50,
      });
      const file = join(runtime.root, "state", "snapshot-v6.json");
      const store = createQuotaStore({
        source: async () => ({
          providers: [
            {
              id: "google-gemini-cli",
              label: "Gemini CLI",
              identity: async () => ({ key: "account", persist: true }),
              fetch: async () => ({ rows: [row], rowLogins: [login ?? ""], debug: [] }),
            },
          ],
          minIntervalMs: 0,
        }),
        file,
        log: () => {},
      });
      await store.refresh({ reason: "manual" });
      await store.dispose();
      const saved = await readFile(file, "utf8");
      expect(saved).not.toContain(sha256(EMAIL).slice(0, 16));
      expect(saved).not.toContain("alice");

      // Another install (another key) gets other ids.
      await rm(join(runtime.root, "state"), { recursive: true, force: true });
      __resetResolvedAuthIdentityForTests();
      expect(await keyedLogins("google-gemini-cli", [EMAIL])).not.toEqual([login]);
    },
  );
});

describe("export of a check and of the saved snapshot", () => {
  afterEach(() => {
    registry.providers = [];
  });

  /** `provider`'s part of the export after a check, and after a restart reads the file. */
  async function checkThenReload(provider: QuotaProvider) {
    const nowMs = Date.now();
    const checking = storeFor(provider);
    const checked = await checking.refresh({ reason: "manual" });
    await checking.dispose();
    const reading = storeFor(provider);
    const reloaded = await reading.snapshot({ refresh: false });
    await reading.dispose();
    return [checked, reloaded].map(
      (snapshot) => buildQuotaExportFromSnapshot(snapshot, nowMs).providers[provider.id],
    );
  }

  it("shows the provider's last failure, not its kept rows, until a check works again", async () => {
    const left = (percentRemaining: number) =>
      answer({
        name: "Claude",
        rows: [percentRow("weekly", "Weekly", percentRemaining, { window: "week" })],
      });
    const answers: ProviderFetchResult[] = [
      left(80),
      answer({ name: "Claude", errors: ["HTTP 503"] }),
      left(70),
    ];
    const store = storeFor(
      fakeProvider("anthropic", async () => answers.shift() as ProviderFetchResult),
    );
    const checkThenExport = async () => {
      const snapshot = await store.refresh({ reason: "manual" });
      return buildQuotaExportFromSnapshot(snapshot).providers.anthropic;
    };

    expect(await checkThenExport()).toMatchObject({
      status: "ok",
      entries: [{ name: "Anthropic Weekly", window: "Weekly", percentRemaining: 80 }],
    });
    expect(await checkThenExport()).toMatchObject({
      status: "error",
      error: "Provider error 503",
    });
    expect(await checkThenExport()).toMatchObject({
      status: "ok",
      entries: [{ percentRemaining: 70 }],
    });
    await store.dispose();

    // The part stays in memory: the snapshot file, which the terminal command reads, has rows.
    const saved = await readFile(join(runtime.root, "state", "snapshot-v6.json"), "utf8");
    expect(saved).not.toContain("exportPart");
  });

  it("numbers two accounts with one name alike in the check's export and after a reload", async () => {
    const [checked, reloaded] = await checkThenReload(
      fakeProvider("copilot", async () =>
        answer(copilotPlan("alice-id", 80), copilotPlan("bob-id", 40)),
      ),
    );

    expect(reloaded).toEqual(checked);
    const entries = checked?.status === "ok" ? checked.entries : [];
    expect(entries.map((entry) => entry.id)).toEqual(["copilot.allowance", "copilot.allowance"]);
    expect(new Set(entries.map((entry) => entry.account))).toEqual(new Set(["pro", "pro 2"]));
    expect(new Set(entries.map((entry) => entry.name))).toEqual(
      new Set(["Copilot (pro) Premium requests", "Copilot (pro 2) Premium requests"]),
    );
  });

  it("keeps an account's number in the check's export while the other login fails", async () => {
    const answers = [answer(copilotPlan("alice-id", 80), copilotPlan("bob-id", 40))];
    const store = storeFor(
      fakeProvider("copilot", async () => answers.shift() as ProviderFetchResult),
    );
    const checkThenExport = async () => {
      const snapshot = await store.refresh({ reason: "manual" });
      const part = buildQuotaExportFromSnapshot(snapshot).providers.copilot;
      return part?.status === "ok" || part?.status === "partial" ? part.entries : [];
    };

    const first = await checkThenExport();
    // The login numbered "pro 2" answers again; the other one fails, so its rows are kept.
    const second = first.find((entry) => entry.account === "pro 2");
    const secondLogin =
      second?.renderType === "percent" && second.percentRemaining === 80 ? "alice-id" : "bob-id";
    const otherLogin = secondLogin === "alice-id" ? "bob-id" : "alice-id";
    answers.push(
      answer(
        { name: "Copilot (pro)", login: otherLogin, errors: ["HTTP 503"] },
        copilotPlan(secondLogin, 5),
      ),
    );
    const failed = await checkThenExport();
    await store.dispose();

    expect(failed).toEqual([{ ...second, percentRemaining: 5 }]);
  });

  it("writes a check that reported nothing as the same error after a reload", async () => {
    const [checked, reloaded] = await checkThenReload(
      fakeProvider("anthropic", async () => answer({ name: "Claude" })),
    );

    expect(checked).toMatchObject({ status: "error", error: "Nothing reported" });
    expect(reloaded).toEqual(checked);
  });
});

describe("a resolved-auth login on Windows", () => {
  const originalPlatform = Object.getOwnPropertyDescriptor(process, "platform");

  beforeEach(() => {
    Object.defineProperty(process, "platform", { configurable: true, value: "win32" });
    __resetResolvedAuthIdentityForTests();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalPlatform) Object.defineProperty(process, "platform", originalPlatform);
    __resetResolvedAuthIdentityForTests();
    registry.providers = [];
  });

  it("uses memory when ACL verification fails: a poll within the interval is answered from memory, and only the last check is saved", async () => {
    vi.spyOn(windowsAcl, "checkWindowsIdentityAcl").mockImplementation(() => {
      throw new Error("ACL verification failed");
    });
    const login = { token: "token-one" };
    const fetch = vi.fn(async () =>
      answer({ name: "Z.ai", rows: [percentRow("weekly", "Weekly", 60, { window: "week" })] }),
    );
    const store = storeFor({
      id: "zai",
      cachePolicy: {
        kind: "resolved-auth",
        resolveIdentity: async () =>
          deriveResolvedAuthIdentity({
            providerId: "zai",
            principal: { kind: "credential", value: login.token },
          }),
      },
      isAvailable: async () => true,
      fetch,
    });

    await store.refresh({ reason: "poll" });
    const second = await store.refresh({ reason: "poll" });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(second.providers[0]?.rows).toHaveLength(1);

    // Another account is checked at once, not answered with the first one's rows.
    login.token = "token-two";
    await store.refresh({ reason: "poll" });
    expect(fetch).toHaveBeenCalledTimes(2);
    await store.dispose();

    const saved = await readSavedState(join(runtime.root, "state", "snapshot-v6.json"));
    expect(saved.entries.size).toBe(0);
    expect(saved.lastChecks.get("zai")).toMatchObject({ failures: 0 });
    await expect(readFile(getResolvedAuthIdentityKeyPath(), "utf8")).rejects.toMatchObject({
      code: "ENOENT",
    });
  });
});
