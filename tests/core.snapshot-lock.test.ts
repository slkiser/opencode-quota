import { readFile, readdir, rename, rm, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it, vi } from "vite-plus/test";
import { writeSavedState } from "../src/core/persist.js";
import { createQuotaStore } from "../src/core/store.js";
import { LockBusyError, withFileLock } from "../src/lib/file-lock.js";
import { quotaRow } from "./helpers/fake-answers.js";
import { useOpencodeFolders } from "./helpers/opencode-folders.js";

vi.mock("node:fs/promises", async (original) => {
  const fs = await original<typeof import("node:fs/promises")>();
  return {
    ...fs,
    readFile: vi.fn(fs.readFile),
    rename: vi.fn(fs.rename),
    rm: vi.fn(fs.rm),
    writeFile: vi.fn(fs.writeFile),
  };
});

const { root } = useOpencodeFolders();
const file = join(root, "snapshot.json");
const denied = (code: string) => Object.assign(new Error(code), { code });
const save = () =>
  writeSavedState(
    file,
    { entries: new Map(), lastChecks: new Map() },
    {
      now: Date.now,
      noticeMaxAgeMs: 60_000,
    },
  );

it("retries temporary sharing violations on lock creation and release, including when work throws", async () => {
  const lock = file + ".lock";
  vi.mocked(writeFile).mockRejectedValueOnce(denied("EPERM"));
  vi.mocked(rm).mockRejectedValueOnce(denied("EBUSY"));
  const work = vi.fn(async () => {
    throw new Error("aborted");
  });
  await expect(
    withFileLock(lock, work, {
      waitMs: 2_000,
      busyMessage: "busy",
    }),
  ).rejects.toThrow("aborted");
  expect(work).toHaveBeenCalledOnce();
  expect(await readdir(root)).not.toContain("snapshot.json.lock");
});

it("retries a busy snapshot rename without ever removing the previous snapshot", async () => {
  await writeFile(file, "{}");
  vi.mocked(rename)
    .mockRejectedValueOnce(denied("EEXIST"))
    .mockRejectedValueOnce(denied("EBUSY"))
    .mockRejectedValueOnce(denied("EPERM"));
  await save();
  expect(rename).toHaveBeenCalledTimes(4);
  expect(vi.mocked(rm).mock.calls.map(([target]) => target)).not.toContain(file);
  expect(JSON.parse(await readFile(file, "utf8")).version).toEqual(2);
  expect((await readdir(root)).filter((name) => name.startsWith("snapshot"))).toEqual([
    "snapshot.json",
  ]);
});

it("leaves an unreadable snapshot in place and releases the write lock", async () => {
  const text = JSON.stringify({
    version: 2,
    entries: {},
    lastChecks: {
      example: { checkedAtMs: Date.now(), failures: 1 },
    },
  });
  await writeFile(file, text);
  vi.mocked(readFile).mockRejectedValueOnce(denied("EIO"));
  await expect(save()).rejects.toThrow("EIO");
  expect(await readFile(file, "utf8")).toBe(text);
  expect(await readdir(root)).toEqual(["snapshot.json"]);
});

it("keeps the last rows and releases the check lock when a poll cannot read the snapshot", async () => {
  const rows = [quotaRow("anthropic.weekly", { window: "week", percentRemaining: 73 })];
  const fetch = vi.fn(async () => ({ rows, debug: [] }));
  const provider = {
    id: "anthropic",
    label: "Claude",
    fetch,
    identity: async () => ({ key: "work", persist: true }),
  };
  const store = createQuotaStore({
    file,
    source: async () => ({ providers: [provider], minIntervalMs: 0 }),
    log: () => {},
  });
  try {
    const first = await store.refresh({ reason: "manual" });
    expect(first.providers[0]?.rows).toEqual(rows);
    const before = await readFile(file, "utf8");
    vi.mocked(readFile).mockRejectedValueOnce(denied("EIO"));
    expect((await store.refresh({ reason: "poll" })).providers).toEqual(first.providers);
    expect(fetch).toHaveBeenCalledOnce();
    expect(await readFile(file, "utf8")).toBe(before);
    expect(await readdir(root)).toEqual(["snapshot.json"]);
    await store.refresh({ reason: "manual" });
    expect(fetch).toHaveBeenCalledTimes(2);
  } finally {
    await store.dispose();
  }
});

it.each(["takeover", "release"])(
  "rechecks ownership when a busy %s retries removal",
  async (step) => {
    const lock = file + ".lock";
    const replacement = JSON.stringify({ pid: process.pid, token: "new owner" });
    if (step === "takeover") {
      await writeFile(lock, "");
      await utimes(lock, 0, 0);
    }
    vi.mocked(rm).mockImplementationOnce(async (path) => {
      expect(path).toEqual(lock);
      await writeFile(lock, replacement);
      throw denied("EBUSY");
    });
    const work = vi.fn(async () => "saved");
    const result = withFileLock(lock, work, { waitMs: 0, busyMessage: "busy" });
    if (step === "takeover") {
      await expect(result).rejects.toBeInstanceOf(LockBusyError);
      expect(work).not.toHaveBeenCalled();
    } else {
      await expect(result).resolves.toBe("saved");
      expect(work).toHaveBeenCalledOnce();
    }
    expect(await readFile(lock, "utf8")).toEqual(replacement);
    expect(await readdir(root)).toEqual(["snapshot.json.lock"]);
  },
);
