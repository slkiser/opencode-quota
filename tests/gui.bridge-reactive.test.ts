import { describe, expect, it, vi } from "vite-plus/test";
import { createGuiQuota } from "../src/client/gui-bridge.js";
import type { QuotaSnapshot } from "../src/core/types.js";
import { createHostSignalFactory } from "../src/lib/signal.js";

const SNAPSHOT: QuotaSnapshot = {
  version: 6,
  providers: [],
  resetNotices: [],
  generatedAtMs: Date.parse("2026-10-27T12:00:00.000Z"),
  serverId: "server-1",
  revision: 1,
};

/** The quota RPC: each session's snapshot carries tokens with its number as `input`. */
function sessionRpc() {
  return {
    snapshot: vi.fn(async (input: { sessionID?: string }) => ({
      snapshot: {
        ...SNAPSHOT,
        ...(input.sessionID
          ? {
              sessionTokens: { input: Number(input.sessionID.slice(1)), cachedInput: 0, output: 0 },
            }
          : {}),
      },
    })),
    refresh: vi.fn(),
    notices: vi.fn(async () => ({ homeLine: "" })),
    events: { on: vi.fn(() => () => {}) },
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function surface() {
  const rpc = sessionRpc();
  let session = "s1";
  let input: number | undefined;
  const gui = createGuiQuota(
    createHostSignalFactory(() => {
      input = gui.snapshot("/a", session)?.sessionTokens?.input;
    }),
    { client: () => ({ rpc: () => rpc }) as never, directory: () => "/a" },
  );
  let stop = gui.watch("/a", session);
  return {
    rpc,
    tokens: () => input,
    dispose: () => stop(),
    watch(next: string) {
      stop();
      session = next;
      stop = gui.watch("/a", session);
    },
  };
}
describe("GUI quota bridge, read by host signals", () => {
  it("shows the new session's tokens after a move to another session of the same folder", async () => {
    const { rpc, tokens, dispose, watch } = surface();
    await settle();
    expect(tokens()).toBe(1);
    watch("s2");
    await settle();
    expect(rpc.snapshot).toHaveBeenLastCalledWith({ sessionID: "s2" }, expect.anything());
    expect(tokens()).toBe(2);
    dispose();
  });
  it("shows a folder that was forgotten once it is watched again", async () => {
    const { tokens, dispose, watch } = surface();
    await settle();
    expect(tokens()).toBe(1);
    dispose();
    await settle();
    expect(tokens()).toBeUndefined();
    watch("s1");
    await settle();
    expect(tokens()).toBe(1);
    dispose();
  });
});
