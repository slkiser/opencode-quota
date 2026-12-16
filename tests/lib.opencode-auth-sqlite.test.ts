import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { gzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  clearCredentialCatalogCacheForTests,
  createSqliteCredentialSource,
} from "../src/lib/opencode-auth-sqlite.js";
import {
  bindCredentialSource,
  clearCredentialRowCacheForTests,
  getCredentialSourceDiagnostics,
  activeCredentialRows,
  type CredentialMethod,
  type CredentialRow,
  readCredentialRows,
} from "../src/lib/opencode-auth.js";
import {
  type CredentialDatabaseRow,
  writeCredentialDatabase,
} from "./helpers/credential-database.js";

/** Rows as `{ integration id: value }` (the first row of each id), null without rows. */
function byId(rows: readonly CredentialRow[]): Record<string, unknown> | null {
  const active = activeCredentialRows(rows);
  if (active.length === 0) return null;
  return Object.fromEntries(
    active.map((row) => [
      row.integrationId,
      row.resolveError === undefined ? row.value : { ...row.value, resolveError: row.resolveError },
    ]),
  );
}

/** The active login of each requested id (a `firstOnly` read), as `byId` shows rows. */
async function readActive(params: {
  integrationIds: readonly string[];
  methods?: readonly CredentialMethod[];
}) {
  return byId(
    await readCredentialRows(params.integrationIds, { methods: params.methods, firstOnly: true }),
  );
}

/** Three logins without an `active` flag, newest first: DeepSeek, OpenAI, Copilot. */
const BASE_ROWS: CredentialDatabaseRow[] = [
  {
    id: "copilot",
    integrationId: "github-copilot",
    active: null,
    updated: 1,
    value: {
      type: "oauth",
      access: "copilot-access",
      refresh: "copilot-refresh",
      expires: 10,
      metadata: { enterpriseUrl: "example.ghe.com" },
    },
  },
  {
    id: "openai",
    integrationId: "openai",
    active: null,
    updated: 2,
    value: { type: "oauth", access: "openai-access", refresh: "openai-refresh", expires: 20 },
  },
  {
    id: "deepseek",
    integrationId: "deepseek",
    active: null,
    updated: 3,
    value: { type: "key", key: "deepseek-key" },
  },
];

function withRow(id: string, changes: Partial<CredentialDatabaseRow>): CredentialDatabaseRow[] {
  return BASE_ROWS.map((row) => (row.id === id ? { ...row, ...changes } : row));
}

function snapshot(id: string, name = id) {
  return { info: { id, name }, models: [] };
}

function v7Catalog(snapshots: unknown[]): string {
  const base = gzipSync(JSON.stringify(snapshots)).toString("base64");
  return JSON.stringify({ updatedAt: 1, digest: "test", version: "2.5.1", base, dateCosts: [] });
}

function insertV7Catalog(path: string, value: string): void {
  const database = new DatabaseSync(path);
  try {
    database.exec("CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
    database.prepare("INSERT INTO kv VALUES (?, ?)").run("models-dev:v7:catalog", value);
  } finally {
    database.close();
  }
}

function sha256(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

async function readIds(...args: Parameters<typeof readCredentialRows>): Promise<string[]> {
  return (await readCredentialRows(...args)).map((row) => row.id);
}

let root: string;
let dataDir: string;
let databasePath: string;
let unbind: () => void;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "opencode-quota-auth-sqlite-"));
  dataDir = join(root, "opencode");
  mkdirSync(dataDir, { recursive: true });
  databasePath = join(dataDir, "opencode.db");
  vi.stubEnv("XDG_DATA_HOME", root);
  vi.stubEnv("XDG_CONFIG_HOME", join(root, "config"));
  vi.stubEnv("OPENCODE_CONFIG", "");
  vi.stubEnv("OPENCODE_CONFIG_DIR", "");
  vi.stubEnv("OPENCODE_DB", databasePath);
  clearCredentialCatalogCacheForTests();
  unbind = bindCredentialSource(createSqliteCredentialSource());
});

afterEach(() => {
  unbind();
  clearCredentialRowCacheForTests();
  clearCredentialCatalogCacheForTests();
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

describe("the terminal command's database login reader", () => {
  it("reads OAuth and key logins from OpenCode's database, metadata on top and key as api, ignoring auth.json", async () => {
    writeCredentialDatabase(databasePath, BASE_ROWS);
    writeFileSync(
      join(dataDir, "auth.json"),
      JSON.stringify({ openai: { type: "oauth", access: "file-access" } }),
    );

    await expect(
      readActive({ integrationIds: ["github-copilot", "deepseek", "openai"] }),
    ).resolves.toMatchObject({
      "github-copilot": { access: "copilot-access", enterpriseUrl: "example.ghe.com" },
      deepseek: { type: "api", key: "deepseek-key" },
      openai: { access: "openai-access" },
    });
  });

  it("keeps the OAuth methodID, which tells Sign in with ChatGPT logins apart (#316)", async () => {
    writeCredentialDatabase(
      databasePath,
      withRow("openai", {
        value: {
          type: "oauth",
          methodID: "chatgpt-token-sharing",
          access: "openai-access",
          metadata: { clientID: "client", scopes: ["chatgpt.tokens.use.direct"] },
        },
      }),
    );

    await expect(readCredentialRows(["openai"])).resolves.toEqual([
      expect.objectContaining({
        id: "openai",
        value: expect.objectContaining({ methodID: "chatgpt-token-sharing" }),
      }),
    ]);
  });

  it("returns only rows of the requested ids, in database order", async () => {
    writeCredentialDatabase(databasePath, BASE_ROWS);

    expect(await readIds(["openai"])).toEqual(["openai"]);
    // Database order (most recently updated first), not request order.
    expect(await readIds(["github-copilot", "openai"])).toEqual(["openai", "copilot"]);
    await expect(readCredentialRows([])).resolves.toEqual([]);
    await expect(readActive({ integrationIds: ["xai"] })).resolves.toBeNull();
    await expect(readActive({ integrationIds: ["openai"] })).resolves.toEqual({
      openai: { type: "oauth", access: "openai-access", refresh: "openai-refresh", expires: 20 },
    });
  });

  it("keeps only the requested connection methods", async () => {
    writeCredentialDatabase(databasePath, [
      ...BASE_ROWS,
      {
        id: "console",
        integrationId: "opencode",
        active: 1,
        updated: 5,
        value: { type: "oauth", access: "console-access", refresh: "console-refresh", expires: 1 },
      },
      {
        id: "workspace-key",
        integrationId: "opencode",
        active: 0,
        updated: 4,
        value: { type: "key", key: "workspace-key" },
      },
    ]);

    const ids = ["opencode", "openai", "deepseek"];
    expect(await readIds(ids, { methods: ["key"] })).toEqual(["workspace-key", "deepseek"]);
    expect(await readIds(ids, { methods: ["oauth"] })).toEqual(["console", "openai"]);
    expect(await readIds(ids, { methods: ["key", "oauth"] })).toEqual([
      "console",
      "workspace-key",
      "deepseek",
      "openai",
    ]);
  });

  it("puts the active row first and keeps only it per id when firstOnly is set", async () => {
    writeCredentialDatabase(databasePath, [
      ...withRow("openai", { label: "Personal", active: 1 }),
      {
        id: "openai-newer-inactive",
        integrationId: "openai",
        label: "Work",
        active: 0,
        updated: 9,
        value: { type: "oauth", access: "inactive-access" },
      },
    ]);

    expect(
      (await readCredentialRows(["openai"])).map((row) => [row.id, row.label, row.active]),
    ).toEqual([
      ["openai", "Personal", true],
      ["openai-newer-inactive", "Work", false],
    ]);
    expect(await readIds(["openai", "deepseek"], { firstOnly: true })).toEqual([
      "openai",
      "deepseek",
    ]);
    await expect(readActive({ integrationIds: ["openai"] })).resolves.toMatchObject({
      openai: { access: "openai-access" },
    });
  });

  it("applies firstOnly before the method filter, so a mismatched active row yields nothing", async () => {
    writeCredentialDatabase(databasePath, [
      ...BASE_ROWS,
      {
        id: "openai-key",
        integrationId: "openai",
        active: 1,
        updated: 9,
        value: { type: "key", key: "openai-key" },
      },
    ]);

    await expect(
      readCredentialRows(["openai"], { firstOnly: true, methods: ["oauth"] }),
    ).resolves.toEqual([]);
  });

  it("returns no rows for a missing database, a non-database file or OPENCODE_DB=:memory:, and never creates the file", async () => {
    await expect(readCredentialRows(["openai"])).resolves.toEqual([]);
    await expect(readActive({ integrationIds: ["openai"] })).resolves.toBeNull();
    expect(existsSync(databasePath)).toBe(false);

    const notDatabasePath = join(dataDir, "not-a-database.db");
    writeFileSync(notDatabasePath, "not a SQLite database");
    vi.stubEnv("OPENCODE_DB", notDatabasePath);
    await expect(readCredentialRows(["openai"])).resolves.toEqual([]);
    expect(readFileSync(notDatabasePath, "utf8")).toBe("not a SQLite database");

    vi.stubEnv("OPENCODE_DB", ":memory:");
    await expect(readCredentialRows(["openai"])).resolves.toEqual([]);

    expect(readdirSync(root)).toEqual(["opencode"]);
    expect(readdirSync(dataDir)).toEqual(["not-a-database.db"]);
  });

  it("skips rows whose value is not a JSON object and never returns a failed row", async () => {
    writeCredentialDatabase(databasePath, [
      { id: "string-value", integrationId: "openai", active: 1, updated: 5, value: "oauth" },
      { id: "array-value", integrationId: "openai", active: 0, updated: 4, value: ["oauth"] },
      { id: "null-value", integrationId: "openai", active: 0, updated: 3, value: null },
      {
        id: "usable",
        integrationId: "openai",
        active: 0,
        updated: 1,
        value: { type: "oauth", access: "usable-access" },
      },
    ]);
    const database = new DatabaseSync(databasePath);
    database
      .prepare(
        "INSERT INTO credential VALUES ('broken-json', 'openai', 'default', '{broken', NULL, NULL, 0, 1, 2)",
      )
      .run();
    database.close();

    await expect(readCredentialRows(["openai"])).resolves.toEqual([
      {
        id: "usable",
        integrationId: "openai",
        label: "default",
        active: false,
        value: { type: "oauth", access: "usable-access" },
      },
    ]);
    await expect(readActive({ integrationIds: ["openai"] })).resolves.toEqual({
      openai: { type: "oauth", access: "usable-access" },
    });
  });

  it("marks a row registered only when the cached models.dev catalog has its integration id", async () => {
    writeCredentialDatabase(
      databasePath,
      [
        {
          id: "canonical",
          integrationId: "kimi-code-plan-cn",
          active: 1,
          updated: 2,
          value: { type: "key", key: "canonical-key" },
        },
        {
          id: "stranded",
          integrationId: "kimi-for-coding",
          active: 0,
          updated: 1,
          value: { type: "key", key: "stranded-key" },
        },
      ],
      { catalog: { "kimi-code-plan-cn": { id: "kimi-code-plan-cn" } } },
    );

    expect(
      (await readCredentialRows(["kimi-code-plan-cn", "kimi-for-coding"])).map((row) => [
        row.id,
        row.registered,
      ]),
    ).toEqual([
      ["canonical", true],
      ["stranded", false],
    ]);
  });

  it("accepts the catalog body as an object, and keeps every login when it cannot be read", async () => {
    writeCredentialDatabase(databasePath, [BASE_ROWS[2]!]);
    const database = new DatabaseSync(databasePath);
    database.exec("CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
    const insert = database.prepare("INSERT INTO kv VALUES (?, ?)");
    insert.run(
      "models-dev:v2:catalog",
      JSON.stringify({ updatedAt: 0, digest: "test", body: { deepseek: {} } }),
    );
    database.close();
    expect((await readCredentialRows(["deepseek"])).map((row) => row.registered)).toEqual([true]);

    for (const value of ["{broken", JSON.stringify({ updatedAt: 0, body: {} })]) {
      rmSync(databasePath, { force: true });
      writeCredentialDatabase(databasePath, [BASE_ROWS[2]!]);
      clearCredentialCatalogCacheForTests();
      const broken = new DatabaseSync(databasePath);
      broken.exec("CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
      broken.prepare("INSERT INTO kv VALUES (?, ?)").run("models-dev:v2:catalog", value);
      broken.close();

      const [row] = await readCredentialRows(["deepseek"]);
      expect(row).not.toHaveProperty("registered");
    }
  });

  it("takes each login's integration name from the cached models.dev catalog", async () => {
    writeCredentialDatabase(databasePath, BASE_ROWS, {
      catalog: { "github-copilot": { name: "GitHub Copilot" }, openai: { name: "OpenAI" } },
    });

    const rows = await readCredentialRows(["github-copilot", "openai", "deepseek"]);
    expect(rows.map((row) => [row.id, row.integrationName])).toEqual([
      ["deepseek", undefined],
      ["openai", "OpenAI"],
      ["copilot", "GitHub Copilot"],
    ]);
  });

  it("leaves the integration name absent when the database has no cached catalog", async () => {
    writeCredentialDatabase(databasePath, BASE_ROWS);

    const rows = await readCredentialRows(["github-copilot", "openai", "deepseek"]);
    expect(rows.map((row) => row.integrationName)).toEqual([undefined, undefined, undefined]);
  });

  it("prefers OpenCode 2.5.1's gzipped v7 catalog over stale v2 ids and names", async () => {
    writeCredentialDatabase(databasePath, BASE_ROWS, {
      catalog: { deepseek: { name: "Old name" }, openai: {} },
    });
    insertV7Catalog(
      databasePath,
      v7Catalog([snapshot("deepseek", "DeepSeek"), snapshot("github-copilot", "GitHub Copilot")]),
    );

    const rows = await readCredentialRows(["deepseek", "openai", "github-copilot"]);
    expect(rows.map((row) => [row.id, row.registered, row.integrationName])).toEqual([
      ["deepseek", true, "DeepSeek"],
      ["openai", false, undefined],
      ["copilot", true, "GitHub Copilot"],
    ]);
  });

  it.each([
    ["invalid JSON", "{broken"],
    ["invalid gzip", JSON.stringify({ base: "not-valid-gzip" })],
    ["invalid compressed JSON", JSON.stringify({ base: gzipSync("{broken").toString("base64") })],
    ["no providers", v7Catalog([])],
    ["malformed snapshot", v7Catalog([snapshot("openai"), { info: { id: "deepseek" } }])],
  ])("keeps logins with unknown registration when v7 has %s", async (_reason, value) => {
    writeCredentialDatabase(databasePath, BASE_ROWS, { catalog: { openai: {} } });
    insertV7Catalog(databasePath, value);

    const rows = await readCredentialRows(["deepseek"]);
    expect(rows.map((row) => row.id)).toEqual(["deepseek"]);
    expect(rows[0]).not.toHaveProperty("registered");
  });

  it("keeps separate catalogs when the database path changes", async () => {
    const otherPath = join(dataDir, "other.db");
    writeCredentialDatabase(databasePath, BASE_ROWS);
    insertV7Catalog(databasePath, v7Catalog([snapshot("deepseek")]));
    writeCredentialDatabase(otherPath, BASE_ROWS, { catalog: { openai: {} } });

    for (const path of [databasePath, otherPath, databasePath]) {
      vi.stubEnv("OPENCODE_DB", path);
      const rows = await readCredentialRows(["deepseek", "openai"]);
      expect(rows.map((row) => [row.id, row.registered])).toEqual([
        ["deepseek", path === databasePath],
        ["openai", path === otherPath],
      ]);
    }
  });

  it("keeps global and project providers missing from models.dev without changing the cached catalog", async () => {
    const configDir = join(root, "config", "opencode");
    mkdirSync(configDir, { recursive: true });
    writeFileSync(
      join(configDir, "opencode.json"),
      JSON.stringify({ providers: { deepseek: { name: "Custom DeepSeek" } } }),
    );
    const project = join(root, "project");
    mkdirSync(project);
    writeFileSync(
      join(project, "opencode.jsonc"),
      JSON.stringify({ provider: { openai: { name: "Project OpenAI" } } }),
    );
    writeCredentialDatabase(databasePath, BASE_ROWS);
    insertV7Catalog(databasePath, v7Catalog([snapshot("other")]));

    const source = createSqliteCredentialSource({ directory: project });
    const rows = await source.readRows({
      integrationIds: ["deepseek", "openai", "github-copilot"],
    });
    expect(rows.map((row) => [row.id, row.registered, row.integrationName])).toEqual([
      ["deepseek", true, "Custom DeepSeek"],
      ["openai", true, "Project OpenAI"],
      ["copilot", false, undefined],
    ]);
    expect((await readCredentialRows(["openai"])).map((row) => row.registered)).toEqual([false]);
  });

  it("keeps logins for providers declared only in OPENCODE_CONFIG_CONTENT", async () => {
    writeCredentialDatabase(databasePath, BASE_ROWS);
    insertV7Catalog(databasePath, v7Catalog([snapshot("other")]));
    vi.stubEnv(
      "OPENCODE_CONFIG_CONTENT",
      `{
        // JSONC inline config
        "providers": { "deepseek": { "name": "Inline DeepSeek" } },
        "provider": { "openai": { "name": "Inline OpenAI" } },
      }`,
    );

    const rows = await readCredentialRows(["deepseek", "openai", "github-copilot"]);
    expect(rows.map((row) => [row.id, row.registered, row.integrationName])).toEqual([
      ["deepseek", true, "Inline DeepSeek"],
      ["openai", true, "Inline OpenAI"],
      ["copilot", false, undefined],
    ]);
  });

  it.each(["{broken", "[]", '"text"', "123", ""])(
    "ignores malformed or non-object OPENCODE_CONFIG_CONTENT (%s) without throwing",
    async (inlineContent) => {
      writeCredentialDatabase(databasePath, BASE_ROWS);
      insertV7Catalog(databasePath, v7Catalog([snapshot("deepseek", "DeepSeek")]));
      vi.stubEnv("OPENCODE_CONFIG_CONTENT", inlineContent);

      const rows = await readCredentialRows(["deepseek", "openai"]);
      expect(rows.map((row) => [row.id, row.registered, row.integrationName])).toEqual([
        ["deepseek", true, "DeepSeek"],
        ["openai", false, undefined],
      ]);
    },
  );

  it("leaves the database file byte-for-byte unchanged and reports sqlite as the source", async () => {
    writeCredentialDatabase(databasePath, BASE_ROWS);
    const before = sha256(databasePath);

    await readCredentialRows(["github-copilot", "openai", "deepseek"]);
    await readCredentialRows(["openai"], { firstOnly: true, methods: ["oauth"] });
    await readActive({ integrationIds: ["deepseek"], methods: ["key"] });

    expect(sha256(databasePath)).toBe(before);
    expect(readdirSync(dataDir)).toEqual(["opencode.db"]);
    expect(getCredentialSourceDiagnostics()).toEqual({
      state: "bound",
      kind: "sqlite",
      failures: [],
    });
  });
});
