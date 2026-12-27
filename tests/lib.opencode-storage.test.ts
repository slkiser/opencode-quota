import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const fsMocks = vi.hoisted(() => ({
  existsSync: vi.fn(() => true),
}));

const sqliteMocks = vi.hoisted(() => ({
  openOpenCodeSqliteReadOnly: vi.fn(),
}));

vi.mock("fs", async (importOriginal) => {
  const mod = await importOriginal<typeof import("fs")>();
  return {
    ...mod,
    existsSync: fsMocks.existsSync,
  };
});

vi.mock("../src/lib/opencode-db-path.js", () => ({
  getOpenCodeDbPath: () => "/tmp/opencode.db",
}));

vi.mock("../src/lib/opencode-sqlite.js", () => ({
  openOpenCodeSqliteReadOnly: sqliteMocks.openOpenCodeSqliteReadOnly,
}));

describe("opencode storage multi-session reads", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    fsMocks.existsSync.mockReturnValue(true);
  });

  it("queries completed assistant work by completion time across creation cutoffs", async () => {
    const completedSinceMs = Date.parse("2026-07-16T00:00:00.000Z");
    const completedUntilMs = Date.parse("2026-07-16T12:00:00.000Z");
    const conn = {
      get: vi.fn(() => ({ r: "assistant" })),
      all: vi.fn((sql: string, params?: unknown[]) => {
        expect(sql).toContain(`FROM "session_message"`);
        expect(sql).toContain("type = 'assistant'");
        expect(sql).toContain("type AS role");
        expect(sql).toContain(
          "CASE WHEN json_valid(data) THEN json_extract(data, '$.time.completed') END",
        );
        expect(sql).toContain("ORDER BY CAST(CASE WHEN json_valid(data)");
        expect(sql).not.toMatch(/SELECT[\s\S]*\bdata\b\s+FROM/);
        expect(sql).not.toContain("time_created >=");
        expect(params).toEqual([completedSinceMs, completedUntilMs]);
        return [
          {
            id: "cross-cutoff",
            session_id: "ses_one",
            time_created: completedSinceMs - 60_000,
            role: "assistant",
            provider_id: "openai",
            model_id: "gpt-5",
            tokens_input: 10,
            tokens_output: 5,
            tokens_reasoning: 2,
            tokens_cache_read: 3,
            tokens_cache_write: 4,
            cost: 0.01,
            time_completed: completedSinceMs + 1,
          },
        ];
      }),
      close: vi.fn(),
    };
    sqliteMocks.openOpenCodeSqliteReadOnly.mockResolvedValue(conn);

    const { iterCompletedAssistantMessages } = await import("../src/lib/opencode-storage.js");
    const messages = await iterCompletedAssistantMessages({
      completedSinceMs,
      completedUntilMs,
    });

    expect(messages.map((message) => message.id)).toEqual(["cross-cutoff"]);
    expect(messages[0]?.time?.completed).toBe(completedSinceMs + 1);
    expect(messages[0]).toMatchObject({
      role: "assistant",
      providerID: "openai",
      modelID: "gpt-5",
      tokens: { input: 10, output: 5, reasoning: 2, cache: { read: 3, write: 4 } },
      cost: 0.01,
    });
    expect(conn.close).toHaveBeenCalledOnce();
  });

  it("projects normal assistant reads without selecting message payloads", async () => {
    const conn = {
      get: vi.fn(() => ({ r: "assistant" })),
      all: vi.fn((sql: string) => {
        expect(sql).toContain("type = 'assistant'");
        expect(sql).toContain("type AS role");
        expect(sql).not.toMatch(/SELECT[\s\S]*\bdata\b\s+FROM/);
        return [
          {
            id: "msg_projected",
            session_id: "ses_one",
            time_created: 100,
            role: "assistant",
            provider_id: "openai",
            model_id: "gpt-5",
            tokens_input: 11,
            tokens_output: 7,
            tokens_reasoning: null,
            tokens_cache_read: 2,
            tokens_cache_write: 1,
            cost: 0.02,
            time_completed: 101,
          },
        ];
      }),
      close: vi.fn(),
    };
    sqliteMocks.openOpenCodeSqliteReadOnly.mockResolvedValue(conn);

    const { iterAssistantMessages } = await import("../src/lib/opencode-storage.js");
    const messages = await iterAssistantMessages({ sinceMs: 100, untilMs: 200 });

    expect(messages).toEqual([
      {
        id: "msg_projected",
        sessionID: "ses_one",
        role: "assistant",
        providerID: "openai",
        modelID: "gpt-5",
        tokens: { input: 11, output: 7, cache: { read: 2, write: 1 } },
        cost: 0.02,
        time: { created: 100, completed: 101 },
      },
    ]);
  });

  it("guards malformed JSON without reading payloads", async () => {
    const conn = {
      get: vi.fn(() => ({ r: "assistant" })),
      all: vi.fn((sql: string) => {
        expect(sql).toContain(
          "CASE WHEN json_valid(data) THEN json_extract(data, '$.tokens.input') END",
        );
        expect(sql).not.toMatch(/SELECT[\s\S]*\bdata\b\s+FROM/);
        return [];
      }),
      close: vi.fn(),
    };
    sqliteMocks.openOpenCodeSqliteReadOnly.mockResolvedValue(conn);

    const { iterAssistantMessages } = await import("../src/lib/opencode-storage.js");
    await expect(iterAssistantMessages({})).resolves.toEqual([]);
  });

  it("does not fall back to scanning message payloads without SQLite JSON support", async () => {
    const conn = {
      get: vi.fn(() => null),
      all: vi.fn(),
      close: vi.fn(),
    };
    sqliteMocks.openOpenCodeSqliteReadOnly.mockResolvedValue(conn);

    const { getOpenCodeDbStats, iterAssistantMessages, iterCompletedAssistantMessages } =
      await import("../src/lib/opencode-storage.js");

    await expect(iterAssistantMessages({})).resolves.toEqual([]);
    await expect(iterCompletedAssistantMessages({})).resolves.toEqual([]);
    await expect(getOpenCodeDbStats()).resolves.toMatchObject({ assistantMessageCount: 0 });

    expect(conn.all).not.toHaveBeenCalled();
  });

  it("parses usage fields once and rejects non-object token metadata", async () => {
    const fullTokens = { input: 2, output: 3, reasoning: 4, cache: { read: 5, write: 6 } };
    const fields = (tokens: unknown) => JSON.stringify(["openai", "gpt-5", tokens, 20, "aborted"]);
    const rows = [
      fields(fullTokens),
      fields({}),
      ...[null, [], 3].map((cache) => fields({ input: 2, cache })),
      ...[null, [], 3, "tokens"].map(fields),
      "{malformed",
      "{}",
      null,
    ].map((usage_fields, index) => ({
      id: `msg_${index}`,
      session_id: "ses_one",
      time_created: index + 1,
      role: "assistant",
      usage_fields,
    }));
    const conn = {
      get: vi.fn(() => ({ r: "assistant" })),
      all: vi.fn((sql: string) => (sql.includes("LIMIT") ? rows : [])),
      close: vi.fn(),
    };
    sqliteMocks.openOpenCodeSqliteReadOnly.mockResolvedValue(conn);

    const { readUsageMessagePages } = await import("../src/lib/opencode-storage.js");
    const pages = [];
    for await (const page of readUsageMessagePages({ pageSize: 20 })) pages.push(...page);

    expect(pages).toHaveLength(rows.length);
    expect(pages[0]).toMatchObject({
      providerID: "openai",
      modelID: "gpt-5",
      time: { completed: 20 },
      errorType: "aborted",
      hasUsageMetadata: true,
      tokens: fullTokens,
    });
    expect(pages[1]).toMatchObject({ hasUsageMetadata: true, tokens: undefined });
    for (const message of pages.slice(2, 5)) {
      expect(message).toMatchObject({
        hasUsageMetadata: true,
        tokens: { input: 2, output: 0, cache: { read: 0, write: 0 } },
      });
    }
    for (const message of pages.slice(5)) {
      expect(message).toMatchObject({ hasUsageMetadata: false, tokens: undefined });
    }
    expect(conn.all.mock.calls[0]?.[0]).toContain("AS usage_fields");
    expect(conn.all.mock.calls[0]?.[0]).not.toMatch(/SELECT[\s\S]*\bdata\b\s+FROM/);
  });
});

describe("resolveSessionTree with preloaded indexes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  it("does not hit SQLite when a preloaded index is empty", async () => {
    const { SessionNotFoundError, resolveSessionTree } =
      await import("../src/lib/opencode-storage.js");
    const dbPath = "/tmp/preloaded-index.db";

    await expect(resolveSessionTree("ses_missing", dbPath, {})).rejects.toMatchObject({
      name: SessionNotFoundError.name,
      checkedPath: dbPath,
    });
    expect(sqliteMocks.openOpenCodeSqliteReadOnly).not.toHaveBeenCalled();
  });

  it("keeps invalid session ID errors independent of a preloaded index", async () => {
    const { resolveSessionTree } = await import("../src/lib/opencode-storage.js");

    await expect(
      resolveSessionTree("invalid", "/tmp/preloaded-index.db", {
        invalid: { id: "invalid" },
      }),
    ).rejects.toMatchObject({
      name: "SessionNotFoundError",
      checkedPath: "(invalid session ID format)",
    });
    expect(sqliteMocks.openOpenCodeSqliteReadOnly).not.toHaveBeenCalled();
  });

  it("keeps exact depth-first ordering and terminates deep, wide, and cyclic trees", async () => {
    const index: Record<string, { id: string; parentID?: string; time?: { created?: number } }> = {
      ses_root: { id: "ses_root", parentID: "ses_cycle_c", time: { created: 0 } },
    };
    const expected = ["ses_root"];
    let parentID = "ses_root";
    for (let indexNumber = 0; indexNumber < 100; indexNumber += 1) {
      const id = `ses_deep_${indexNumber}`;
      index[id] = { id, parentID, time: { created: indexNumber + 1 } };
      expected.push(id);
      parentID = id;
    }
    for (let indexNumber = 0; indexNumber < 100; indexNumber += 1) {
      const id = `ses_wide_${indexNumber}`;
      index[id] = { id, parentID: "ses_root", time: { created: 200 - indexNumber } };
    }
    for (let indexNumber = 99; indexNumber >= 0; indexNumber -= 1) {
      expected.push(`ses_wide_${indexNumber}`);
    }
    Object.assign(index, {
      ses_cycle_a: { id: "ses_cycle_a", parentID: "ses_root", time: { created: 301 } },
      ses_cycle_b: { id: "ses_cycle_b", parentID: "ses_cycle_a", time: { created: 302 } },
      ses_cycle_c: { id: "ses_cycle_c", parentID: "ses_cycle_b", time: { created: 303 } },
    });
    expected.push("ses_cycle_a", "ses_cycle_b", "ses_cycle_c");

    const { resolveSessionTree } = await import("../src/lib/opencode-storage.js");
    await expect(resolveSessionTree("ses_root", "/tmp/preloaded-index.db", index)).resolves.toEqual(
      expected,
    );
    expect(sqliteMocks.openOpenCodeSqliteReadOnly).not.toHaveBeenCalled();
  });
});

describe("opencode storage forked session copies", () => {
  const originalRow = {
    id: "msg_01original",
    session_id: "ses_parent",
    time_created: 100,
    role: "assistant",
    provider_id: "openai",
    model_id: "gpt-5",
    tokens_input: 1000,
    tokens_output: 500,
    tokens_reasoning: 10,
    tokens_cache_read: 20,
    tokens_cache_write: 30,
    cost: 10,
    time_completed: 150,
  };
  // Message ids ascend with time. OpenCode copies finished parent rows into the
  // fork with a newer id and identical data.
  const forkCopyRow = { ...originalRow, id: "msg_05forkevent_1", session_id: "ses_fork" };
  const forkNewRow = {
    ...originalRow,
    id: "msg_06forknew",
    session_id: "ses_fork",
    time_created: 200,
    tokens_input: 40,
    cost: 1,
    time_completed: 250,
  };

  function mockConnection(rowsForSql: (sql: string, params?: unknown[]) => unknown[]) {
    sqliteMocks.openOpenCodeSqliteReadOnly.mockResolvedValue({
      get: vi.fn((sql: string) => (sql.includes("session_v2") ? { ok: 1 } : { r: "assistant" })),
      all: vi.fn(rowsForSql),
      close: vi.fn(),
    });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    fsMocks.existsSync.mockReturnValue(true);
  });

  it("counts a forked session's copied message once in all-history reads", async () => {
    mockConnection(() => [originalRow, forkCopyRow, forkNewRow]);

    const { iterAssistantMessages, iterCompletedAssistantMessages } =
      await import("../src/lib/opencode-storage.js");

    const messages = await iterAssistantMessages({});
    expect(messages.map((message) => message.id)).toEqual(["msg_01original", "msg_06forknew"]);

    const completed = await iterCompletedAssistantMessages({});
    expect(completed.map((message) => message.id)).toEqual(["msg_01original", "msg_06forknew"]);
  });

  it("keeps finished messages that differ only in tokens and identical unfinished messages across sessions", async () => {
    const otherTokensRow = {
      ...originalRow,
      id: "msg_other_tokens",
      session_id: "ses_fork",
      tokens_output: 501,
    };
    const unfinishedRow = {
      ...originalRow,
      id: "msg_unfinished_a",
      time_created: 300,
      time_completed: null,
    };
    const unfinishedTwinRow = { ...unfinishedRow, id: "msg_unfinished_b", session_id: "ses_fork" };
    mockConnection(() => [originalRow, otherTokensRow, unfinishedRow, unfinishedTwinRow]);

    const { iterAssistantMessages } = await import("../src/lib/opencode-storage.js");
    const messages = await iterAssistantMessages({});

    expect(messages.map((message) => message.id)).toEqual([
      "msg_01original",
      "msg_other_tokens",
      "msg_unfinished_a",
      "msg_unfinished_b",
    ]);
  });

  it("keeps identical finished messages that are in the same session", async () => {
    const sameSessionTwinRow = { ...originalRow, id: "msg_02sametwin" };
    mockConnection(() => [originalRow, sameSessionTwinRow]);

    const { iterAssistantMessages, iterCompletedAssistantMessages } =
      await import("../src/lib/opencode-storage.js");

    const messages = await iterAssistantMessages({});
    expect(messages.map((message) => message.id)).toEqual(["msg_01original", "msg_02sametwin"]);

    const completed = await iterCompletedAssistantMessages({});
    expect(completed.map((message) => message.id)).toEqual(["msg_01original", "msg_02sametwin"]);
  });

  it("drops both fork copies when the parent has two identical messages", async () => {
    const parentTwinRow = { ...originalRow, id: "msg_02parenttwin" };
    const forkTwinCopyRow = { ...originalRow, id: "msg_05forkevent_2", session_id: "ses_fork" };
    mockConnection(() => [originalRow, parentTwinRow, forkCopyRow, forkTwinCopyRow]);

    const { iterAssistantMessages } = await import("../src/lib/opencode-storage.js");
    const messages = await iterAssistantMessages({});

    expect(messages.map((message) => message.id)).toEqual(["msg_01original", "msg_02parenttwin"]);
  });

  it("keeps both identical messages when an earlier fork copied one and a later fork copied both", async () => {
    // The parent had two identical messages. The earlier fork copied only the
    // first; the later fork copied both. The parent is not read or was deleted.
    const laterForkCopyRow = {
      ...originalRow,
      id: "msg_07laterforkevent_1",
      session_id: "ses_later_fork",
    };
    const laterForkTwinCopyRow = { ...laterForkCopyRow, id: "msg_07laterforkevent_2" };
    mockConnection(() => [forkCopyRow, laterForkCopyRow, laterForkTwinCopyRow]);

    const { iterAssistantMessages } = await import("../src/lib/opencode-storage.js");

    const allMessages = await iterAssistantMessages({});
    expect(allMessages.map((message) => message.id)).toEqual([
      "msg_05forkevent_1",
      "msg_07laterforkevent_2",
    ]);
  });
});
