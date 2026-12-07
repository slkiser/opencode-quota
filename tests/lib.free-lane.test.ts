import { beforeEach, describe, expect, it, vi } from "vitest";
import type { QuotaProviderContext } from "../src/lib/entries.js";
import {
  freeLaneStatus,
  isFreeModel,
  observeFailure,
  observeModelSelection,
  observeSuccess,
  readFreeLane,
} from "../src/lib/free-lane.js";
import { opencodeFreeProvider } from "../src/providers/opencode-free.js";

const STATE = Symbol.for("@slkiser/opencode-quota/opencode-free-lane/v1");

beforeEach(() => {
  const state = (
    globalThis as Record<symbol, { sessions: Map<unknown, unknown>; models: Map<unknown, unknown> }>
  )[STATE];
  state.sessions.clear();
  state.models.clear();
  vi.useRealTimers();
});

describe("OpenCode Free lane", () => {
  it("only treats -free models as free", () => {
    expect(isFreeModel("opencode/hy4-flash-free")).toBe(true);
    expect(isFreeModel("anthropic/claude-sonnet-5.5")).toBe(false);
  });

  it("starts at unknown with an honest status and no percentage", async () => {
    const snapshot = readFreeLane();
    expect(snapshot.verdict).toBe("unknown");
    expect(freeLaneStatus(snapshot)).toContain("Not tested yet");

    const result = await opencodeFreeProvider.fetch({} as QuotaProviderContext);
    const row = result.accounts[0]!.rows[0]!;
    expect(row.type).toBe("status");
    expect(row.text).toContain("Not tested yet");
    expect(JSON.stringify(row)).not.toContain("percentRemaining");
  });

  it("records a real 429 as throttled without sending a request", () => {
    observeModelSelection("session-1", "opencode/hy4-flash-free");
    const observation = observeFailure("session-1", {
      type: "FreeUsageLimitError",
      status: 429,
      response: { body: "Free usage limit reached" },
      retryAfterMs: 120_000,
    });
    expect(observation?.verdict).toBe("throttled");
    expect(observation?.retryAfterMs).toBe(120_000);
    expect(readFreeLane().verdict).toBe("throttled");
    expect(freeLaneStatus(readFreeLane())).toContain("Rate limited, retry in");
  });

  it("does not let another free model's success clear a live shared cooldown", () => {
    observeModelSelection("session-1", "opencode/hy4-flash-free");
    observeFailure("session-1", { type: "FreeUsageLimitError", status: 429, retryAfterMs: 60_000 });
    observeModelSelection("session-2", "opencode/deepseek-v4.1-flash-free");
    observeSuccess("session-2");

    expect(readFreeLane().verdict).toBe("throttled");

    vi.useFakeTimers();
    const start = Date.now();
    observeModelSelection("session-1", "opencode/hy4-flash-free");
    observeFailure("session-1", { type: "FreeUsageLimitError", status: 429, retryAfterMs: 1_000 });
    vi.setSystemTime(start + 2_000);
    expect(readFreeLane().verdict).not.toBe("throttled");
  });

  it("reports a client-gate 403 as blocked", () => {
    observeModelSelection("session-3", "opencode/hy4-flash-free");
    observeFailure("session-3", { type: "FreeTierError", status: 403 });
    expect(readFreeLane().verdict).toBe("blocked");
    expect(freeLaneStatus(readFreeLane())).toContain("Blocked");
  });

  it("ignores failures on paid models", () => {
    observeModelSelection("session-4", "anthropic/claude-sonnet-5.5");
    expect(
      observeFailure("session-4", { type: "FreeUsageLimitError", status: 429 }),
    ).toBeUndefined();
    expect(readFreeLane().observations).toHaveLength(0);
  });
});
