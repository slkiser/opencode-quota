import { fork, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vite-plus/test";

import type { ProviderSnapshot } from "../src/core/types.js";

const start = Date.parse("2026-10-10T12:00:00Z");
const minute = 60_000;
const workers = new Set<ChildProcess>();
let dir: string;
let file: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "quota-processes-"));
  file = join(dir, "snapshot.json");
});

async function stop(child: ChildProcess) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exit = once(child, "exit");
  child.kill("SIGKILL");
  await exit;
}

afterEach(async () => {
  await Promise.all([...workers].map(stop));
  workers.clear();
  await rm(dir, { recursive: true, force: true });
});

async function worker(id = "anthropic") {
  const child = fork(new URL("./helpers/store-process.mjs", import.meta.url), [file, id], {
    execArgv: [],
  });
  workers.add(child);
  const next = async () => {
    const [message] = await once(child, "message");
    return message;
  };
  expect(await next()).toBe("ready");
  return {
    stop: () => stop(child),
    async hold() {
      child.send({ now: start, reason: "poll", reply: "hold" });
      expect(await next()).toBe("fetching");
    },
    async refresh(reason: string, now = start, reply = "success") {
      child.send({ reason, now, reply });
      return (await next()) as { calls: number; check: ProviderSnapshot };
    },
  };
}

it("shares one check across six open processes, including a retry just inside the floor", async () => {
  const group = await Promise.all(Array.from({ length: 6 }, () => worker()));
  const results = await Promise.all(
    group.map((process, i) => process.refresh(i % 2 ? "poll" : "turn")),
  );
  expect(results.reduce((n, result) => n + result.calls, 0)).toBe(1);
  for (const { check } of results) {
    expect(check).toMatchObject({
      checkedAtMs: start,
      rows: [{ percentRemaining: 73 }],
      refreshing: false,
    });
  }
  const later = await Promise.all(
    group.map((process) => process.refresh("retry", start + 5 * minute - 1)),
  );
  expect(later).toEqual(results);
  const boundary = start + 5 * minute;
  const due = await Promise.all(
    group.map((process, i) => process.refresh(i % 2 ? "retry" : "turn", boundary)),
  );
  expect(due.reduce((n, result) => n + result.calls, 0)).toBe(2);
  for (const { check } of due) expect(check.checkedAtMs).toBe(boundary);
  expect(await readdir(dir)).toEqual(["snapshot.json"]);
});

it("applies another process's 429 even when a retry is due by the local clock", async () => {
  const [first, second] = await Promise.all([worker(), worker()]);
  const limited = await first.refresh("poll", start, "limited");
  expect(limited.check.error).toEqual({
    code: "rate_limited",
    status: 429,
    retryAtMs: start + 10 * minute,
  });
  const waiting = await second.refresh("retry", start + 10 * minute - 1);
  expect(waiting).toEqual({ calls: 0, check: limited.check });
  const due = await second.refresh("turn", start + 10 * minute);
  expect(due.calls).toBe(1);
  expect(due.check.rows[0]?.percentRemaining).toBe(73);
});

it("lets another provider save during a stalled fetch and recovers the dead owner's lock once", async () => {
  const [owner, other, ...group] = await Promise.all([
    worker(),
    worker("copilot"),
    worker(),
    worker(),
    worker(),
    worker(),
  ]);
  await owner.hold();
  expect((await other.refresh("poll")).calls).toBe(1);
  await owner.stop();
  expect((await readdir(dir)).filter((name) => name.endsWith(".lock"))).toHaveLength(1);
  const results = await Promise.all(group.map((process) => process.refresh("turn")));
  expect(results.reduce((n, result) => n + result.calls, 0)).toBe(1);
  for (const { check } of results) expect(check.rows[0]?.percentRemaining).toBe(73);
  const saved = JSON.parse(await readFile(file, "utf8"));
  expect(
    Object.keys(saved.entries)
      .map((key) => key.split("|")[0])
      .sort(),
  ).toEqual(["anthropic", "copilot"]);
  expect(await readdir(dir)).toEqual(["snapshot.json"]);
});
