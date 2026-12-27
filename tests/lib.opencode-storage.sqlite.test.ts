import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, it } from "vite-plus/test";

import { readUsageMessagePages } from "../src/lib/opencode-storage.js";

it("extracts usage fields in SQLite even alongside missing or malformed data", async ({
  onTestFinished,
}) => {
  const root = await mkdtemp(join(tmpdir(), "opencode-quota-storage-"));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const dbPath = join(root, "opencode.db");
  const db = new DatabaseSync(dbPath);
  const tokens = { input: 11, output: 7, reasoning: 3, cache: { read: 2, write: 1 } };
  try {
    // The shared session fixture requires non-null data. Exercise SQL NULL here too.
    db.exec(`
      CREATE TABLE session_v2 (id TEXT, fork_session_id TEXT, time_created INTEGER);
      CREATE TABLE session_message (id TEXT, session_id TEXT, type TEXT, time_created INTEGER, data TEXT);
    `);
    const insert = db.prepare(
      "INSERT INTO session_message VALUES (?, 'ses_one', 'assistant', ?, ?)",
    );
    insert.run(
      "full",
      1,
      JSON.stringify({
        model: { providerID: "openai", id: "gpt-5" },
        tokens,
        time: { completed: 10 },
        error: { type: "aborted" },
      }),
    );
    insert.run("empty", 2, '{"tokens":{}}');
    insert.run("array", 3, '{"tokens":[]}');
    insert.run("scalar", 4, '{"tokens":3}');
    insert.run("null", 5, null);
    insert.run("malformed", 6, "{malformed");
  } finally {
    db.close();
  }

  const messages = [];
  for await (const page of readUsageMessagePages({ dbPath, pageSize: 3 })) messages.push(...page);
  expect(messages).toMatchObject([
    {
      id: "full",
      providerID: "openai",
      modelID: "gpt-5",
      time: { completed: 10 },
      errorType: "aborted",
      hasUsageMetadata: true,
      tokens,
    },
    { id: "empty", hasUsageMetadata: true, tokens: undefined },
    ...["array", "scalar", "null", "malformed"].map((id) => ({
      id,
      hasUsageMetadata: false,
      tokens: undefined,
    })),
  ]);
});
