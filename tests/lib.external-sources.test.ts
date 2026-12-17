import { mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, expect, it, vi } from "vite-plus/test";
import { loadProviderSource } from "../src/core/provider-source.js";
import { createQuotaStore } from "../src/core/store.js";
import type { QuotaSnapshot } from "../src/core/types.js";
import { displayOf, limitCards } from "../src/gui/limits-model.js";
import { surfaceSettings } from "../src/gui/surface-settings.js";
import { currentModelPick } from "../src/gui/surfaces-model.js";
import { readExternalSources } from "../src/lib/external-sources.js";
import { resolveQuotaResetRetryDelayMs } from "../src/lib/quota-retry-wait.js";
import { defaultSettings } from "../src/settings/schema.js";
import { limitsLines } from "../src/tui/window/limits.js";
import { visibleGroups } from "../src/view/select.js";
import { lineText } from "../src/view/text.js";
import { useOpencodeFolders } from "./helpers/opencode-folders.js";

const folders = useOpencodeFolders();
const dir = join(folders.stateDir, "opencode-quota", "sources");
const now = Date.parse("2026-12-10T10:00:00Z");
const hour = 3600_000;
const iso = (delta = 0) => new Date(now + delta).toISOString();
const row = { id: "short", label: "Session", window: "five_hour", percentRemaining: -2 };
const account = { id: "team-a", label: "Work", opencodeProviderId: "company", rows: [row] };
const file = { version: 1, label: "Claude Code", updatedAt: iso(), accounts: [account] };
const publish = (data: unknown, name = "claude-code.json") =>
  writeFile(join(dir, name), JSON.stringify(data));

beforeEach(async () => {
  vi.setSystemTime(now);
  await mkdir(dir, { recursive: true });
});

function storeForFiles() {
  const host = {
    listProviderIds: async () => [],
    workspaceRoot: folders.root,
    locationDirectory: folders.root,
    providers: () => [],
    settings: () => ({
      path: "settings.jsonc",
      exists: true,
      settings: defaultSettings(),
      issues: [],
      fromFile: [],
      notRead: [],
    }),
  };
  return createQuotaStore({ source: (model) => loadProviderSource(host, model), file: null });
}

it("sanitizes publisher strings and keeps stable account keys after renames and reorder", async () => {
  const second = { ...account, id: "home", label: "Home" };
  await publish({
    ...file,
    label: "\x1b[31mClaude Code\x1b[0m",
    accounts: [
      {
        ...account,
        label: "Wo\0rk",
        rows: [{ id: "short", label: "Credit\nleft", value: "\x1b[32mUnlimited" }],
      },
      second,
    ],
  });
  const first = (await readExternalSources([])).providers[0];
  expect(first.label).toBe("Claude Code");
  expect(first.rows[0]).toMatchObject({
    account: "Work",
    label: "Credit left",
    text: "Unlimited",
    id: "ext-claude-code.account.team-a.short",
  });
  await publish({ ...file, accounts: [second, { ...account, label: "New name" }] });
  expect((await readExternalSources([])).providers[0].rows[1].id).toBe(first.rows[0].id);
});

it("expires each row on the first deadline, defaulting to an hour and capping at eight days", async () => {
  await publish({
    ...file,
    expiresAt: iso(2 * hour),
    accounts: [
      {
        ...account,
        rows: [
          { ...row, id: "inherit" },
          { ...row, id: "earlier", resetsAt: iso(hour) },
          { ...row, id: "override", expiresAt: iso(3 * hour) },
          { ...row, id: "capped", observedAt: iso(-hour), expiresAt: iso(300 * hour) },
          { ...row, id: "reset", resetsAt: iso() },
        ],
      },
    ],
  });
  await publish(
    { ...file, accounts: [{ ...account, rows: [{ ...row, observedAt: iso(-hour) }] }] },
    "other.json",
  );
  const rows = (await readExternalSources([])).providers.flatMap((p) => p.rows);
  expect(rows.map((r) => r.expiresAtMs - now)).toEqual([2 * hour, hour, 3 * hour, 191 * hour]);
});

it("isolates invalid files, duplicate ids, invalid dates, excessive counts and oversized files", async () => {
  const bad = [
    { ...file, version: 2 },
    { ...file, label: "x".repeat(81) },
    { ...file, label: "\x1b[31m  " },
    { ...file, updatedAt: "2026-02-30T12:00:00Z" },
    { ...file, accounts: [account, account] },
    { ...file, accounts: Array.from({ length: 33 }, (_, i) => ({ ...account, id: String(i) })) },
    {
      ...file,
      accounts: [
        { ...account, rows: Array.from({ length: 257 }, (_, i) => ({ ...row, id: String(i) })) },
      ],
    },
    { ...file, extra: "x".repeat(128 * 1024) },
    ...[
      [row, row],
      [{ ...row, value: "both" }],
      [{ ...row, id: "dash-id" }],
      [{ ...row, percentRemaining: 101 }],
      [{ ...row, window: "forever" }],
      [{ ...row, observedAt: "yesterday" }],
    ].map((rows) => ({ ...file, accounts: [{ ...account, rows }] })),
  ];
  for (const [index, data] of bad.entries()) await publish(data, `bad${index}.json`);
  await writeFile(join(dir, "broken.json"), "{private");
  await publish(file);
  const result = await readExternalSources([]);
  expect(result.providers.filter((p) => p.error)).toHaveLength(bad.length + 1);
  expect(JSON.stringify(result)).not.toContain("private");
  expect(result.providers.flatMap((p) => p.rows)).toHaveLength(1);
});

it.each(["__proto__", "constructor", "prototype"])(
  "rejects an own %s property on the source, account or row",
  async (key) => {
    const reserved = { [key]: "private" };
    await publish({ ...file, ...reserved }, "source.json");
    await publish({ ...file, accounts: [{ ...account, ...reserved }] }, "account.json");
    await publish(
      { ...file, accounts: [{ ...account, rows: [{ ...row, ...reserved }] }] },
      "row.json",
    );
    const { providers } = await readExternalSources([]);
    expect(providers).toHaveLength(3);
    for (const provider of providers) {
      expect(provider).toMatchObject({ rows: [], error: { code: "bad_response" } });
    }
  },
);

it.each(["deletion", "expiry"])(
  "publishes %s after the last session has gone idle",
  async (change) => {
    await publish(change === "expiry" ? { ...file, expiresAt: iso(5 * 60_000) } : file);
    const store = storeForFiles();
    const seen: QuotaSnapshot[] = [];
    store.subscribe((snapshot) => seen.push(snapshot));
    try {
      const first = await store.snapshot({ sessionID: "idle", refresh: false });
      expect(first.providers[0]?.providerId).toBe("ext-claude-code");
      seen.length = 0;
      vi.setSystemTime(now + 6 * 60_000);
      if (change === "deletion") await rm(join(dir, "claude-code.json"));
      store.externalSourcesChanged(await readExternalSources([]));
      await vi.waitFor(() => expect(seen).toHaveLength(1));
      expect(seen[0].sessionID).toBeUndefined();
      expect(seen[0].providers).toEqual([]);
    } finally {
      await store.dispose();
    }
  },
);

it("reads only regular direct children with slug filenames", async () => {
  await publish(file);
  for (const name of [".hidden.json", "Upper.json", "ab.json.tmp", "_test.json", "a.b.json"])
    await publish(file, name);
  await mkdir(join(dir, "nested.json"));
  await publish(file, "nested.json/test.json");
  if (process.platform !== "win32")
    await symlink(join(dir, "claude-code.json"), join(dir, "link.json"));
  expect((await readExternalSources([])).providers.map((p) => p.providerId)).toEqual([
    "ext-claude-code",
  ]);
});

it("clears rows immediately on empty, malformed and deleted files even with refresh off", async () => {
  const store = storeForFiles();
  try {
    for (const clear of [
      () => publish({ ...file, accounts: [] }),
      () => publish({}),
      () => rm(join(dir, "claude-code.json")),
    ]) {
      await publish(file);
      expect((await store.refresh({ reason: "manual" })).providers).toHaveLength(1);
      await clear();
      expect((await store.snapshot({ refresh: false })).providers).toEqual([]);
    }
  } finally {
    await store.dispose();
  }
});

it("matches just the serving account for both Limits views, the composer and the current-only filter", async () => {
  const store = storeForFiles();
  try {
    await publish({
      ...file,
      accounts: [{ ...account, id: "other", opencodeProviderId: "other" }, account],
    });
    const snapshot = await store.snapshot({ model: { providerID: "company" } });
    const settings = surfaceSettings(snapshot);
    const groups = visibleGroups(snapshot, settings, "sidebar", {
      ...settings.words,
      onlyCurrentModel: true,
    });
    expect(groups.map((g) => g.id)).toEqual(["ext-claude-code.account.team-a"]);
    expect(limitCards(snapshot, displayOf(snapshot), now).map((card) => card.current)).toEqual([
      false,
      true,
    ]);
    const headers = limitsLines({ snapshot, display: settings, nowMs: now, width: 100 }).filter(
      (line) => lineText(line).includes("current"),
    );
    expect(headers.map((line) => line.id)).toEqual(["ext-claude-code.account.team-a"]);
    expect(currentModelPick(snapshot, settings, now)?.id).toBe("ext-claude-code.account.team-a");
  } finally {
    await store.dispose();
  }
});

it("waits only for recently observed exhausted rows of the matching account", async () => {
  const store = storeForFiles();
  const host = { store, loadSettings: async () => ({ waitForQuotaReset: true }) };
  const event = {
    model: { id: "model", providerID: "company" },
    error: { type: "provider.rate-limit" },
  };
  try {
    await publish({
      ...file,
      accounts: [
        {
          ...account,
          id: "other",
          opencodeProviderId: "other",
          rows: [{ ...row, resetsAt: iso(hour) }],
        },
        { ...account, rows: [{ ...row, resetsAt: iso(2 * hour), observedAt: iso(-1000) }] },
      ],
    });
    expect(await resolveQuotaResetRetryDelayMs(host, event)).toBe(2 * hour + 60_000);
    vi.setSystemTime(now + 60_000);
    expect(await resolveQuotaResetRetryDelayMs(host, event)).toBeUndefined();
  } finally {
    await store.dispose();
  }
});
