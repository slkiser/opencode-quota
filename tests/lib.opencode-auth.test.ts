import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  bindCredentialSource,
  clearCredentialRowCacheForTests,
  activeCredentialRows,
  type CredentialMethod,
  type CredentialRow,
  createIntegrationCredentialSource,
  formatCredentialDisplayNames,
  getCredentialDatabasePaths,
  getCredentialSourceDiagnostics,
  notifyCredentialsChanged,
  readActiveCredentialRowsCached,
  readCredentialRows,
  readOAuthLogin,
  selectConnectionCredentialRows,
} from "../src/lib/opencode-auth.js";
import { createFakeIntegration, type FakeCredential } from "./helpers/fake-integration.js";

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

/** `readActiveCredentialRowsCached`, as `byId` shows rows. */
async function readCachedById(params: Parameters<typeof readActiveCredentialRowsCached>[0]) {
  return byId(await readActiveCredentialRowsCached(params));
}

const unbinds: Array<() => void> = [];

afterEach(() => {
  for (const unbind of unbinds.splice(0)) unbind();
  notifyCredentialsChanged();
  clearCredentialRowCacheForTests();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

function bindFakeIntegration(
  credentials: FakeCredential[],
  options?: Parameters<typeof createFakeIntegration>[1],
) {
  const integration = createFakeIntegration(credentials, options);
  unbinds.push(bindCredentialSource(createIntegrationCredentialSource(integration as never)));
  return integration;
}

function oauthCredential(
  integrationId: string,
  id: string,
  overrides: Partial<FakeCredential> = {},
): FakeCredential {
  return {
    integrationId,
    id,
    label: "default",
    registered: true,
    method: "oauth",
    value: {
      type: "oauth",
      methodID: "device",
      refresh: `${id}-refresh`,
      access: `${id}-access`,
      expires: 10,
    },
    ...overrides,
  };
}

function keyCredential(
  integrationId: string,
  id: string,
  overrides: Partial<FakeCredential> = {},
): FakeCredential {
  return {
    integrationId,
    id,
    label: "default",
    registered: true,
    method: "key",
    value: { type: "key", key: `${id}-key` },
    ...overrides,
  };
}

function resolvedIds(integration: ReturnType<typeof createFakeIntegration>): string[] {
  return integration.connection.resolve.mock.calls.map(([connection]) =>
    connection.type === "credential" ? connection.id : `env:${connection.name}`,
  );
}

async function readIds(...args: Parameters<typeof readCredentialRows>): Promise<string[]> {
  return (await readCredentialRows(...args)).map((row) => row.id);
}

async function readActiveMarks(
  ...args: Parameters<typeof readCredentialRows>
): Promise<Array<[string, boolean]>> {
  return (await readCredentialRows(...args)).map((row) => [row.id, row.active]);
}

/** Display names for rows given as [label, fallbackName, numberUnnamed?, integrationName?]; the first row is active. */
function displayNames(
  providerName: string,
  rows: Array<
    [label: string, fallbackName: string, numberUnnamed?: boolean, integrationName?: string]
  >,
): string[] {
  return formatCredentialDisplayNames(
    providerName,
    rows.map(([label, fallbackName, numberUnnamed, integrationName], index) => ({
      row: {
        id: `${index}`,
        integrationId: "test",
        label,
        active: index === 0,
        value: {},
        ...(integrationName === undefined ? {} : { integrationName }),
      },
      fallbackName,
      ...(numberUnnamed === undefined ? {} : { numberUnnamed }),
    })),
  );
}

const unnamedOpenAI = (labels: string[]): Array<[string, string, boolean]> =>
  labels.map((label) => [label, "OpenAI", true]);

describe("formatCredentialDisplayNames", () => {
  it.each([
    ["OpenAI", "OpenAI (Pro)", "default", true, "[OpenAI] (Pro)"],
    ["OpenAI", "OpenAI (Pro)", "SEPD", true, "[OpenAI SEPD] (Pro)"],
    ["Copilot", "Copilot (business)", "sita", true, "[Copilot sita] (business)"],
    ["xAI", "xAI SuperGrok", "personal", true, "[xAI personal] (SuperGrok)"],
    ["OpenAI", "OpenAI (Pro)", "  ", true, "[OpenAI] (Pro)"],
    ["OpenAI", "OpenAI (Pro)", "openai", true, "[OpenAI] (Pro)"],
    // OpenCode 2 labels credentials imported from auth.json "OAuth" or "API key".
    ["OpenAI", "OpenAI (Pro)", "OAuth", true, "[OpenAI] (Pro)"],
    ["Copilot", "Copilot (individual)", "OAuth", true, "[Copilot] (individual)"],
    ["Z.ai", "Z.ai", "API key", true, "[Z.ai]"],
    ["MiniMax", "MiniMax", "api key", true, "[MiniMax]"],
    ["Kimi Code", "Kimi Code", "API key", true, "[Kimi Code]"],
    // A provider with only one login marks none of them, active or not.
    ["OpenAI", "OpenAI (Pro)", "Work", true, "[OpenAI Work] (Pro)"],
    ["OpenAI", "OpenAI (Pro)", "Work", false, "[OpenAI Work] (Pro)"],
  ])(
    "formats %s credential aliases as %s",
    (providerName, fallbackName, label, active, expected) => {
      expect(
        formatCredentialDisplayNames(providerName, [
          {
            row: { id: "credential", integrationId: providerName, label, active, value: {} },
            fallbackName,
          },
        ]),
      ).toEqual([expected]);
    },
  );

  it.each([
    // OpenCode labels an unnamed login with the integration's registered name, numbered
    // "<name> 2" for the second one; a name the user chose afterwards still shows.
    {
      name: "drops a label OpenCode copied from the integration name",
      provider: "Kimi Code (CN)",
      fallback: "Kimi Code (CN)",
      label: "Kimi For Coding (kimi.com)",
      integrationName: "Kimi For Coding (kimi.com)",
      expected: "[Kimi Code (CN)]",
    },
    {
      name: "drops a numbered auto label",
      provider: "Kimi Code (CN)",
      fallback: "Kimi Code (CN)",
      label: "Kimi For Coding (kimi.com) 2",
      integrationName: "Kimi For Coding (kimi.com)",
      expected: "[Kimi Code (CN)]",
    },
    {
      name: "keeps a renamed login",
      provider: "Kimi Code (CN)",
      fallback: "Kimi Code (CN)",
      label: "Work",
      integrationName: "Kimi For Coding (kimi.com)",
      expected: "[Kimi Code (CN) Work]",
    },
    {
      name: "keeps the label when the integration name is unknown",
      provider: "Kimi Code (CN)",
      fallback: "Kimi Code (CN)",
      label: "Kimi For Coding (kimi.com)",
      integrationName: undefined,
      expected: "[Kimi Code (CN) Kimi For Coding (kimi.com)]",
    },
    {
      name: "drops the Copilot integration name",
      provider: "Copilot",
      fallback: "Copilot (individual)",
      label: "GitHub Copilot",
      integrationName: "GitHub Copilot",
      expected: "[Copilot] (individual)",
    },
  ])("$name", ({ provider, fallback, label, integrationName, expected }) => {
    expect(displayNames(provider, [[label, fallback, false, integrationName]])).toEqual([expected]);
  });

  it.each([
    {
      name: "numbers duplicate custom aliases without numbering default credentials",
      provider: "OpenAI",
      rows: [
        ["SEPD", "OpenAI (Pro)"],
        ["SEPD", "OpenAI (Pro)"],
        ["default", "OpenAI (Pro)"],
      ],
      expected: ["[OpenAI SEPD] (Pro) (active)", "[OpenAI SEPD 2] (Pro)", "[OpenAI] (Pro)"],
    },
    {
      name: "opts unnamed accounts into the existing duplicate-alias numbering convention",
      provider: "OpenAI",
      rows: [...unnamedOpenAI(["API key", "default", "  "]), ["OAuth", "OpenAI (Pro)"]],
      expected: ["[OpenAI] (active)", "[OpenAI 2]", "[OpenAI 3]", "[OpenAI] (Pro)"],
    },
    {
      name: "reserves explicit aliases before numbering opted-in accounts (1)",
      provider: "OpenAI",
      rows: unnamedOpenAI(["API key", "default", "2"]),
      expected: ["[OpenAI] (active)", "[OpenAI 3]", "[OpenAI 2]"],
    },
    {
      name: "reserves explicit aliases before numbering opted-in accounts (2)",
      provider: "OpenAI",
      rows: unnamedOpenAI(["2", "API key", "default"]),
      expected: ["[OpenAI 2] (active)", "[OpenAI]", "[OpenAI 3]"],
    },
    {
      name: "reserves explicit aliases before numbering opted-in accounts (3)",
      provider: "OpenAI",
      rows: unnamedOpenAI(["API key", "default", " 2 ", "3", "OAuth"]),
      expected: ["[OpenAI] (active)", "[OpenAI 4]", "[OpenAI 2]", "[OpenAI 3]", "[OpenAI 5]"],
    },
    {
      name: "reserves explicit aliases before numbering opted-in accounts (4)",
      provider: "OpenAI",
      rows: unnamedOpenAI(["Work", "Work", "Work 2", "API key"]),
      expected: ["[OpenAI Work] (active)", "[OpenAI Work 3]", "[OpenAI Work 2]", "[OpenAI]"],
    },
    {
      name: "preserves naming without the unnamed-account numbering opt-in",
      provider: "Z.ai",
      rows: ["API key", "default", "2", "Work", "Work", "Work 2"].map((label) => [label, "Z.ai"]),
      expected: [
        "[Z.ai] (active)",
        "[Z.ai]",
        "[Z.ai 2]",
        "[Z.ai Work]",
        "[Z.ai Work 2]",
        "[Z.ai Work 2]",
      ],
    },
    {
      name: "keeps a named connection next to an imported generic one",
      provider: "Z.ai",
      rows: [
        ["Work", "Z.ai"],
        ["API key", "Z.ai"],
      ],
      expected: ["[Z.ai Work] (active)", "[Z.ai]"],
    },
  ] as Array<{
    name: string;
    provider: string;
    rows: Array<[string, string, boolean?]>;
    expected: string[];
  }>)("$name", ({ provider, rows, expected }) => {
    expect(displayNames(provider, rows)).toEqual(expected);
  });
});

describe("getCredentialDatabasePaths", () => {
  it("reports the credential database path and honors OPENCODE_DB", () => {
    const dataHome = join(tmpdir(), "opencode-quota-auth-paths");
    vi.stubEnv("XDG_DATA_HOME", dataHome);

    expect(getCredentialDatabasePaths()).toEqual([join(dataHome, "opencode", "opencode.db")]);

    vi.stubEnv("OPENCODE_DB", "custom.db");
    expect(getCredentialDatabasePaths()).toEqual([join(dataHome, "opencode", "custom.db")]);

    vi.stubEnv("OPENCODE_DB", ":memory:");
    expect(getCredentialDatabasePaths()).toEqual([]);
  });
});

describe("integration credential source", () => {
  it("reads every connection of a registered id in OpenCode order, values flattened", async () => {
    bindFakeIntegration([
      oauthCredential("openai", "cred_personal", {
        label: "Personal",
        value: {
          type: "oauth",
          methodID: "chatgpt-browser",
          refresh: "personal-refresh",
          access: "personal-access",
          expires: 20,
          metadata: { accountID: "acct_1" },
        },
      }),
      oauthCredential("openai", "cred_work", { label: "Work" }),
      keyCredential("deepseek", "cred_deepseek", {
        value: { type: "key", key: "deepseek-key", metadata: { region: "eu" } },
      }),
    ]);

    await expect(readCredentialRows(["openai", "deepseek"])).resolves.toEqual([
      {
        id: "cred_personal",
        integrationId: "openai",
        label: "Personal",
        active: true,
        registered: true,
        integrationName: "openai",
        value: {
          accountID: "acct_1",
          type: "oauth",
          methodID: "chatgpt-browser",
          refresh: "personal-refresh",
          access: "personal-access",
          expires: 20,
          metadata: { accountID: "acct_1" },
        },
      },
      {
        id: "cred_work",
        integrationId: "openai",
        label: "Work",
        active: false,
        registered: true,
        integrationName: "openai",
        value: {
          type: "oauth",
          methodID: "device",
          refresh: "cred_work-refresh",
          access: "cred_work-access",
          expires: 10,
        },
      },
      {
        id: "cred_deepseek",
        integrationId: "deepseek",
        label: "default",
        // The connection active("deepseek") reports, so its row is the active one.
        active: true,
        registered: true,
        integrationName: "deepseek",
        value: { region: "eu", type: "api", key: "deepseek-key", metadata: { region: "eu" } },
      },
    ]);
  });

  it("shares pending integration lists and active lookups only within one source", async () => {
    const first = bindFakeIntegration([oauthCredential("openai", "cred_first")]);
    const reads = Array.from({ length: 8 }, () => readIds(["openai"]));
    const second = bindFakeIntegration([oauthCredential("openai", "cred_second")]);
    expect(await readIds(["openai"])).toEqual(["cred_second"]);
    for (const ids of await Promise.all(reads)) expect(ids).toEqual(["cred_first"]);
    expect(first.list).toHaveBeenCalledOnce();
    expect(first.connection.active).toHaveBeenCalledOnce();
    expect(second.list).toHaveBeenCalledOnce();
    await readIds(["openai"]);
    expect(second.list).toHaveBeenCalledTimes(2);
    expect(second.connection.active).toHaveBeenCalledTimes(2);
  });

  it("keeps sharing the new list when the previous credential epoch's list fails late", async () => {
    const integration = bindFakeIntegration([oauthCredential("openai", "cred_active")]);
    const old = Promise.withResolvers<never>();
    const current = Promise.withResolvers<Awaited<ReturnType<typeof integration.list>>>();
    integration.list.mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise);
    const before = readCredentialRows(["openai"]);
    notifyCredentialsChanged();
    const after = readCredentialRows(["openai"]);
    expect(integration.list).toHaveBeenCalledTimes(2);
    old.reject(new Error("old list failed"));
    expect((await before)[0]).not.toHaveProperty("registered");
    expect(getCredentialSourceDiagnostics().lastListError).toBeUndefined();
    const shared = readCredentialRows(["openai"]);
    current.resolve({ location: { directory: "/" }, data: [] });
    for (const rows of await Promise.all([after, shared])) expect(rows[0]?.registered).toBe(false);
    expect(integration.list).toHaveBeenCalledTimes(2);
  });

  it("shares a failed list without treating active logins as unregistered and retries", async () => {
    const integration = bindFakeIntegration([
      oauthCredential("alias", "cred_alias", { registered: false }),
    ]);
    integration.list.mockRejectedValueOnce(new Error("list failed"));
    const reads = await Promise.all([readCredentialRows(["alias"]), readCredentialRows(["alias"])]);
    for (const rows of reads) expect(rows[0]).not.toHaveProperty("registered");
    expect(integration.list).toHaveBeenCalledOnce();
    expect(getCredentialSourceDiagnostics().lastListError?.detail).toBe("list failed");
    expect((await readCredentialRows(["alias"]))[0]?.registered).toBe(false);
    expect(integration.list).toHaveBeenCalledTimes(2);
    expect(getCredentialSourceDiagnostics().lastListError).toBeUndefined();
  });

  it("keeps request-id order across integrations", async () => {
    bindFakeIntegration([
      oauthCredential("openai", "cred_openai"),
      oauthCredential("github-copilot", "cred_copilot"),
    ]);

    expect(await readIds(["github-copilot", "openai"])).toEqual(["cred_copilot", "cred_openai"]);
    await expect(readCredentialRows([])).resolves.toEqual([]);
  });

  it("reads an id OpenCode has not registered through active()", async () => {
    bindFakeIntegration([
      oauthCredential("openai", "cred_openai"),
      oauthCredential("codex", "cred_codex_newest", { registered: false }),
      oauthCredential("codex", "cred_codex_older", { registered: false }),
    ]);

    expect(await readIds(["openai", "codex"])).toEqual(["cred_openai", "cred_codex_newest"]);
    // The id list() does not show is a login OpenCode can neither use nor log out.
    expect(
      (await readCredentialRows(["openai", "codex"])).map((row) => [row.id, row.registered]),
    ).toEqual([
      ["cred_openai", true],
      ["cred_codex_newest", false],
    ]);
    // A firstOnly read never lists unless checkRegistration is set.
    expect(
      (await readCredentialRows(["codex"], { firstOnly: true })).map((row) => row.registered),
    ).toEqual([undefined]);
    expect(
      (
        await readCredentialRows(["openai", "codex"], {
          firstOnly: true,
          checkRegistration: true,
        })
      ).map((row) => [row.id, row.registered]),
    ).toEqual([
      ["cred_openai", true],
      ["cred_codex_newest", false],
    ]);
  });

  it("skips env connections, which are not stored logins", async () => {
    const integration = bindFakeIntegration([keyCredential("openrouter", "cred_openrouter")], {
      envNames: { openrouter: "OPENROUTER_API_KEY", deepseek: "DEEPSEEK_API_KEY" },
    });

    expect(await readIds(["openrouter", "deepseek"])).toEqual(["cred_openrouter"]);
    await expect(readActive({ integrationIds: ["deepseek"] })).resolves.toBeNull();
    expect(resolvedIds(integration)).toEqual(["cred_openrouter"]);
  });

  it("checks the connection method before resolving", async () => {
    const integration = bindFakeIntegration([
      keyCredential("opencode-go", "cred_go"),
      oauthCredential("opencode", "cred_console"),
      keyCredential("opencode", "cred_workspace"),
    ]);

    expect(await readIds(["opencode-go", "opencode"], { methods: ["key"] })).toEqual([
      "cred_go",
      "cred_workspace",
    ]);
    // The Go key read never resolves (and so never refreshes) the Console sign-in.
    expect(resolvedIds(integration)).toEqual(["cred_go", "cred_workspace"]);

    expect(await readIds(["opencode"], { methods: ["oauth"] })).toEqual(["cred_console"]);
  });

  it("never returns an external login (secrets kept outside OpenCode) to a key or OAuth read", async () => {
    const integration = bindFakeIntegration([
      {
        integrationId: "amazon-bedrock",
        id: "cred_profile",
        label: "default",
        registered: true,
        method: "external",
        value: { type: "external", methodID: "aws-profile", metadata: { profile: "work" } },
      },
      keyCredential("amazon-bedrock", "cred_key"),
    ]);

    expect(await readIds(["amazon-bedrock"], { methods: ["key", "oauth"] })).toEqual(["cred_key"]);
    expect(resolvedIds(integration)).toEqual(["cred_key"]);
  });

  it("reads one active connection per id with firstOnly and never lists", async () => {
    const integration = bindFakeIntegration([
      oauthCredential("openai", "cred_active"),
      oauthCredential("openai", "cred_inactive"),
      keyCredential("deepseek", "cred_deepseek"),
      oauthCredential("codex", "cred_codex", { registered: false }),
    ]);

    expect(await readIds(["openai", "deepseek", "codex"], { firstOnly: true })).toEqual([
      "cred_active",
      "cred_deepseek",
      "cred_codex",
    ]);
    expect(integration.list).not.toHaveBeenCalled();
    expect(resolvedIds(integration)).toEqual(["cred_active", "cred_deepseek", "cred_codex"]);

    // A mismatched active connection yields nothing and is not resolved, also among other ids.
    await expect(
      readCredentialRows(["deepseek"], { firstOnly: true, methods: ["oauth"] }),
    ).resolves.toEqual([]);
    await expect(
      readActive({ integrationIds: ["openai", "deepseek"], methods: ["key"] }),
    ).resolves.toEqual({ deepseek: { type: "api", key: "cred_deepseek-key" } });
    expect(resolvedIds(integration)).toHaveLength(4);
  });

  it("reads each id's active login when list() fails, until list() works again", async () => {
    const integration = bindFakeIntegration([
      oauthCredential("openai", "cred_active"),
      oauthCredential("openai", "cred_inactive"),
    ]);
    integration.list.mockRejectedValueOnce(new Error("Credential value failed to decode"));

    expect(await readIds(["openai"])).toEqual(["cred_active"]);
    expect(getCredentialSourceDiagnostics().lastListError).toEqual({
      at: expect.any(Number),
      detail: "Credential value failed to decode",
    });

    expect(await readIds(["openai"])).toEqual(["cred_active", "cred_inactive"]);
    expect(getCredentialSourceDiagnostics().lastListError).toBeUndefined();
  });

  it("leaves registration unknown when list() fails so active logins are not marked unregistered", async () => {
    const integration = bindFakeIntegration([
      keyCredential("kimi-code-plan-cn", "cred_active"),
      keyCredential("kimi-code-plan-cn", "cred_inactive"),
    ]);
    integration.list.mockRejectedValueOnce(new Error("Credential value failed to decode"));

    const rows = await readCredentialRows(["kimi-code-plan-cn"], { methods: ["key"] });
    expect(rows.map((row) => row.id)).toEqual(["cred_active"]);
    expect(rows[0]).not.toHaveProperty("registered");
  });

  it("stars the connection active() reports for each id, not the first row", async () => {
    bindFakeIntegration(
      [
        oauthCredential("codex", "cred_codex", { registered: false }),
        oauthCredential("chatgpt", "cred_chatgpt_1"),
        oauthCredential("chatgpt", "cred_chatgpt_2"),
      ],
      { envNames: { openai: "OPENAI_API_KEY" } },
    );

    expect(await readActiveMarks(["openai", "codex", "chatgpt"])).toEqual([
      // A fallback id's row is the one active("codex") returned.
      ["cred_codex", true],
      // active("chatgpt") stars the listed row it selects, per id.
      ["cred_chatgpt_1", true],
      ["cred_chatgpt_2", false],
    ]);
  });

  it("stars the second listed row when active() selects it over the first", async () => {
    const integration = bindFakeIntegration([
      oauthCredential("github-copilot", "cred_copilot_first", { label: "First" }),
      oauthCredential("github-copilot", "cred_copilot_second", { label: "Second" }),
    ]);
    integration.connection.active.mockResolvedValueOnce({
      type: "credential",
      id: "cred_copilot_second",
      label: "Second",
      method: "oauth",
    });

    expect(await readActiveMarks(["github-copilot"], { methods: ["oauth"] })).toEqual([
      ["cred_copilot_first", false],
      ["cred_copilot_second", true],
    ]);
  });

  it("does not mark the OAuth row active when the active login is a key", async () => {
    const integration = bindFakeIntegration([
      keyCredential("openai", "cred_openai_key"),
      oauthCredential("openai", "cred_openai_oauth"),
    ]);

    // The unfiltered rows identify the key as the login OpenCode uses.
    expect(await readActiveMarks(["openai"])).toEqual([
      ["cred_openai_key", true],
      ["cred_openai_oauth", false],
    ]);
    // The OAuth-only read keeps its row in place but leaves the mark on the key.
    expect(await readActiveMarks(["openai"], { methods: ["oauth"] })).toEqual([
      ["cred_openai_oauth", false],
    ]);
    expect(resolvedIds(integration).slice(-1)).toEqual(["cred_openai_oauth"]);
  });

  it("marks no listed row active when the active lookup fails, keeping every row", async () => {
    const integration = bindFakeIntegration([
      oauthCredential("openai", "cred_openai_first", { label: "First" }),
      oauthCredential("openai", "cred_openai_second", { label: "Second" }),
    ]);
    integration.connection.active.mockRejectedValueOnce(new Error("database is locked"));

    // The failed lookup only drops the mark: no row is starred in another's place,
    // and every listed row still resolves as usual.
    const rows = await readCredentialRows(["openai"]);
    expect(rows.map((row) => [row.id, row.active])).toEqual([
      ["cred_openai_first", false],
      ["cred_openai_second", false],
    ]);
    expect(rows.map((row) => row.resolveError)).toEqual([undefined, undefined]);
    expect(getCredentialSourceDiagnostics().failures).toEqual([]);

    // A later read with a working lookup stars the selected row again.
    expect(await readActiveMarks(["openai"])).toEqual([
      ["cred_openai_first", true],
      ["cred_openai_second", false],
    ]);
  });

  it("keeps a failed login in place and resolves it again only after a minute", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(1_000_000);
    const failing = oauthCredential("openai", "cred_failing", {
      label: "Work",
      resolveError: "Token refresh failed: 400",
    });
    const integration = bindFakeIntegration([failing, oauthCredential("openai", "cred_ok")]);

    await expect(readCredentialRows(["openai"], { methods: ["oauth"] })).resolves.toEqual([
      {
        id: "cred_failing",
        integrationId: "openai",
        label: "Work",
        active: true,
        registered: true,
        integrationName: "openai",
        value: { type: "oauth" },
        resolveError: "refresh_failed: Token refresh failed: 400",
      },
      expect.objectContaining({ id: "cred_ok", active: false }),
    ]);
    // First row still wins: the failed active login is not replaced by the next one.
    await expect(readActive({ integrationIds: ["openai"] })).resolves.toEqual({
      openai: { type: "oauth", resolveError: "refresh_failed: Token refresh failed: 400" },
    });
    expect(getCredentialSourceDiagnostics().failures).toEqual([
      {
        integrationId: "openai",
        connectionId: "cred_failing",
        label: "Work",
        category: "refresh_failed",
        detail: "Token refresh failed: 400",
        at: 1_000_000,
      },
    ]);
    const failingResolves = () =>
      resolvedIds(integration).filter((id) => id === "cred_failing").length;
    expect(failingResolves()).toBe(1);

    vi.setSystemTime(1_000_000 + 59_999);
    await readCredentialRows(["openai"]);
    expect(failingResolves()).toBe(1);

    vi.setSystemTime(1_000_000 + 60_000);
    await readCredentialRows(["openai"]);
    expect(failingResolves()).toBe(2);

    failing.resolveError = undefined;
    vi.setSystemTime(1_000_000 + 120_000);
    const recovered = await readCredentialRows(["openai"]);
    expect(recovered[0]).toMatchObject({
      id: "cred_failing",
      value: { access: "cred_failing-access" },
    });
    expect(recovered[0]?.resolveError).toBeUndefined();
    expect(getCredentialSourceDiagnostics().failures).toEqual([]);
  });

  it("forgets failed logins when OpenCode reports a credential change", async () => {
    const integration = bindFakeIntegration([
      oauthCredential("xai", "cred_xai", { resolveError: "refresh rejected" }),
    ]);

    await readCredentialRows(["xai"]);
    await readCredentialRows(["xai"]);
    expect(resolvedIds(integration)).toEqual(["cred_xai"]);

    notifyCredentialsChanged();
    expect(getCredentialSourceDiagnostics().failures).toEqual([]);
    await readCredentialRows(["xai"]);
    expect(resolvedIds(integration)).toEqual(["cred_xai", "cred_xai"]);
  });

  it("ignores a late failure after a credential change and retries at once", async () => {
    const integration = bindFakeIntegration([oauthCredential("openai", "cred_late_failure")]);
    const old = Promise.withResolvers<never>();
    integration.connection.resolve.mockReturnValueOnce(old.promise);
    const read = readCredentialRows(["openai"]);
    await vi.waitFor(() => expect(integration.connection.resolve).toHaveBeenCalledOnce());
    notifyCredentialsChanged();
    old.reject(new Error("old login"));
    expect((await read)[0]?.resolveError).toBe("refresh_failed: old login");
    expect(getCredentialSourceDiagnostics().failures).toEqual([]);
    expect((await readCredentialRows(["openai"]))[0]?.value.access).toBe(
      "cred_late_failure-access",
    );
    expect(integration.connection.resolve).toHaveBeenCalledTimes(2);
  });

  it("starts a new resolve after a credential change and keeps sharing it when the old one ends", async () => {
    const integration = bindFakeIntegration([oauthCredential("openai", "cred_new_epoch")]);
    const old = Promise.withResolvers<Record<string, unknown>>();
    const current = Promise.withResolvers<Record<string, unknown>>();
    integration.connection.resolve
      .mockReturnValueOnce(old.promise)
      .mockReturnValueOnce(current.promise);
    const oldRead = readCredentialRows(["openai"]);
    await vi.waitFor(() => expect(integration.connection.resolve).toHaveBeenCalledOnce());
    notifyCredentialsChanged();
    const newRead = readCredentialRows(["openai"]);
    await vi.waitFor(() => expect(integration.connection.active).toHaveBeenCalledTimes(2));
    old.resolve({ type: "oauth", access: "old" });
    expect((await oldRead)[0]?.value.access).toBe("old");
    const sharedRead = readCredentialRows(["openai"], { firstOnly: true });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(integration.connection.resolve).toHaveBeenCalledTimes(2);
    current.resolve({ type: "oauth", access: "current" });
    expect((await newRead)[0]?.value.access).toBe("current");
    expect((await sharedRead)[0]?.value.access).toBe("current");
  });

  it("reports an empty resolve as a failed login", async () => {
    const integration = bindFakeIntegration([keyCredential("deepseek", "cred_deepseek")]);
    integration.connection.resolve.mockResolvedValueOnce(undefined);

    await expect(readCredentialRows(["deepseek"])).resolves.toEqual([
      {
        id: "cred_deepseek",
        integrationId: "deepseek",
        label: "default",
        active: true,
        registered: true,
        integrationName: "deepseek",
        value: { type: "api" },
        resolveError: "resolve_empty: OpenCode returned no login",
      },
    ]);
  });

  it("reports a failed active() as a failed row of that id until active() works again", async () => {
    const integration = bindFakeIntegration([oauthCredential("openai", "cred_openai")]);
    integration.connection.active.mockRejectedValueOnce(new Error("database is locked"));

    await expect(readCredentialRows(["openai"], { firstOnly: true })).resolves.toEqual([
      {
        id: "openai",
        integrationId: "openai",
        label: "",
        active: true,
        value: { type: "oauth" },
        resolveError: "active_failed: database is locked",
      },
    ]);
    expect(getCredentialSourceDiagnostics().failures).toEqual([
      expect.objectContaining({
        integrationId: "openai",
        connectionId: "openai",
        category: "active_failed",
        detail: "database is locked",
      }),
    ]);

    integration.connection.active.mockRejectedValueOnce(new Error("database is locked"));
    await expect(
      readCredentialRows(["opencode-go"], { firstOnly: true, methods: ["key"] }),
    ).resolves.toEqual([expect.objectContaining({ value: { type: "api" } })]);

    expect(await readIds(["openai"], { firstOnly: true })).toEqual(["cred_openai"]);
    expect(
      getCredentialSourceDiagnostics().failures.map((failure) => failure.connectionId),
    ).toEqual(["opencode-go"]);
  });

  it("shares one resolve per connection between concurrent reads", async () => {
    const integration = bindFakeIntegration([oauthCredential("openai", "cred_openai")]);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    integration.connection.resolve.mockImplementationOnce(async () => {
      await gate;
      return { type: "oauth", methodID: "device", refresh: "r", access: "shared", expires: 1 };
    });

    const reads = Promise.all([
      readCredentialRows(["openai"]),
      readCredentialRows(["openai"], { firstOnly: true }),
    ]);
    await vi.waitFor(() => expect(integration.connection.resolve).toHaveBeenCalledOnce());
    // Let the second read reach the shared resolve before the first one finishes.
    await new Promise((resolve) => setTimeout(resolve, 0));
    release();
    const [fanOut, firstOnly] = await reads;

    expect(integration.connection.resolve).toHaveBeenCalledOnce();
    expect(fanOut[0]?.value.access).toBe("shared");
    expect(firstOnly[0]?.value.access).toBe("shared");
  });

  it("never stores or shows a token from OpenCode's error text", async () => {
    const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.c2lnbmF0dXJlLXZhbHVl";
    const opaque = "sk_live_0123456789abcdefghijklmnopqrstuv";
    const integration = bindFakeIntegration([
      oauthCredential("openai", "cred_openai", {
        resolveError: `refresh failed\n for ${jwt} using \u001b[31m${opaque}`,
      }),
    ]);
    integration.list.mockRejectedValueOnce(new Error(`bad row ${opaque}`));

    const rows = await readCredentialRows(["openai"]);
    const diagnostics = JSON.stringify(getCredentialSourceDiagnostics());

    expect(rows[0]?.resolveError).toBe(
      "refresh_failed: refresh failed for [redacted] using [redacted]",
    );
    for (const text of [rows[0]?.resolveError ?? "", diagnostics]) {
      expect(text).not.toContain(jwt);
      expect(text).not.toContain(opaque);
      expect(text).not.toContain(opaque.slice(-24));
    }
  });

  it("reads no login and warns once while no source is bound", async () => {
    vi.resetModules();
    const unboundReader = await import("../src/lib/opencode-auth.js");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    await expect(unboundReader.readCredentialRows(["openai"])).resolves.toEqual([]);
    await expect(
      unboundReader.readCredentialRows(["openai"], { firstOnly: true }),
    ).resolves.toEqual([]);
    await expect(
      unboundReader.readActiveCredentialRowsCached({ maxAgeMs: 0, integrationIds: ["openai"] }),
    ).resolves.toEqual([]);

    expect(warn.mock.calls).toEqual([["[opencode-quota] credential source is not bound"]]);
    expect(unboundReader.getCredentialSourceDiagnostics()).toEqual({
      state: "unbound",
      failures: [],
    });
    warn.mockRestore();
  });

  it("reads through the last binding and unbinds only its own", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const first = createFakeIntegration([keyCredential("deepseek", "cred_first")]);
    const second = createFakeIntegration([keyCredential("deepseek", "cred_second")]);
    const unbindFirst = bindCredentialSource(createIntegrationCredentialSource(first as never));
    const unbindSecond = bindCredentialSource(createIntegrationCredentialSource(second as never));

    expect(await readIds(["deepseek"])).toEqual(["cred_second"]);
    unbindFirst();
    expect(await readIds(["deepseek"])).toEqual(["cred_second"]);
    expect(getCredentialSourceDiagnostics()).toMatchObject({
      state: "bound",
      kind: "opencode-integration-api",
    });
    unbindSecond();
    unbindSecond();
    await expect(readCredentialRows(["deepseek"])).resolves.toEqual([]);
    expect(getCredentialSourceDiagnostics().state).toBe("unbound");
    warn.mockRestore();
  });
});

describe("active logins and readActiveCredentialRowsCached", () => {
  it("maps the first login of each requested id, metadata on top", async () => {
    bindFakeIntegration([
      oauthCredential("github-copilot", "cred_copilot", {
        value: {
          type: "oauth",
          methodID: "device",
          access: "copilot-access",
          refresh: "copilot-access",
          expires: 0,
          metadata: { enterpriseUrl: "example.ghe.com" },
        },
      }),
      keyCredential("deepseek", "cred_deepseek", { value: { type: "key", key: "deepseek-key" } }),
      oauthCredential("openai", "cred_openai_active"),
      oauthCredential("openai", "cred_openai_inactive"),
    ]);

    await expect(
      readActive({ integrationIds: ["github-copilot", "deepseek", "openai"] }),
    ).resolves.toEqual({
      "github-copilot": expect.objectContaining({
        access: "copilot-access",
        enterpriseUrl: "example.ghe.com",
      }),
      deepseek: { type: "api", key: "deepseek-key" },
      openai: expect.objectContaining({ access: "cred_openai_active-access" }),
    });
    await expect(readActive({ integrationIds: ["xai"] })).resolves.toBeNull();
  });

  it("caches active logins per sorted id list", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(1_000_000);
    const openai = oauthCredential("openai", "cred_openai");
    bindFakeIntegration([openai, keyCredential("deepseek", "cred_deepseek")]);

    await expect(
      readCachedById({ maxAgeMs: 60_000, integrationIds: ["openai", "deepseek"] }),
    ).resolves.toMatchObject({ openai: { access: "cred_openai-access" } });
    openai.value = { type: "oauth", access: "rotated-access" };

    // Same ids in another order hit the same cache entry.
    await expect(
      readCachedById({ maxAgeMs: 60_000, integrationIds: ["deepseek", "openai"] }),
    ).resolves.toMatchObject({ openai: { access: "cred_openai-access" } });
    // A different id list has its own entry and reads fresh.
    await expect(readCachedById({ maxAgeMs: 60_000, integrationIds: ["openai"] })).resolves.toEqual(
      { openai: { type: "oauth", access: "rotated-access" } },
    );
    // Once time moves on, maxAgeMs 0 re-reads the first entry too.
    vi.setSystemTime(1_000_001);
    await expect(
      readCachedById({ maxAgeMs: 0, integrationIds: ["openai", "deepseek"] }),
    ).resolves.toMatchObject({ openai: { access: "rotated-access" } });
  });

  it("caches active logins per method filter as well as per id list", async () => {
    const integration = bindFakeIntegration([oauthCredential("opencode", "cred_console")]);
    const keyOnly = { maxAgeMs: 60_000, integrationIds: ["opencode"], methods: ["key"] as const };

    await expect(readCachedById(keyOnly)).resolves.toBeNull();
    // Same ids without a filter have their own entry, so the sign-in is read.
    await expect(
      readCachedById({ maxAgeMs: 60_000, integrationIds: ["opencode"] }),
    ).resolves.toMatchObject({ opencode: { access: "cred_console-access" } });
    // The key-only entry stays cached and empty.
    await expect(readCachedById(keyOnly)).resolves.toBeNull();
    expect(resolvedIds(integration)).toEqual(["cred_console"]);
  });

  it("drops cached logins when OpenCode reports a credential change", async () => {
    const openai = oauthCredential("openai", "cred_openai");
    bindFakeIntegration([openai]);

    await readCachedById({ maxAgeMs: 60_000, integrationIds: ["openai"] });
    openai.value = { type: "oauth", access: "switched-access" };
    notifyCredentialsChanged();

    await expect(readCachedById({ maxAgeMs: 60_000, integrationIds: ["openai"] })).resolves.toEqual(
      { openai: { type: "oauth", access: "switched-access" } },
    );
  });

  it("does not cache a read that was in flight when the logins changed", async () => {
    const openaiRow = (access: string) => ({
      id: "cred_openai",
      integrationId: "openai",
      label: "default",
      active: true,
      value: { type: "oauth", access },
    });
    let releaseOldRead!: (rows: ReturnType<typeof openaiRow>[]) => void;
    let rows = new Promise<ReturnType<typeof openaiRow>[]>((resolve) => {
      releaseOldRead = resolve;
    });
    unbinds.push(bindCredentialSource({ kind: "opencode-integration-api", readRows: () => rows }));

    const oldRead = readCachedById({ maxAgeMs: 60_000, integrationIds: ["openai"] });
    notifyCredentialsChanged();
    releaseOldRead([openaiRow("old-access")]);
    await expect(oldRead).resolves.toEqual({ openai: { type: "oauth", access: "old-access" } });
    rows = Promise.resolve([openaiRow("new-access")]);

    await expect(readCachedById({ maxAgeMs: 60_000, integrationIds: ["openai"] })).resolves.toEqual(
      { openai: { type: "oauth", access: "new-access" } },
    );
  });

  it("shares one in-flight read per id list", async () => {
    bindFakeIntegration([
      keyCredential("deepseek", "cred_deepseek", { value: { type: "key", key: "deepseek-key" } }),
    ]);

    const [first, second] = await Promise.all([
      readActiveCredentialRowsCached({ maxAgeMs: 0, integrationIds: ["deepseek"] }),
      readActiveCredentialRowsCached({ maxAgeMs: 0, integrationIds: ["deepseek"] }),
    ]);
    expect(byId(first)).toEqual({ deepseek: { type: "api", key: "deepseek-key" } });
    expect(second).toBe(first);
  });

  it("keeps the first row of each integration id, in order", () => {
    const row = (id: string, integrationId: string): CredentialRow => ({
      id,
      integrationId,
      label: "",
      active: false,
      value: { type: "api", key: id },
    });
    expect(
      activeCredentialRows([row("a1", "openai"), row("b1", "deepseek"), row("a2", "openai")]).map(
        (active) => active.id,
      ),
    ).toEqual(["a1", "b1"]);
  });
});

describe("readOAuthLogin", () => {
  const row = (value: Record<string, unknown>, resolveError?: string): CredentialRow => ({
    id: "login",
    integrationId: "openai",
    label: "",
    active: true,
    value,
    ...(resolveError ? { resolveError } : {}),
  });

  it.each([
    ["a key login", row({ type: "api", key: "k" }), null],
    [
      "a login OpenCode could not return",
      row({ type: "oauth" }, "refresh_failed: HTTP 400"),
      { state: "failed", error: "refresh_failed: HTTP 400" },
    ],
    [
      "trimmed tokens, the expiry and every stored field",
      row({ type: "oauth", access: " a ", refresh: " r ", expires: 5, accountId: "acct" }),
      {
        state: "signed-in",
        accessToken: "a",
        refreshToken: "r",
        expiresAt: 5,
        fields: { type: "oauth", access: " a ", refresh: " r ", expires: 5, accountId: "acct" },
      },
    ],
    [
      "no blank or non-text token and no non-finite expiry",
      row({ type: "oauth", access: "  ", refresh: 7, expires: Number.NaN }),
      {
        state: "signed-in",
        fields: { type: "oauth", access: "  ", refresh: 7, expires: Number.NaN },
      },
    ],
  ])("reads %s", (_name, login, expected) => {
    expect(readOAuthLogin(login)).toEqual(expected);
  });

  it("returns null for an OAuth row whose integration is unregistered while keeping registered or unknown rows", () => {
    expect(
      readOAuthLogin({ ...row({ type: "oauth", access: "a" }), registered: false }),
    ).toBeNull();
    expect(readOAuthLogin({ ...row({ type: "oauth", access: "a" }), registered: true })).toEqual({
      state: "signed-in",
      accessToken: "a",
      fields: { type: "oauth", access: "a" },
    });
    expect(readOAuthLogin(row({ type: "oauth", access: "a" }))).toEqual({
      state: "signed-in",
      accessToken: "a",
      fields: { type: "oauth", access: "a" },
    });
  });
});

describe("selectConnectionCredentialRows", () => {
  const row = (id: string, integrationId: string, key: string) => ({
    id,
    integrationId,
    label: "default",
    active: false,
    value: { type: "key", key } as Record<string, unknown>,
  });
  const failed = (id: string) => ({
    ...row(id, "opencode-go", ""),
    value: { type: "api" },
    resolveError: "refresh_failed: HTTP 500",
  });

  it.each([
    {
      name: "prefers native rows over alias rows holding the same credential",
      rows: [
        row("alias", "opencode", "workspace-key"),
        row("native", "opencode-go", "workspace-key"),
      ],
      expected: ["native"],
    },
    {
      name: "falls back to alias rows when no native row exists",
      rows: [row("alias", "opencode", "workspace-key")],
      expected: ["alias"],
    },
    {
      name: "collapses alias rows into native rows with the same credential value",
      rows: [
        row("go-1", "opencode-go", "workspace-key"),
        row("zen", "opencode", "workspace-key"),
        row("go-2", "opencode-go", "other-key"),
      ],
      expected: ["go-1", "go-2"],
    },
    {
      name: "collapses exact duplicates within the primary integration",
      rows: [
        row("first", "opencode-go", "workspace-key"),
        row("second", "opencode-go", "workspace-key"),
      ],
      expected: ["first"],
    },
    {
      name: "treats property order in stored credential values as insignificant",
      rows: [
        row("first", "opencode-go", "workspace-key"),
        { ...row("second", "opencode-go", ""), value: { key: "workspace-key", type: "key" } },
      ],
      expected: ["first"],
    },
    {
      name: "keeps distinct credentials as separate connections",
      rows: [
        row("personal", "opencode-go", "personal-key"),
        row("work", "opencode-go", "work-key"),
      ],
      expected: ["personal", "work"],
    },
    {
      name: "keeps two failed logins apart although both hold only { type }",
      rows: [failed("cred_personal"), failed("cred_work"), failed("cred_work")],
      expected: ["cred_personal", "cred_work"],
    },
  ])("$name", ({ rows, expected }) => {
    expect(selectConnectionCredentialRows(rows, "opencode-go").map((row) => row.id)).toEqual(
      expected,
    );
  });
});
