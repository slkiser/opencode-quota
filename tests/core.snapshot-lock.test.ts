import { createHash } from "node:crypto";
import {
  link,
  lstat,
  open,
  readFile,
  readdir,
  rename,
  rm,
  utimes,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { expect, it, vi } from "vite-plus/test";
import { writeSavedState } from "../src/core/persist.js";
import { createQuotaStore } from "../src/core/store.js";
import { LockBusyError, LockUnavailableError, withFileLock } from "../src/lib/file-lock.js";
import { quotaRow } from "./helpers/fake-answers.js";
import { useOpencodeFolders } from "./helpers/opencode-folders.js";

vi.mock("node:fs/promises", async (original) => {
  const fs = await original<typeof import("node:fs/promises")>();
  return {
    ...fs,
    link: vi.fn(fs.link),
    lstat: vi.fn(fs.lstat),
    open: vi.fn(fs.open),
    readFile: vi.fn(fs.readFile),
    rename: vi.fn(fs.rename),
    rm: vi.fn(fs.rm),
    writeFile: vi.fn(fs.writeFile),
  };
});

const { root } = useOpencodeFolders();
const file = join(root, "snapshot.json");
const denied = (code: string) => Object.assign(new Error(code), { code });
const options = { waitMs: 2_000, busyMessage: "busy" };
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

it("never publishes an empty lock while the creator is stalled writing the owner", async () => {
  const lock = file + ".lock";
  const stalled = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  vi.mocked(writeFile).mockImplementationOnce(async (path, text) => {
    const handle = await open(path, "wx");
    try {
      await handle.utimes(0, 0);
      stalled.resolve();
      await resume.promise;
      await handle.writeFile(text);
    } finally {
      await handle.close();
    }
  });
  const creator = withFileLock(lock, (fence) => fence(), options);
  await stalled.promise;
  try {
    expect(await readdir(root)).not.toContain("snapshot.json.lock");
    await withFileLock(
      lock,
      async (fence) => {
        await fence();
        expect(JSON.parse(await readFile(lock, "utf8"))).toMatchObject({ pid: process.pid });
      },
      options,
    );
  } finally {
    resume.resolve();
    await creator;
  }
  expect(await readdir(root)).toEqual([]);
});

it("cannot pass the fence while a reaper is about to unlink a stalled creator's lock", async () => {
  const lock = file + ".lock";
  const unlinking = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const entered: string[] = [];
  const creator = withFileLock(
    lock,
    async (fence) => {
      // Reproduce a legacy creator stalled with an empty file until after revalidation.
      const mine = await readFile(lock, "utf8");
      await writeFile(lock, "");
      await utimes(lock, 0, 0);
      const fs = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
      vi.mocked(rm).mockImplementationOnce(async (path) => {
        await writeFile(lock, mine);
        unlinking.resolve();
        await resume.promise;
        await fs.rm(path);
      });
      const next = withFileLock(
        lock,
        async (check) => {
          await check();
          entered.push("next");
        },
        options,
      );
      await unlinking.promise;
      try {
        await fence();
        entered.push("creator");
      } finally {
        resume.resolve();
        await next;
      }
    },
    { ...options, waitMs: 0 },
  );
  await expect(creator).rejects.toBeInstanceOf(LockBusyError);
  expect(entered).toEqual(["next"]);
  expect(await readdir(root)).toEqual([]);
});

it("returns the result on release failure and recovers the lock locally and across processes", async () => {
  const lock = file + ".lock";
  const mine = await withFileLock(
    lock,
    async () => {
      for (let attempt = 0; attempt < 5; attempt++)
        vi.mocked(rm).mockRejectedValueOnce(denied("EBUSY"));
      return readFile(lock, "utf8");
    },
    options,
  );
  const released = JSON.parse(await readFile(lock, "utf8"));
  expect(released).toMatchObject({ pid: 0, released: true, token: JSON.parse(mine).token });
  // Simulate an unmarked local orphan, and a released lock with an unfamiliar token.
  const local = lock + ".local";
  const foreign = lock + ".foreign";
  await writeFile(local, mine);
  await writeFile(foreign, JSON.stringify({ ...released, token: "foreign" }));
  for (const path of [local, foreign]) {
    await expect(withFileLock(path, async () => "saved", options)).resolves.toBe("saved");
  }
  await vi.waitFor(async () => expect(await readdir(root)).toEqual([]), { timeout: 3_000 });
});

it("keeps retrying background cleanup past 6 seconds of EBUSY until contention clears", async () => {
  const lock = file + ".lock";
  const fs = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
  const realSetTimeout = globalThis.setTimeout;
  const scheduled: Array<{ run: () => Promise<void>; delay: number }> = [];
  const timeoutSpy = vi.spyOn(globalThis, "setTimeout").mockImplementation(((
    callback: (...args: unknown[]) => unknown,
    delay?: number,
    ...args: unknown[]
  ) => {
    if (typeof delay === "number" && delay >= 250) {
      scheduled.push({
        delay,
        run: async () => {
          await callback(...args);
        },
      });
      return { unref: () => undefined } as unknown as ReturnType<typeof setTimeout>;
    }
    return realSetTimeout(callback, delay, ...args);
  }) as typeof setTimeout);
  try {
    let blocked = true;
    vi.mocked(rm).mockImplementation(async (path, opts) => {
      if (blocked && String(path) === lock) throw denied("EBUSY");
      await fs.rm(path, opts);
    });
    vi.mocked(open).mockImplementation(async (path, ...args) => {
      if (blocked && String(path) === lock) throw denied("EBUSY");
      return fs.open(path, ...args);
    });
    await expect(withFileLock(lock, async () => "ok", options)).resolves.toBe("ok");

    // Simulate over 6 seconds of sustained EBUSY across repeated background cleanup ticks.
    let elapsedMs = 0;
    while (elapsedMs < 6_500) {
      const next = scheduled.shift();
      expect(next).toBeDefined();
      elapsedMs += next!.delay;
      await next!.run();
    }
    expect(JSON.parse(await readFile(lock, "utf8"))).toMatchObject({ pid: process.pid });
    expect(scheduled).toHaveLength(1);

    // Once filesystem access recovers, the next cleanup tick removes the lock and stops retrying.
    blocked = false;
    await scheduled.shift()!.run();
    expect(await readdir(root)).toEqual([]);
    expect(scheduled).toEqual([]);
  } finally {
    timeoutSpy.mockRestore();
    vi.mocked(rm).mockImplementation(fs.rm);
    vi.mocked(open).mockImplementation(fs.open);
  }
});

it("recognizes an unmarked local orphan across plugin reloads without taking a live lock", async () => {
  const lock = file + ".lock";
  vi.resetModules();
  const reloaded = await import("../src/lib/file-lock.js");
  const mine = await withFileLock(
    lock,
    async () => {
      await expect(
        reloaded.withFileLock(lock, async () => "overlap", { ...options, waitMs: 0 }),
      ).rejects.toBeInstanceOf(reloaded.LockBusyError);
      return readFile(lock, "utf8");
    },
    options,
  );
  // Recreate the residue from a failed unlink on a lock that couldn't be marked released.
  await writeFile(lock, mine);
  await expect(reloaded.withFileLock(lock, async () => "saved", options)).resolves.toBe("saved");
});

it.each(["read", "claim", "remove"])(
  "keeps waiting past a sharing violation during stale lock %s",
  async (step) => {
    const lock = file + ".lock";
    await writeFile(lock, "");
    await utimes(lock, 0, 0);
    if (step === "claim") {
      const fs = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
      vi.mocked(writeFile).mockImplementationOnce(fs.writeFile);
    }
    // Exhaust all short retries. A second pass under the lock wait budget can now succeed.
    for (let attempt = 0; attempt < 5; attempt++) {
      if (step === "read") vi.mocked(readFile).mockRejectedValueOnce(denied("EBUSY"));
      else if (step === "claim") vi.mocked(writeFile).mockRejectedValueOnce(denied("EBUSY"));
      else vi.mocked(rm).mockRejectedValueOnce(denied("EBUSY"));
    }
    await expect(withFileLock(lock, async () => "saved", options)).resolves.toBe("saved");
    expect(await readdir(root)).toEqual([]);
  },
);

it("classifies a failed sharing-violation probe as an unavailable lock", async () => {
  for (let attempt = 0; attempt < 5; attempt++)
    vi.mocked(writeFile).mockRejectedValueOnce(denied("EACCES"));
  vi.mocked(lstat).mockRejectedValueOnce(denied("ENOTDIR"));
  await expect(withFileLock(file + ".lock", async () => "saved", options)).rejects.toBeInstanceOf(
    LockUnavailableError,
  );
});

it("falls back for a read-only stale lock claim without failing the other providers", async () => {
  const hash = (key: string) => createHash("sha256").update(key).digest("hex").slice(0, 32);
  const lock = `${file}.check-${hash("anthropic|" + hash("work"))}.lock`;
  await writeFile(lock, "");
  await utimes(lock, 0, 0);
  const fs = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
  vi.mocked(writeFile).mockImplementation(async (path, ...args) => {
    if (String(path).startsWith(lock + ".claim")) throw denied("EROFS");
    await fs.writeFile(path, ...args);
  });
  const providers = ["anthropic", "copilot"].map((id) => ({
    id,
    label: id,
    identity: async () => ({ key: "work", persist: true }),
    fetch: vi.fn(async () => ({ rows: [quotaRow(id + ".week")], debug: [] })),
  }));
  const log = vi.fn();
  const store = createQuotaStore({
    file,
    source: async () => ({ providers, minIntervalMs: 0 }),
    log,
  });
  try {
    await expect(withFileLock(lock, async () => "saved", options)).rejects.toBeInstanceOf(
      LockUnavailableError,
    );
    const result = await store.refresh({ reason: "poll" });
    expect(result.providers.map((provider) => provider.rows[0]?.id)).toEqual([
      "anthropic.week",
      "copilot.week",
    ]);
    expect(log).toHaveBeenCalledWith(expect.stringContaining("could not lock the anthropic check"));
    for (const provider of providers) expect(provider.fetch).toHaveBeenCalledOnce();
  } finally {
    await store.dispose();
    vi.mocked(writeFile).mockReset();
  }
});

it("uses an exclusive fallback only when hard links are unsupported", async () => {
  const lock = file + ".lock";
  vi.mocked(link).mockRejectedValueOnce(denied("ENOSYS"));
  await withFileLock(
    lock,
    async (fence) => {
      await fence();
      expect(JSON.parse(await readFile(lock, "utf8"))).toMatchObject({ pid: process.pid });
    },
    options,
  );
  expect(link).toHaveBeenCalled();
  expect(await readdir(root)).toEqual([]);
});
