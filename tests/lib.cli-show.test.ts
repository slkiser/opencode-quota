import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { PROVIDER_IDS as CONFIG_PROVIDER_IDS } from "../src/settings/schema.js";

import { answer, percentRow } from "./helpers/fake-answers.js";

const { authMocks, mockProviders } = vi.hoisted(() => ({
  authMocks: {
    anthropicConfigured: false,
    kimiGlobalState: "none" as "none" | "configured",
    kimiCnState: "none" as "none" | "configured",
  },
  mockProviders: [] as any[],
}));

vi.mock("../src/lib/anthropic.js", () => ({
  readAnthropicLogins: vi.fn(async () => []),
  hasAnthropicCredentialsConfigured: vi.fn(async () => authMocks.anthropicConfigured),
}));

vi.mock("../src/lib/api-key-resolver.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/lib/api-key-resolver.js")>();
  return {
    ...actual,
    resolveApiKeyLogin: vi.fn(async (spec: unknown) => ({
      state:
        spec === actual.API_KEY_VENDORS["kimi-code-plan-global"]
          ? authMocks.kimiGlobalState
          : spec === actual.API_KEY_VENDORS["kimi-code-plan-cn"]
            ? authMocks.kimiCnState
            : "none",
    })),
  };
});

import { snapshotFilePath } from "../src/core/persist.js";
import { loadProviderSource } from "../src/core/provider-source.js";
import { createQuotaStore } from "../src/core/store.js";
import {
  createCliProviderIdLoader,
  runCliShowCommand,
  runCliStatusCommand,
} from "../src/lib/cli-show.js";
import { agyCompanion } from "../src/lib/google-companion-credentials.js";
import { describePriceList } from "../src/lib/modelsdev-pricing.js";
import { createSqliteCredentialSource } from "../src/lib/opencode-auth-sqlite.js";
import {
  bindCredentialSource,
  clearCredentialRowCacheForTests,
  getCredentialSourceDiagnostics,
  readCredentialRows,
} from "../src/lib/opencode-auth.js";
import { loadSettings } from "../src/settings/index.js";
import { writeCredentialDatabase } from "./helpers/credential-database.js";

/** The Z.ai provider; its check answers with one 75% weekly row. */
function zai() {
  return {
    id: "zai",
    cachePolicy: { kind: "account-neutral" as const },
    isAvailable: vi.fn().mockResolvedValue(true),
    fetch: vi.fn(async () => answer({ name: "Z.ai", rows: [percentRow("weekly", "Weekly", 75)] })),
  };
}

let tempDir: string;
let globalConfigDir: string;
let workspaceDir: string;
let savedConfigDir: string | undefined;

async function run(command: "show" | "status", argv: string[]) {
  const output = { stdout: "", stderr: "" };
  const capture = (name: "stdout" | "stderr") => ({
    write: (chunk: string | Uint8Array) => {
      output[name] += String(chunk);
      return true;
    },
  });
  const runCommand = command === "show" ? runCliShowCommand : runCliStatusCommand;
  const code = await runCommand({
    argv,
    cwd: workspaceDir,
    stdout: capture("stdout"),
    stderr: capture("stderr"),
    providers: () => mockProviders,
  });
  return { code, ...output };
}

function writeSettings(settings: Record<string, unknown>): void {
  mkdirSync(join(globalConfigDir, "opencode-quota"), { recursive: true });
  writeFileSync(
    join(globalConfigDir, "opencode-quota", "settings.jsonc"),
    JSON.stringify(settings),
    "utf8",
  );
}

beforeEach(() => {
  agyCompanion.clearCacheForTests();
  authMocks.anthropicConfigured = false;
  authMocks.kimiGlobalState = "none";
  authMocks.kimiCnState = "none";
  savedConfigDir = process.env.OPENCODE_CONFIG_DIR;
  delete process.env.OPENCODE_CONFIG_DIR;
  tempDir = mkdtempSync(join(tmpdir(), "opencode-quota-cli-"));
  globalConfigDir = join(tempDir, "global-config", "opencode");
  workspaceDir = join(tempDir, "workspace");
  mkdirSync(globalConfigDir, { recursive: true });
  mkdirSync(workspaceDir, { recursive: true });
  // OpenCode's folders by its own rules: `$XDG_<KIND>_HOME/opencode`.
  vi.stubEnv("XDG_CONFIG_HOME", join(tempDir, "global-config"));
  vi.stubEnv("XDG_DATA_HOME", join(tempDir, "data"));
  vi.stubEnv("XDG_CACHE_HOME", join(tempDir, "cache"));
  vi.stubEnv("XDG_STATE_HOME", join(tempDir, "state"));
  vi.stubEnv("OPENCODE_DB", join(tempDir, "opencode.db"));
  mockProviders.length = 0;
  writeSettings({
    providers: { off: CONFIG_PROVIDER_IDS.filter((id) => !["zai"].includes(id)) },
  });
});

afterEach(() => {
  if (savedConfigDir !== undefined) process.env.OPENCODE_CONFIG_DIR = savedConfigDir;
  else delete process.env.OPENCODE_CONFIG_DIR;
  mockProviders.length = 0;
  agyCompanion.clearCacheForTests();
  clearCredentialRowCacheForTests();
  rmSync(tempDir, { recursive: true, force: true });
});

describe("createCliProviderIdLoader", () => {
  it("synthesizes offline Kimi runtime ids independently by region", async () => {
    writeFileSync(join(workspaceDir, "opencode.json"), "{}", "utf8");

    const ids = () =>
      createCliProviderIdLoader({ directory: workspaceDir, anthropicBinaryPath: "claude" })();
    expect(await ids()).toEqual([]);

    authMocks.anthropicConfigured = true;
    authMocks.kimiCnState = "configured";
    expect(await ids()).toEqual(["anthropic", "kimi-code-plan-cn"]);

    authMocks.kimiGlobalState = "configured";
    expect(await ids()).toEqual(["anthropic", "kimi-code-plan-global", "kimi-code-plan-cn"]);
  });

  it("lists OpenCode Go for a Console sign-in, leaving the plan to Go's Console check", async () => {
    writeCredentialDatabase(join(tempDir, "opencode.db"), [
      { id: "console", integrationId: "opencode", active: 1, updated: 1, value: { type: "oauth" } },
    ]);
    const unbind = bindCredentialSource(createSqliteCredentialSource());
    try {
      const listProviderIds = createCliProviderIdLoader({
        directory: workspaceDir,
        anthropicBinaryPath: "claude",
      });
      await expect(listProviderIds()).resolves.toEqual(["opencode-go"]);
    } finally {
      unbind();
    }
  });

  it("lists the providers of every OpenCode config file that counts for its folder", async () => {
    vi.stubEnv("HOME", tempDir);
    // The global opencode.json counts next to an opencode.jsonc.
    writeFileSync(join(globalConfigDir, "opencode.json"), '{ "provider": { "deepseek": {} } }');
    writeFileSync(join(globalConfigDir, "opencode.jsonc"), '{ "theme": "dark" }');
    // So do a parent folder's file and the folder's own .opencode folder.
    writeFileSync(join(tempDir, "opencode.json"), '{ "provider": { "openai": {}, }, }');
    mkdirSync(join(workspaceDir, ".opencode"));
    writeFileSync(
      join(workspaceDir, ".opencode", "opencode.jsonc"),
      '{\n  // dot folder\n  "provider": { "zai": {} },\n}\n',
    );

    const listProviderIds = createCliProviderIdLoader({
      directory: workspaceDir,
      anthropicBinaryPath: "claude",
    });

    await expect(listProviderIds()).resolves.toEqual(["deepseek", "openai", "zai"]);
  });

  it("keeps configured claude-agent unshadowed by synthetic anthropic in offline CLI discovery", async () => {
    authMocks.anthropicConfigured = true;
    writeFileSync(
      join(workspaceDir, "opencode.jsonc"),
      JSON.stringify({
        providers: { "claude-agent": { settings: { configDir: join(tempDir, ".claude-work") } } },
      }),
    );

    const listProviderIds = createCliProviderIdLoader({
      directory: workspaceDir,
      anthropicBinaryPath: "claude",
    });

    await expect(listProviderIds()).resolves.toEqual(["claude-agent"]);
  });

  it("discovers google-agy-acp from the opencode-agy-auth plugin without a provider block", async () => {
    writeFileSync(
      join(globalConfigDir, "opencode.jsonc"),
      JSON.stringify({ plugins: ["@anthonyhaussman/opencode-agy-auth@latest"] }),
      "utf8",
    );

    const listProviderIds = createCliProviderIdLoader({
      directory: workspaceDir,
      anthropicBinaryPath: "claude",
    });

    await expect(listProviderIds()).resolves.toEqual(["google-agy-acp"]);
  });

  it("discovers google-agy-acp and antigravity-acp from stored external credentials", async () => {
    writeCredentialDatabase(join(tempDir, "opencode.db"), [
      {
        id: "acp-1",
        integrationId: "google-agy-acp",
        active: 1,
        updated: 2,
        value: { type: "external", methodID: "oauth-personal" },
      },
      {
        id: "acp-2",
        integrationId: "antigravity-acp",
        active: 1,
        updated: 1,
        value: { type: "external", methodID: "oauth-personal" },
      },
    ]);
    const unbind = bindCredentialSource(createSqliteCredentialSource());
    try {
      const listProviderIds = createCliProviderIdLoader({
        directory: workspaceDir,
        anthropicBinaryPath: "claude",
      });
      await expect(listProviderIds()).resolves.toEqual(["google-agy-acp", "antigravity-acp"]);
    } finally {
      unbind();
    }
  });

  it("ignores unregistered google-agy-acp credentials during discovery", async () => {
    const unbind = bindCredentialSource({
      kind: "sqlite",
      async readRows({ integrationIds }) {
        return integrationIds.includes("google-agy-acp")
          ? [
              {
                id: "acp",
                integrationId: "google-agy-acp",
                label: "default",
                active: true,
                registered: false,
                value: { type: "external", methodID: "oauth-personal" },
              },
            ]
          : [];
      },
    });
    try {
      const listProviderIds = createCliProviderIdLoader({
        directory: workspaceDir,
        anthropicBinaryPath: "claude",
      });
      await expect(listProviderIds()).resolves.not.toContain("google-agy-acp");
    } finally {
      unbind();
    }
  });

  it("suppresses plugin-inferred google-agy-acp when legacy google-agy OAuth is active", async () => {
    const companionDir = join(
      tempDir,
      "cache",
      "opencode",
      "node_modules",
      "@anthonyhaussman",
      "opencode-agy-auth",
      "src",
    );
    mkdirSync(companionDir, { recursive: true });
    writeFileSync(
      join(companionDir, "constants.ts"),
      'export const AGY_CLIENT_ID = "client-id";\nexport const AGY_CLIENT_SECRET = "client-secret";\n',
      "utf8",
    );
    writeFileSync(
      join(globalConfigDir, "opencode.jsonc"),
      JSON.stringify({ plugins: ["@anthonyhaussman/opencode-agy-auth@1.5.8-alpha.0"] }),
      "utf8",
    );
    writeCredentialDatabase(join(tempDir, "opencode.db"), [
      {
        id: "legacy",
        integrationId: "google-agy",
        active: 1,
        updated: 1,
        value: {
          type: "oauth",
          refresh: "refresh-token|project-1",
          access: "access-token",
          expires: Date.now() + 3_600_000,
        },
      },
    ]);
    const unbind = bindCredentialSource(createSqliteCredentialSource());
    try {
      const listProviderIds = createCliProviderIdLoader({
        directory: workspaceDir,
        anthropicBinaryPath: "claude",
      });
      await expect(listProviderIds()).resolves.toEqual([]);

      // An explicit provider block still keeps google-agy-acp available.
      writeFileSync(
        join(workspaceDir, "opencode.json"),
        JSON.stringify({ provider: { "google-agy-acp": {} } }),
        "utf8",
      );
      await expect(
        createCliProviderIdLoader({ directory: workspaceDir, anthropicBinaryPath: "claude" })(),
      ).resolves.toEqual(["google-agy-acp"]);
    } finally {
      unbind();
    }
  });

  it("still infers google-agy-acp when modern opencode-agy-auth replaces legacy OAuth exports", async () => {
    const companionDir = join(
      tempDir,
      "cache",
      "opencode",
      "node_modules",
      "@anthonyhaussman",
      "opencode-agy-auth",
      "src",
    );
    mkdirSync(companionDir, { recursive: true });
    writeFileSync(join(companionDir, "constants.ts"), "export const ACP_ONLY = true;\n", "utf8");
    writeFileSync(
      join(globalConfigDir, "opencode.jsonc"),
      JSON.stringify({ plugins: ["@anthonyhaussman/opencode-agy-auth@latest"] }),
      "utf8",
    );
    writeCredentialDatabase(join(tempDir, "opencode.db"), [
      {
        id: "stale-legacy",
        integrationId: "google-agy",
        active: 1,
        updated: 1,
        value: {
          type: "oauth",
          refresh: "refresh-token|project-1",
          access: "access-token",
          expires: Date.now() + 3_600_000,
        },
      },
    ]);
    const unbind = bindCredentialSource(createSqliteCredentialSource());
    try {
      const listProviderIds = createCliProviderIdLoader({
        directory: workspaceDir,
        anthropicBinaryPath: "claude",
      });
      await expect(listProviderIds()).resolves.toEqual(["google-agy-acp"]);
    } finally {
      unbind();
    }
  });
});

describe("show and status arguments", () => {
  it.each([
    ["show", ["--provider"], "Missing value for --provider"],
    ["show", ["--json", "--bogus-flag"], "Unknown option: --bogus-flag"],
    ["show", ["--json", "--threshold", "abc"], "--threshold must be a positive finite number"],
    ["show", ["--json", "--threshold", "0"], "--threshold must be a positive finite number"],
    ["show", ["--json", "--threshold"], "Missing value for --threshold"],
    ["show", ["--threshold", "5"], "--threshold requires --json"],
    ["status", ["--provider"], "Missing value for --provider"],
    ["status", ["--bogus"], "Unknown option: --bogus"],
    [
      "status",
      ["--threshold", "50"],
      "--threshold is not supported by status. For threshold exit codes, use: opencode-quota show --json --threshold",
    ],
    ["status", ["--json", "--threshold=10"], "--threshold is not supported by status"],
  ] as const)("%s %j exits 1 with the error and the usage", async (command, argv, error) => {
    const provider = zai();
    mockProviders.push(provider);

    const result = await run(command, [...argv]);

    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain(error);
    expect(result.stderr).toContain(`opencode-quota ${command}`);
    expect(provider.isAvailable).not.toHaveBeenCalled();
  });

  it.each(["show", "status"] as const)(
    "%s rejects an unknown provider before checking any provider",
    async (command) => {
      const provider = zai();
      mockProviders.push(provider);

      const result = await run(command, ["--provider", "not-a-provider"]);

      expect(result).toEqual({ code: 1, stdout: "", stderr: "Unknown provider: not-a-provider\n" });
      expect(provider.isAvailable).not.toHaveBeenCalled();
      expect(provider.fetch).not.toHaveBeenCalled();
    },
  );

  it("prints help without starting a report", async () => {
    const provider = zai();
    mockProviders.push(provider);
    const show = await run("show", ["--help"]);
    expect(show.code).toBe(0);
    expect(show.stderr).toBe("");
    expect(show.stdout).toContain("opencode-quota show");
    expect(show.stdout).not.toContain("OpenCode running");
    expect(show.stdout).not.toMatch(/exit code 3/i);

    const status = await run("status", ["-h"]);
    expect(status.code).toBe(0);
    expect(status.stderr).toBe("");
    expect(status.stdout).toContain("opencode-quota status");
    expect(status.stdout).toContain("Exit codes:");
    expect(provider.isAvailable).not.toHaveBeenCalled();
  });
});

describe.each(["show", "status"] as const)("%s report frame", (command) => {
  it("checks the providers with the price list and refresh age the settings choose", async () => {
    writeSettings({
      providers: {
        off: CONFIG_PROVIDER_IDS.filter((id) => !["zai"].includes(id)),
        pricing: { source: "bundled", autoRefreshDays: 3 },
      },
    });
    const seen: Array<{ source: string; maxAgeMs: number }> = [];
    const provider = zai();
    provider.fetch.mockImplementation(async () => {
      const { selection, health } = await describePriceList();
      seen.push({ source: selection, maxAgeMs: health.maxAgeMs });
      return answer();
    });
    mockProviders.push(provider);

    await run(command, []);

    expect(seen).toEqual([{ source: "bundled", maxAgeMs: 3 * 24 * 60 * 60 * 1000 }]);
  });
});

describe("runCliShowCommand", () => {
  it("reads logins from OpenCode's database, read-only, only while the command runs", async () => {
    const databasePath = join(tempDir, "opencode.db");
    writeCredentialDatabase(databasePath, [
      {
        id: "cred_zai",
        integrationId: "zai",
        active: 1,
        updated: 1,
        value: { type: "key", key: "zai-key" },
      },
    ]);
    const databaseBefore = readFileSync(databasePath);
    let rowsDuringRun: unknown;
    let sourceDuringRun: unknown;
    const provider = zai();
    provider.fetch.mockImplementation(async () => {
      rowsDuringRun = await readCredentialRows(["zai"]);
      sourceDuringRun = getCredentialSourceDiagnostics();
      return answer({ name: "Z.ai", rows: [percentRow("weekly", "Weekly", 75)] });
    });
    mockProviders.push(provider);

    const result = await run("show", []);

    expect(result.code).toBe(0);
    expect(result.stderr).toBe("");
    expect(rowsDuringRun).toEqual([
      {
        id: "cred_zai",
        integrationId: "zai",
        label: "default",
        active: true,
        value: { type: "api", key: "zai-key" },
      },
    ]);
    expect(sourceDuringRun).toMatchObject({ state: "bound", kind: "sqlite" });
    expect(getCredentialSourceDiagnostics().state).toBe("unbound");
    expect(readFileSync(databasePath).equals(databaseBefore)).toBe(true);
  });

  it("normalizes --provider aliases and checks only that provider", async () => {
    const copilotProvider = {
      id: "copilot",
      cachePolicy: { kind: "account-neutral" as const },
      isAvailable: vi.fn().mockResolvedValue(true),
      fetch: vi
        .fn()
        .mockResolvedValue(
          answer({ name: "Copilot", rows: [percentRow("allowance", "Premium requests", 50)] }),
        ),
    };
    const openAiProvider = {
      id: "openai",
      isAvailable: vi.fn().mockResolvedValue(true),
      fetch: vi.fn().mockResolvedValue(answer()),
    };
    mockProviders.push(openAiProvider, copilotProvider);
    writeSettings({
      providers: { off: CONFIG_PROVIDER_IDS.filter((id) => !["openai"].includes(id)) },
    });

    const result = await run("show", ["--provider=github-copilot"]);

    expect(result.code).toBe(0);
    expect(result.stdout).toContain("Copilot");
    expect(copilotProvider.fetch).toHaveBeenCalledOnce();
    expect(openAiProvider.fetch).not.toHaveBeenCalled();
    expect(result.stderr).toBe("");
  });

  it("uses root-level OpenCode provider ids for standalone provider availability", async () => {
    const provider = {
      id: "copilot",
      cachePolicy: { kind: "account-neutral" as const },
      isAvailable: vi.fn(async (ctx: any) => {
        return (await ctx.resolveRuntimeProviderIds()).has("github-copilot");
      }),
      fetch: vi
        .fn()
        .mockResolvedValue(
          answer({ name: "Copilot", rows: [percentRow("allowance", "Premium requests", 88)] }),
        ),
    };
    mockProviders.push(provider);
    writeSettings({});
    writeFileSync(
      join(workspaceDir, "opencode.json"),
      JSON.stringify({ provider: { "github-copilot": {} } }),
      "utf8",
    );

    const result = await run("show", []);

    expect(result.code).toBe(0);
    expect(result.stdout).toContain("Copilot");
    expect(provider.fetch).toHaveBeenCalledOnce();
    expect(result.stderr).toBe("");
  });

  it("--json prints the saved quota as JSON and passes --threshold on", async () => {
    const provider = zai();
    mockProviders.push(provider);

    const json = await run("show", ["--json"]);
    expect(json.code).toBe(0);
    expect(JSON.parse(json.stdout).providers.zai.status).toBe("unavailable");
    // Nothing saved yet, so no provider is ok.
    expect((await run("show", ["--json", "--threshold", "10"])).code).toBe(2);
    expect(provider.fetch).not.toHaveBeenCalled();
  });

  it("--json outputs the quota OpenCode saved last", async () => {
    const provider = zai();
    mockProviders.push(provider);

    // OpenCode's store checks the providers and saves the snapshot.
    const loaded = await loadSettings();
    const store = createQuotaStore({
      source: () =>
        loadProviderSource({
          listProviderIds: async () => [],
          workspaceRoot: workspaceDir,
          locationDirectory: workspaceDir,
          settings: () => loaded,
          providers: () => mockProviders,
        }),
      file: snapshotFilePath(),
    });
    await store.refresh({ reason: "manual" });
    await store.dispose();
    expect(provider.fetch).toHaveBeenCalledOnce();

    const result = await run("show", ["--json"]);

    expect(result.code).toBe(0);
    expect(result.stderr).toBe("");
    const parsed = JSON.parse(result.stdout);
    expect(parsed).toHaveProperty("version", 3);
    expect(parsed).toHaveProperty("exportedAt");
    expect(parsed).toHaveProperty("fromCache", true);
    expect(parsed).toHaveProperty("cacheAgeSeconds");
    expect(parsed.providers.zai.status).toBe("ok");
    expect(parsed.providers.zai.entries[0].name).toBe("Z.ai Weekly");
    expect(parsed.providers.zai.entries[0].percentRemaining).toBe(75);
    expect(parsed.providers.zai.entries[0].renderType).toBe("percent");
    expect(parsed.providers.zai.entries[0]).not.toHaveProperty("unlimited");
    expect(provider.fetch).toHaveBeenCalledTimes(1); // only OpenCode's store asked it
  });
});

describe("runCliStatusCommand", () => {
  it("prints the text report, or JSON with --json", async () => {
    mockProviders.push(zai());

    const text = await run("status", []);
    expect(text.code).toBe(0);
    expect(text.stdout).toMatch(/^# Quota Status/u);

    const json = await run("status", ["--json"]);
    expect(json.code).toBe(0);
    expect(JSON.parse(json.stdout)).toHaveProperty("version", "6");
  });

  it.each([
    [["--provider", "zai"], "zai"],
    [["--provider", "  CLAUDE  "], "anthropic"],
  ])("%j filters the report to %s", async (argv, providerId) => {
    mockProviders.push(zai(), { ...zai(), id: "anthropic" });
    const result = await run("status", argv);

    expect(result.code).toBe(0);
    expect(result.stderr).toBe("");
    expect(result.stdout).toMatch(new RegExp(`\nproviders:\n- ${providerId}: [^\n]+\n\n`, "u"));
  });

  it("--provider --json lists only that provider and still emits JSON", async () => {
    mockProviders.push(zai(), { ...zai(), id: "anthropic" });
    const result = await run("status", ["--json", "--provider", "zai"]);

    expect(result.code).toBe(0);
    const parsed = JSON.parse(result.stdout);
    expect(parsed.providers.map((provider: { id: string }) => provider.id)).toEqual(["zai"]);
    expect(parsed).not.toHaveProperty("providerFilterId");
  });

  it("builds the report with the database login source bound and unbinds it afterwards", async () => {
    let sourceDuringRun: unknown;
    const provider = zai();
    provider.fetch.mockImplementation(async () => {
      sourceDuringRun = getCredentialSourceDiagnostics();
      return answer();
    });
    mockProviders.push(provider);

    const result = await run("status", []);

    expect(result.code).toBe(0);
    expect(sourceDuringRun).toMatchObject({ state: "bound", kind: "sqlite" });
    expect(getCredentialSourceDiagnostics().state).toBe("unbound");
  });

  it("returns non-zero when report building throws", async () => {
    mockProviders.push({
      get id(): string {
        throw new Error("boom");
      },
    });
    const result = await run("status", []);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain("Failed to generate quota status: boom");
    expect(getCredentialSourceDiagnostics().state).toBe("unbound");
  });
});

describe("external quota while OpenCode is closed", () => {
  function publish(id: string, data: unknown) {
    const dir = join(tempDir, "state", "opencode", "opencode-quota", "sources");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, id + ".json"), JSON.stringify(data));
  }
  function balance() {
    return {
      version: 1,
      label: "Junie",
      updatedAt: new Date().toISOString(),
      accounts: [
        {
          id: "one",
          rows: [{ id: "credits", label: "Balance", type: "balance", value: "$12.50 left" }],
        },
      ],
    };
  }

  it("reads live text and user-configured JSON without a saved snapshot, with either id", async () => {
    publish("junie", balance());
    publish("other", balance());
    const text = await run("show", ["--provider", "junie"]);
    expect(text.stdout).toContain("$12.50 left");
    const json = await run("show", ["--json", "--provider", "ext-junie"]);
    expect(Object.keys(JSON.parse(json.stdout).providers)).toEqual(["ext-junie"]);
    expect(JSON.parse(json.stdout).providers["ext-junie"].entries[0]).toMatchObject({
      ownership: "user_configured",
      value: "$12.50 left",
    });
    const status = await run("status", ["--json", "--provider", "junie"]);
    expect(status.code).toBe(0);
    expect(JSON.parse(status.stdout).liveProbes).toEqual([{ id: "ext-junie", ok: true }]);
  });

  it("gives built-in names priority and honors individual and global opt-outs", async () => {
    mockProviders.push(zai());
    publish("zai", balance());
    publish("other", balance());
    expect((await run("show", ["--provider", "zai"])).stdout).not.toContain("Junie");
    writeSettings({ providers: { off: ["ext-zai"] } });
    const { stdout } = await run("show", ["--json"]);
    expect(Object.keys(JSON.parse(stdout).providers)).toEqual(["zai", "ext-other"]);
    writeSettings({ providers: { off: ["external"] } });
    expect((await run("show", [])).stdout).not.toContain("Junie");
    const disabled = await run("status", ["--provider", "ext-zai", "--json"]);
    expect(JSON.parse(disabled.stdout).providers).toMatchObject([
      { id: "ext-zai", enabled: false },
    ]);
  });

  it("reports expired rows without publishing their text", async () => {
    publish("junie", { ...balance(), updatedAt: "2001-01-01T00:00:00Z" });
    const status = await run("status", ["--provider", "ext-junie"]);
    expect(status.stdout).toContain("expired_rows");
    expect(status.stdout).not.toContain("$12.50");
  });

  it("explains malformed sources in status without echoing their contents", async () => {
    publish("broken", { version: 1, label: "secret-value" });
    const status = await run("status", ["--provider", "ext-broken"]);
    expect(status.stdout).toContain("ext-broken");
    expect(status.stdout).toContain("invalid");
    expect(status.stdout).not.toContain("secret-value");
  });
});
