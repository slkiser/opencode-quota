/**
 * Claude through the provider world: logins in a temp `opencode.db`, fake HTTP, and a fake
 * `claude` script (POSIX only) that records each run. Claude's own Keychain and credentials
 * file are never reached: every fake CLI either reports quota or is signed out.
 */

import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import { rowsFromProviderResult } from "../src/core/rows.js";
import { clearAnthropicDiagnosticsCacheForTests } from "../src/lib/anthropic.js";
import { claudeAgentConfigDirs, claudeAgentFolderLabels } from "../src/lib/claude-agent-config.js";
import { createCliProviderIdLoader } from "../src/lib/cli-show.js";
import type { QuotaProviderContext } from "../src/lib/entries.js";
import {
  bindCredentialSource,
  createIntegrationCredentialSource,
} from "../src/lib/opencode-auth.js";
import { createRuntimeProviderIdResolver } from "../src/lib/runtime-provider-ids.js";
import { anthropicProvider } from "../src/providers/anthropic.js";
import fableWeeklyUsage from "./fixtures/anthropic/fable-weekly.sanitized.json";
import monthlyOnlyLimitUsage from "./fixtures/anthropic/monthly-only-limit.sanitized.json";
import noFiveHourUsage from "./fixtures/anthropic/no-five-hour-limit.sanitized.json";
import noWeeklyLimitUsage from "./fixtures/anthropic/no-weekly-limit.sanitized.json";
import type { CredentialDatabaseRow } from "./helpers/credential-database.js";
import { createFakeIntegration } from "./helpers/fake-integration.js";
import {
  fakeHttp,
  fetchRows,
  requestHeader,
  rowSummary,
  useProviderWorld,
} from "./helpers/provider-fetch.js";
import { createProviderAvailabilityContext } from "./helpers/provider-test-harness.js";

const USAGE_URL = "https://api.anthropic.com/api/oauth/usage";
const FIVE_HOUR_RESET = "2026-07-21T14:10:00.268Z";
const WEEKLY_RESET = "2026-07-27T07:00:00.268Z";
const POSIX = process.platform !== "win32";

const world = useProviderWorld();

beforeEach(() => {
  clearAnthropicDiagnosticsCacheForTests();
});

/** A stored Claude OAuth login; `value` fields replace the defaults. */
function claudeLogin(id: string, value: Record<string, unknown> = {}): CredentialDatabaseRow {
  return {
    id,
    integrationId: "anthropic",
    label: id,
    active: null,
    updated: 1,
    value: { type: "oauth", access: `token-${id}`, expires: Date.now() + 3_600_000, ...value },
  };
}

/** A path where no Claude CLI is. */
function missingClaude(): string {
  return join(world.configDir, "no-claude");
}

/** A fake `claude` that prints `authStatus` as its `auth status --json` and logs each run. */
function fakeClaude(authStatus: unknown): { path: string; runs: () => string[] } {
  const log = join(world.configDir, "claude-runs.log");
  world.writeConfigFile(
    "claude",
    [
      "#!/bin/sh",
      `echo "$*" >> '${log}'`,
      'if [ "$1" = "--version" ]; then echo "2.1.0 (Claude Code)"; exit 0; fi',
      "cat <<'JSON'",
      JSON.stringify(authStatus),
      "JSON",
      "",
    ].join("\n"),
  );
  const path = join(world.configDir, "claude");
  chmodSync(path, 0o755);
  return {
    path,
    runs: () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : []),
  };
}

const CLI_QUOTA = {
  authenticated: true,
  quota: {
    five_hour: { used_percentage: 57, resets_at: FIVE_HOUR_RESET },
    seven_day: { used_percentage: 12, resets_at: WEEKLY_RESET },
  },
};

function errorDebug(fetched: { debug: Array<{ key: string; value: string }> }): string[] {
  return fetched.debug.filter((item) => item.key === "error").map((item) => item.value);
}

/** A fake `claude` whose 5h use is 10% for the default folder and 70% under CLAUDE_CONFIG_DIR. */
function fakeClaudePerFolder(): { path: string; runs: () => string[] } {
  const log = join(world.configDir, "claude-folder-runs.log");
  const quota = (used: number) =>
    JSON.stringify({
      authenticated: true,
      quota: {
        five_hour: { used_percentage: used, resets_at: FIVE_HOUR_RESET },
        seven_day: { used_percentage: used, resets_at: WEEKLY_RESET },
      },
    });
  world.writeConfigFile(
    "claude-folders",
    [
      "#!/bin/sh",
      `echo "\${CLAUDE_CONFIG_DIR:-default} $*" >> '${log}'`,
      'if [ "$1" = "--version" ]; then echo "2.1.0 (Claude Code)"; exit 0; fi',
      `if [ -n "$CLAUDE_CONFIG_DIR" ]; then echo '${quota(70)}'; else echo '${quota(10)}'; fi`,
      "",
    ].join("\n"),
  );
  const path = join(world.configDir, "claude-folders");
  chmodSync(path, 0o755);
  return {
    path,
    runs: () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : []),
  };
}

/** Builds a properly typed QuotaProviderContext without casts. */
function claudeContext(options: {
  providerIds?: string[];
  listProviderIds?: () => Promise<string[]>;
  locationDirectory?: string;
  config?: Partial<QuotaProviderContext["config"]>;
}): QuotaProviderContext {
  const listProviderIds =
    options.listProviderIds ?? (async () => options.providerIds ?? ["claude-agent"]);
  const locationDirectory = options.locationDirectory ?? world.root;
  return {
    resolveRuntimeProviderIds: createRuntimeProviderIdResolver(listProviderIds),
    workspaceRoot: locationDirectory,
    locationDirectory,
    config: {
      cursorPlan: "none",
      requestTimeoutMs: 5_000,
      enabledProviders: ["anthropic"],
      ...options.config,
    },
  };
}

/** A fake `claude` that returns per-folder JSON payloads keyed by CLAUDE_CONFIG_DIR (or "default"). */
function fakeClaudeByFolder(responses: Readonly<Record<string, unknown>>): {
  path: string;
  runs: () => string[];
} {
  const log = join(world.configDir, "claude-by-folder-runs.log");
  const mapPath = join(world.configDir, "claude-by-folder.json");
  world.writeConfigFile("claude-by-folder.json", JSON.stringify(responses));
  world.writeConfigFile(
    "claude-by-folder",
    [
      "#!/bin/sh",
      `echo "\${CLAUDE_CONFIG_DIR:-default} $*" >> '${log}'`,
      'if [ "$1" = "--version" ]; then echo "2.1.0 (Claude Code)"; exit 0; fi',
      `node -e 'const m = JSON.parse(require("fs").readFileSync(${JSON.stringify(mapPath)}, "utf8")); const k = process.env.CLAUDE_CONFIG_DIR || "default"; console.log(JSON.stringify(m[k] ?? { authenticated: false }));'`,
      "",
    ].join("\n"),
  );
  const path = join(world.configDir, "claude-by-folder");
  chmodSync(path, 0o755);
  return {
    path,
    runs: () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : []),
  };
}

function configureAgent(settings: Record<string, unknown>, models: Record<string, unknown> = {}) {
  world.writeConfigFile(
    "opencode.jsonc",
    JSON.stringify({ providers: { "claude-agent": { settings, models } } }),
  );
}

async function claudeIdentity(ctx: QuotaProviderContext) {
  const policy = anthropicProvider.cachePolicy;
  if (policy.kind !== "resolved-auth") throw new Error("Expected resolved-auth cache policy");
  return policy.resolveIdentity(ctx, {});
}

describe("Claude Agent folder resolution", () => {
  it("expands OpenCode environment variables before resolving provider and model paths", async () => {
    process.env.AGENT_HOME = "~";
    process.env.AGENT_ROOT = world.root;
    delete process.env.AGENT_MISSING;
    configureAgent(
      { configDir: "{env:AGENT_HOME}/.claude-work" },
      {
        sonnet: { settings: { configDir: ["{env:AGENT_ROOT}/{env:AGENT_MISSING}other"] } },
      },
    );
    expect(await claudeAgentConfigDirs(world.root)).toEqual([
      join(homedir(), ".claude-work"),
      join(world.root, "other"),
    ]);
  });

  it("preserves spaces in paths and resolves every string like OpenCode", async () => {
    const work = join(world.root, "work");
    configureAgent({ configDir: [work, work + " ", " work", " ", ""] });
    expect(await claudeAgentConfigDirs(world.root)).toEqual([
      work,
      work + " ",
      resolve(" work"),
      resolve(" "),
      resolve(""),
    ]);
  });

  it.each([{ clear: null }, { clear: [] }])(
    "includes the inherited environment folder for a model clear $clear",
    async ({ clear }) => {
      process.env.CLAUDE_CONFIG_DIR = join(world.root, "personal");
      const work = join(world.root, "work");
      configureAgent({ configDir: work }, { sonnet: { settings: { configDir: clear } } });
      expect(await claudeAgentConfigDirs(world.root)).toEqual([work, undefined]);
    },
  );

  it("migrates legacy provider and model options and replaces the entire entry with native providers", async () => {
    const work = join(world.root, "work");
    const other = join(world.root, "other");
    const provider = {
      "claude-agent": {
        options: { configDir: work },
        models: { sonnet: { options: { configDir: other } } },
      },
    };
    world.writeConfigFile("opencode.json", JSON.stringify({ provider }));
    expect(await claudeAgentConfigDirs(world.root)).toEqual([work, other]);
    world.writeConfigFile(
      "opencode.json",
      JSON.stringify({ provider, providers: { "claude-agent": {} } }),
    );
    expect(await claudeAgentConfigDirs(world.root)).toEqual([undefined]);
  });

  it("labels the default directory even when explicitly set by the environment", () => {
    for (const dir of [join(homedir(), ".claude"), "~/.claude"]) {
      process.env.CLAUDE_CONFIG_DIR = dir;
      expect(claudeAgentFolderLabels([undefined, "/work"])).toEqual(["default", "work"]);
    }
  });

  it("reserves existing labels before assigning numeric suffixes", () => {
    expect(claudeAgentFolderLabels(["/x", "/X", "/X (2)"])).toEqual(["x", "X (3)", "X (2)"]);
  });
});

describe("anthropic provider with Claude Agent config folders", () => {
  it.runIf(POSIX)(
    "keys CLI quota and opaque folders in order alongside readable credentials",
    async () => {
      const cli = join(world.root, "cli");
      const opaque = join(world.root, "opaque");
      const work = join(world.root, "work");
      const claude = fakeClaudeByFolder({
        [cli]: CLI_QUOTA,
        [opaque]: { authenticated: true },
        [work]: { authenticated: true },
      });
      const ctx = claudeContext({ config: { anthropicBinaryPath: claude.path } });
      mkdirSync(work);
      const credentials = join(work, ".credentials.json");
      writeFileSync(
        credentials,
        JSON.stringify({ claudeAiOauth: { accessToken: "first-secret" } }),
      );
      configureAgent({ configDir: cli });
      const single = await claudeIdentity(ctx);
      expect(single).not.toBeNull();
      configureAgent({ configDir: opaque });
      const opaqueOnly = await claudeIdentity(ctx);
      expect(opaqueOnly).not.toBeNull();
      expect(opaqueOnly).not.toBe(single);
      configureAgent({ configDir: [cli, opaque, work] });
      const mixed = await claudeIdentity(ctx);
      expect(mixed).not.toBeNull();
      expect(mixed).not.toBe(single);
      expect(await claudeIdentity(ctx)).toBe(mixed);
      expect(mixed).not.toContain("first-secret");
      expect(mixed).not.toContain(world.root);
      writeFileSync(
        credentials,
        JSON.stringify({ claudeAiOauth: { accessToken: "second-secret" } }),
      );
      const changed = await claudeIdentity(ctx);
      expect(changed).not.toBeNull();
      expect(changed).not.toBe(mixed);
      configureAgent({ configDir: [opaque, cli, work] });
      expect(await claudeIdentity(ctx)).not.toBe(changed);
    },
  );

  it.each(["claude-agent", "claude-code"])(
    "discovers stored OAuth alongside %s when the CLI is signed out",
    async (runtime) => {
      world.storeLogins([claudeLogin("work")]);
      world.writeConfigFile("opencode.json", JSON.stringify({ providers: { [runtime]: {} } }));
      const listProviderIds = createCliProviderIdLoader({
        directory: world.root,
        anthropicBinaryPath: missingClaude(),
      });
      await expect(listProviderIds()).resolves.toEqual([runtime, "anthropic"]);
      await expect(
        anthropicProvider.isAvailable(
          claudeContext({
            listProviderIds,
            config: { anthropicBinaryPath: missingClaude() },
          }),
        ),
      ).resolves.toBe(true);
    },
  );

  it.runIf(POSIX)(
    "keeps selected claude-code separate from configured claude-agent folders",
    async () => {
      const claude = fakeClaudeByFolder({ default: CLI_QUOTA });
      const ctx = claudeContext({
        providerIds: ["claude-agent", "claude-code"],
        config: { currentModel: "claude-code/opus", anthropicBinaryPath: claude.path },
      });
      const original = await claudeIdentity(ctx);
      configureAgent({ configDir: join(world.root, "work") });
      await expect(anthropicProvider.isAvailable(ctx)).resolves.toBe(true);
      expect(await claudeIdentity(ctx)).toBe(original);
      const result = await anthropicProvider.fetch(ctx);
      expect(result.accounts[0]?.rows[0]?.percentRemaining).toBe(43);
      expect(claude.runs().every((run) => run.startsWith("default "))).toBe(true);
    },
  );

  it.runIf(POSIX)(
    "keeps literal folder names and separate logins through row conversion",
    async () => {
      const labels = ["work", "work [backup]", "work (active)"];
      configureAgent({ configDir: labels.map((name) => join(world.root, name)) });
      const result = await fetchRows(anthropicProvider, {
        currentProviderID: "claude-agent",
        anthropicBinaryPath: fakeClaudePerFolder().path,
      });
      expect(
        result.rows.filter((row) => row.id === "anthropic.five_hour").map((row) => row.account),
      ).toEqual(labels);
      expect(new Set(result.rowLogins).size).toBe(labels.length);
    },
  );

  it.runIf(POSIX)(
    "keeps long Unicode account labels unique through expansion, suffixes and row validation",
    async () => {
      const long = "🌐".repeat(81);
      const dirs = [long, long + "a", long + "b", long + "/work", long + "/WORK"];
      configureAgent({ configDir: dirs.map((name) => join(world.root, name)) });
      const result = await fetchRows(anthropicProvider, {
        currentProviderID: "claude-agent",
        anthropicBinaryPath: fakeClaudePerFolder().path,
      });
      const labels = result.rows
        .filter((row) => row.id === "anthropic.five_hour")
        .map((row) => row.account ?? "");
      expect(labels).toHaveLength(dirs.length);
      expect(new Set(labels.map((name) => name.toLowerCase())).size).toBe(dirs.length);
      for (const label of labels) {
        expect(Array.from(label).length).toBeLessThanOrEqual(80);
        expect(label).toContain("🌐");
      }
    },
  );

  it.runIf(POSIX)("checks each model's configDir as its own Claude account", async () => {
    const second = join(world.root, ".claude-2");
    world.writeConfigFile(
      "opencode.jsonc",
      JSON.stringify({
        providers: {
          "claude-agent": {
            models: { "sonnet-2": { modelID: "sonnet", settings: { configDir: second } } },
          },
        },
      }),
    );
    const claude = fakeClaudePerFolder();

    const fetched = await fetchRows(anthropicProvider, {
      anthropicBinaryPath: claude.path,
      currentProviderID: "claude-agent",
    });

    const fiveHour = fetched.rows.filter((row) => row.id === "anthropic.five_hour");
    expect(fiveHour.map((row) => [row.account, row.percentRemaining])).toEqual([
      ["default", 90],
      ["claude-2", 30],
    ]);
    expect(claude.runs().some((run) => run.startsWith(`${second} auth status`))).toBe(true);
    expect(claude.runs().some((run) => run.startsWith("default auth status"))).toBe(true);
    // Debug metadata must not repeat colliding keys across folders.
    const debugKeys = fetched.debug.map((detail) => detail.key);
    expect(new Set(debugKeys).size).toBe(debugKeys.length);
  });

  it.runIf(POSIX)("keeps one unnamed account when no configDir is set", async () => {
    world.writeConfigFile("opencode.jsonc", JSON.stringify({ providers: { "claude-agent": {} } }));
    const claude = fakeClaudePerFolder();

    const fetched = await fetchRows(anthropicProvider, {
      anthropicBinaryPath: claude.path,
      currentProviderID: "claude-agent",
    });

    expect(fetched.rows.filter((row) => row.id === "anthropic.five_hour")).toHaveLength(1);
    expect(fetched.rows[0]?.account).toBeUndefined();
    expect(claude.runs().every((run) => run.startsWith("default "))).toBe(true);
  });

  it.runIf(POSIX)(
    "detects availability and CLI discovery when only a configured configDir is logged in",
    async () => {
      const workDir = join(world.root, ".claude-work");
      world.writeConfigFile(
        "opencode.jsonc",
        JSON.stringify({
          providers: {
            "claude-agent": {
              settings: { configDir: workDir },
            },
          },
        }),
      );
      const claude = fakeClaudeByFolder({
        default: { authenticated: false },
        [workDir]: CLI_QUOTA,
      });

      const ctx = claudeContext({
        providerIds: ["claude-agent"],
        config: { anthropicBinaryPath: claude.path },
      });
      await expect(anthropicProvider.isAvailable(ctx)).resolves.toBe(true);

      const cliClient = createCliProviderIdLoader({
        directory: world.root,
        anthropicBinaryPath: claude.path,
      });
      const cliCtx = claudeContext({
        listProviderIds: cliClient,
        config: { anthropicBinaryPath: claude.path },
      });
      await expect(anthropicProvider.isAvailable(cliCtx)).resolves.toBe(true);
      const cliFetched = rowsFromProviderResult(
        anthropicProvider.id,
        await anthropicProvider.fetch(cliCtx),
      );
      expect(cliFetched.rows.filter((row) => row.id === "anthropic.five_hour")).toHaveLength(1);
      expect(cliFetched.rows[0]?.percentRemaining).toBe(43);
    },
  );

  it.runIf(POSIX)(
    "invalidates cachePolicy.resolveIdentity when configDirs or folder credentials change",
    async () => {
      const dirA = join(world.root, ".claude-a");
      const dirB = join(world.root, ".claude-b");
      mkdirSync(dirA, { recursive: true });
      mkdirSync(dirB, { recursive: true });
      const writeCreds = (dir: string, token: string) =>
        writeFileSync(
          join(dir, ".credentials.json"),
          JSON.stringify({ claudeAiOauth: { accessToken: token } }),
        );
      writeCreds(dirA, "tok-a-1");
      writeCreds(dirB, "tok-b-1");

      const claude = fakeClaudeByFolder({
        default: { authenticated: false },
        [dirA]: { authenticated: true },
        [dirB]: { authenticated: true },
      });
      const resolveIdentity = () =>
        claudeIdentity(
          claudeContext({
            config: { anthropicBinaryPath: claude.path },
          }),
        );

      world.writeConfigFile(
        "opencode.jsonc",
        JSON.stringify({ providers: { "claude-agent": { settings: { configDir: dirA } } } }),
      );
      const idOnlyA = await resolveIdentity();
      expect(idOnlyA).not.toBeNull();

      // Adding a second configDir changes identity.
      world.writeConfigFile(
        "opencode.jsonc",
        JSON.stringify({
          providers: { "claude-agent": { settings: { configDir: [dirA, dirB] } } },
        }),
      );
      const idAandB = await resolveIdentity();
      expect(idAandB).not.toBeNull();
      expect(idAandB).not.toBe(idOnlyA);

      // Swapping credentials inside a configured folder changes identity.
      writeCreds(dirB, "tok-b-2");
      const idSwappedB = await resolveIdentity();
      expect(idSwappedB).not.toBeNull();
      expect(idSwappedB).not.toBe(idAandB);

      // Switching to a different folder path changes identity even with the same token.
      writeCreds(dirB, "tok-a-1");
      world.writeConfigFile(
        "opencode.jsonc",
        JSON.stringify({ providers: { "claude-agent": { settings: { configDir: dirB } } } }),
      );
      const idOnlyB = await resolveIdentity();
      expect(idOnlyB).not.toBeNull();
      expect(idOnlyB).not.toBe(idOnlyA);
    },
  );

  it.runIf(POSIX)(
    "applies providers over legacy provider, supports configDir arrays, and honors higher-priority overrides and clears",
    async () => {
      const legacyDir = join(world.root, "legacy");
      const nativeDir = join(world.root, "native");
      const modelOldDir = join(world.root, "model-old");
      const modelNewDir = join(world.root, "model-new");
      const projectDir = join(world.root, "project");
      mkdirSync(projectDir, { recursive: true });

      // Same file: native `providers` must override legacy `provider`.
      world.writeConfigFile(
        "opencode.json",
        JSON.stringify({
          provider: {
            "claude-agent": {
              options: { configDir: legacyDir },
              models: { "legacy-only": { options: { configDir: modelOldDir } } },
            },
          },
          providers: {
            "claude-agent": {
              settings: { configDir: [nativeDir] },
              models: { "sonnet-2": { settings: { configDir: modelNewDir } } },
            },
          },
        }),
      );

      const claude = fakeClaudeByFolder({
        default: {
          authenticated: true,
          quota: {
            five_hour: { used_percentage: 5, resets_at: FIVE_HOUR_RESET },
            seven_day: { used_percentage: 5, resets_at: WEEKLY_RESET },
          },
        },
        [legacyDir]: {
          authenticated: true,
          quota: {
            five_hour: { used_percentage: 15, resets_at: FIVE_HOUR_RESET },
            seven_day: { used_percentage: 15, resets_at: WEEKLY_RESET },
          },
        },
        [nativeDir]: {
          authenticated: true,
          quota: {
            five_hour: { used_percentage: 25, resets_at: FIVE_HOUR_RESET },
            seven_day: { used_percentage: 25, resets_at: WEEKLY_RESET },
          },
        },
        [modelOldDir]: {
          authenticated: true,
          quota: {
            five_hour: { used_percentage: 35, resets_at: FIVE_HOUR_RESET },
            seven_day: { used_percentage: 35, resets_at: WEEKLY_RESET },
          },
        },
        [modelNewDir]: {
          authenticated: true,
          quota: {
            five_hour: { used_percentage: 45, resets_at: FIVE_HOUR_RESET },
            seven_day: { used_percentage: 45, resets_at: WEEKLY_RESET },
          },
        },
      });

      const fromGlobal = rowsFromProviderResult(
        anthropicProvider.id,
        await anthropicProvider.fetch(
          claudeContext({
            locationDirectory: projectDir,
            config: { anthropicBinaryPath: claude.path, currentProviderID: "claude-agent" },
          }),
        ),
      );
      expect(
        fromGlobal.rows
          .filter((row) => row.id === "anthropic.five_hour")
          .map((row) => [row.account, row.percentRemaining]),
      ).toEqual([
        ["native", 75],
        ["model-new", 55],
      ]);

      // Higher-priority project config clears provider configDir with null and model configDir with [].
      writeFileSync(
        join(projectDir, "opencode.jsonc"),
        JSON.stringify({
          providers: {
            "claude-agent": {
              settings: { configDir: null },
              models: { "sonnet-2": { settings: { configDir: [] } } },
            },
          },
        }),
      );
      clearAnthropicDiagnosticsCacheForTests();

      const afterClear = rowsFromProviderResult(
        anthropicProvider.id,
        await anthropicProvider.fetch(
          claudeContext({
            locationDirectory: projectDir,
            config: { anthropicBinaryPath: claude.path, currentProviderID: "claude-agent" },
          }),
        ),
      );
      expect(
        afterClear.rows
          .filter((row) => row.id === "anthropic.five_hour")
          .map((row) => [row.account ?? null, row.percentRemaining]),
      ).toEqual([[null, 95]]);
    },
  );

  it.runIf(POSIX)(
    "disambiguates colliding folder basenames using parent folders and treats ~/.claude as default",
    async () => {
      const workDotClaude = join(world.root, "work", ".claude");
      const personalDotClaude = join(world.root, "personal", ".claude");
      const defaultDotClaude = join(homedir(), ".claude");
      mkdirSync(dirname(workDotClaude), { recursive: true });
      mkdirSync(dirname(personalDotClaude), { recursive: true });

      world.writeConfigFile(
        "opencode.jsonc",
        JSON.stringify({
          providers: {
            "claude-agent": {
              settings: { configDir: [defaultDotClaude, workDotClaude, personalDotClaude] },
            },
          },
        }),
      );

      const claude = fakeClaudeByFolder({
        default: {
          authenticated: true,
          quota: {
            five_hour: { used_percentage: 10, resets_at: FIVE_HOUR_RESET },
            seven_day: { used_percentage: 10, resets_at: WEEKLY_RESET },
          },
        },
        [workDotClaude]: {
          authenticated: true,
          quota: {
            five_hour: { used_percentage: 40, resets_at: FIVE_HOUR_RESET },
            seven_day: { used_percentage: 40, resets_at: WEEKLY_RESET },
          },
        },
        [personalDotClaude]: {
          authenticated: true,
          quota: {
            five_hour: { used_percentage: 70, resets_at: FIVE_HOUR_RESET },
            seven_day: { used_percentage: 70, resets_at: WEEKLY_RESET },
          },
        },
      });

      const fetched = await fetchRows(anthropicProvider, {
        anthropicBinaryPath: claude.path,
        currentProviderID: "claude-agent",
      });

      expect(
        fetched.rows
          .filter((row) => row.id === "anthropic.five_hour")
          .map((row) => [row.account, row.percentRemaining]),
      ).toEqual([
        ["default", 90],
        ["work/claude", 60],
        ["personal/claude", 30],
      ]);
      // Default ~/.claude must run without CLAUDE_CONFIG_DIR when process.env.CLAUDE_CONFIG_DIR is unset.
      expect(claude.runs().some((run) => run.startsWith("default auth status"))).toBe(true);
      expect(claude.runs().some((run) => run.startsWith(`${defaultDotClaude} `))).toBe(false);
    },
  );
});

describe("anthropic provider", () => {
  it("asks each OpenCode login once and never starts the Claude CLI", async () => {
    world.storeLogins([claudeLogin("work")]);
    const http = fakeHttp(() => ({
      ...fableWeeklyUsage,
      extra_usage: { is_enabled: true, utilization: 37.8 },
    }));

    const fetched = await fetchRows(anthropicProvider, { anthropicBinaryPath: missingClaude() });

    expect(http).toHaveBeenCalledOnce();
    expect(http.mock.calls[0]?.[0]).toBe(USAGE_URL);
    expect(requestHeader(http.mock.calls[0]?.[1], "Authorization")).toBe("Bearer token-work");
    expect(rowSummary(fetched.rows)).toEqual([
      ["anthropic.five_hour", "work", "5h", "five_hour", 58, FIVE_HOUR_RESET],
      ["anthropic.weekly", "work", "Weekly", "week", 72, WEEKLY_RESET],
      ["anthropic.extra_usage", "work", "Extra usage", "month", 62, null],
      ["anthropic.weekly_fable", "work", "Fable", "week", 98, WEEKLY_RESET],
    ]);
    expect(fetched.rows.every((row) => row.method === "remote_api")).toBe(true);
    expect(fetched.debug).toEqual([
      { key: "quota_supported", value: "true" },
      { key: "quota_source", value: "opencode-auth-oauth-api" },
      { key: "oauth_credential_source", value: "opencode-auth" },
    ]);
  });

  it("shows no 5h row for a plan without a 5-hour limit", async () => {
    world.storeLogins([claudeLogin("work")]);
    fakeHttp(() => noFiveHourUsage);

    const fetched = await fetchRows(anthropicProvider, { anthropicBinaryPath: missingClaude() });

    const reset = "2026-11-06T19:59:59.979Z";
    expect(rowSummary(fetched.rows)).toEqual([
      ["anthropic.weekly", "work", "Weekly", "week", 67, reset],
      ["anthropic.weekly_fable", "work", "Fable", "week", 100, reset],
    ]);
    expect(fetched.debug).toContainEqual({ key: "quota_supported", value: "true" });
  });

  it("shows no Weekly row for a plan without a weekly limit", async () => {
    world.storeLogins([claudeLogin("work")]);
    fakeHttp(() => noWeeklyLimitUsage);

    const fetched = await fetchRows(anthropicProvider, { anthropicBinaryPath: missingClaude() });

    expect(rowSummary(fetched.rows)).toEqual([
      ["anthropic.five_hour", "work", "5h", "five_hour", 88, FIVE_HOUR_RESET],
      ["anthropic.extra_usage", "work", "Extra usage", "month", 75, null],
      ["anthropic.weekly_fable", "work", "Fable", "week", 98, WEEKLY_RESET],
    ]);
    expect(fetched.debug).toContainEqual({ key: "quota_supported", value: "true" });
  });

  it("shows the monthly row for a plan with no 5-hour or weekly limit", async () => {
    world.storeLogins([claudeLogin("work")]);
    fakeHttp(() => monthlyOnlyLimitUsage);

    const fetched = await fetchRows(anthropicProvider, { anthropicBinaryPath: missingClaude() });

    expect(rowSummary(fetched.rows)).toEqual([
      ["anthropic.extra_usage", "work", "Extra usage", "month", 75, null],
    ]);
    expect(fetched.debug).toContainEqual({ key: "quota_supported", value: "true" });
  });

  it.runIf(POSIX)("leaves an installed Claude CLI alone while a login works", async () => {
    world.storeLogins([claudeLogin("work")]);
    fakeHttp(() => ({ five_hour: { utilization: 10 }, seven_day: { utilization: 20 } }));
    const claude = fakeClaude(CLI_QUOTA);

    const fetched = await fetchRows(anthropicProvider, { anthropicBinaryPath: claude.path });

    expect(fetched.rows).toHaveLength(2);
    expect(claude.runs()).toEqual([]);
  });

  it.runIf(POSIX)("shows the Claude CLI's own windows without an OpenCode login", async () => {
    const http = fakeHttp(() => ({}));
    const claude = fakeClaude(CLI_QUOTA);

    const fetched = await fetchRows(anthropicProvider, { anthropicBinaryPath: claude.path });

    expect(rowSummary(fetched.rows)).toEqual([
      ["anthropic.five_hour", null, "5h", "five_hour", 43, FIVE_HOUR_RESET],
      ["anthropic.weekly", null, "Weekly", "week", 88, WEEKLY_RESET],
    ]);
    expect(fetched.rows.every((row) => row.method === "local_cli")).toBe(true);
    expect(http).not.toHaveBeenCalled();
    expect(claude.runs()).toEqual(["--version", "auth status --json"]);
    expect(fetched.debug).toEqual(
      expect.arrayContaining([
        { key: "cli_installed", value: "true" },
        { key: "cli_version", value: "2.1.0" },
        { key: "binary_path", value: claude.path },
        { key: "quota_source", value: "claude-auth-status-json" },
        { key: "oauth_credential_source", value: "(none)" },
      ]),
    );
  });

  it("is not set up without an OpenCode login or a Claude CLI", async () => {
    const http = fakeHttp(() => ({}));

    const fetched = await fetchRows(anthropicProvider, { anthropicBinaryPath: missingClaude() });

    expect(fetched).toMatchObject({ rows: [], error: { code: "not_configured" } });
    expect(fetched.debug).toContainEqual({ key: "cli_installed", value: "false" });
    expect(http).not.toHaveBeenCalled();
  });

  it("reports a Claude CLI probe that throws as a local tool failure", async () => {
    const fetched = await fetchRows(anthropicProvider, { anthropicBinaryPath: "bad\0claude" });

    expect(fetched.error).toMatchObject({ code: "local_tool", tool: "Claude CLI" });
    expect(fetched.debug[0]).toEqual({ key: "cli_installed", value: "false" });
  });

  it("asks for sign-in again for an expired login, without asking Anthropic", async () => {
    world.storeLogins([claudeLogin("work", { expires: Date.now() - 1 })]);
    const http = fakeHttp(() => ({}));
    const ctx = createProviderAvailabilityContext({
      providerIds: ["anthropic"],
      configOverrides: { anthropicBinaryPath: missingClaude() },
    });

    await expect(anthropicProvider.isAvailable(ctx)).resolves.toBe(true);
    const fetched = await fetchRows(anthropicProvider, { anthropicBinaryPath: missingClaude() });

    expect(fetched).toMatchObject({ rows: [], error: { code: "login_expired" } });
    expect(errorDebug(fetched)).toEqual([
      "[Claude work]: Anthropic sign-in expired. Run `opencode auth login anthropic`.",
    ]);
    expect(http).not.toHaveBeenCalled();
  });

  it("shows each login's rows, and a login OpenCode could not return as its error", async () => {
    const integration = createFakeIntegration([
      {
        integrationId: "anthropic",
        id: "failed-active",
        label: "default",
        registered: true,
        method: "oauth",
        value: { type: "oauth", access: "old" },
        resolveError: "HTTP 500",
      },
      {
        integrationId: "anthropic",
        id: "valid",
        label: "Work",
        registered: true,
        method: "oauth",
        value: { type: "oauth", access: "valid" },
      },
    ]);
    const unbind = bindCredentialSource(createIntegrationCredentialSource(integration as never));
    const http = fakeHttp(() => ({
      five_hour: { utilization: 20 },
      seven_day: { utilization: 30 },
    }));

    try {
      const fetched = await fetchRows(anthropicProvider, { anthropicBinaryPath: missingClaude() });

      expect(rowSummary(fetched.rows)).toEqual([
        ["anthropic.five_hour", "Work", "5h", "five_hour", 80, null],
        ["anthropic.weekly", "Work", "Weekly", "week", 70, null],
      ]);
      expect(fetched.rowLogins).toEqual(["valid", "valid"]);
      expect(fetched.error).toMatchObject({ code: "login_expired" });
      expect(errorDebug(fetched)).toEqual([
        "[Claude] (active): Anthropic sign-in could not be read: refresh_failed: HTTP 500. Run `opencode auth login anthropic`.",
      ]);
      expect(http.mock.calls.map(([, init]) => requestHeader(init, "Authorization"))).toEqual([
        "Bearer valid",
      ]);
    } finally {
      unbind();
    }
  });

  it.runIf(POSIX)(
    "starts the Claude CLI for its details when Anthropic rejects a login",
    async () => {
      world.storeLogins([claudeLogin("work")]);
      const http = fakeHttp(() => new Response("revoked token-work", { status: 401 }));
      const claude = fakeClaude({ authenticated: false });

      const fetched = await fetchRows(anthropicProvider, { anthropicBinaryPath: claude.path });

      expect(fetched).toMatchObject({
        rows: [],
        error: { code: "login_expired", detail: expect.stringContaining("[redacted]") },
      });
      expect(http).toHaveBeenCalledOnce();
      expect(claude.runs()).toEqual(["--version", "auth status --json"]);
      expect(fetched.debug).toEqual(
        expect.arrayContaining([
          { key: "cli_installed", value: "true" },
          { key: "auth_status", value: "unauthenticated" },
          { key: "quota_source", value: "(none)" },
        ]),
      );
    },
  );

  it("reports an empty 503 as a provider error, with its Retry-After", async () => {
    world.storeLogins([claudeLogin("work")]);
    fakeHttp(() => new Response("", { status: 503, headers: { "Retry-After": "60" } }));
    const before = Date.now();

    const fetched = await fetchRows(anthropicProvider, { anthropicBinaryPath: missingClaude() });

    expect(fetched.error).toMatchObject({ code: "provider_error", status: 503 });
    expect(fetched.error?.retryAtMs).toBeGreaterThanOrEqual(before + 60_000);
    expect(errorDebug(fetched)).toEqual(["[Claude work]: Anthropic API returned 503"]);
  });

  it("passes the request timeout to the usage request", async () => {
    world.storeLogins([claudeLogin("work")]);
    fakeHttp(
      (_url, init) =>
        new Promise((_resolve, reject) =>
          init.signal?.addEventListener("abort", () => reject(new Error("aborted"))),
        ),
    );

    const fetched = await fetchRows(anthropicProvider, {
      anthropicBinaryPath: missingClaude(),
      requestTimeoutMs: 20,
    });

    expect(fetched.error).toMatchObject({ code: "timeout" });
  });

  it.each([
    ["anthropic/claude-sonnet-4-6", true],
    ["ANTHROPIC/claude-haiku-4-5", true],
    ["claude-code/claude-opus-5-5", true],
    ["CLAUDE-CODE/claude-sonnet-5-5", true],
    ["claude-agent/opus", true],
    ["openai/gpt-5", false],
    ["copilot/claude-sonnet-4-5", false],
  ])("matches model id %s: %s", (model, expected) => {
    expect(anthropicProvider.matchesCurrentModel?.(model)).toBe(expected);
  });

  it.each([
    [["anthropic"], true, true],
    [["copilot", "anthropic"], true, true],
    [["claude-code"], true, false],
    [["claude-agent"], true, false],
    [["claude"], true, false],
    [["anthropic"], false, false],
  ])(
    "with provider ids %j and a stored login=%s is available=%s",
    async (providerIds, hasLogin, expected) => {
      world.storeLogins(hasLogin ? [claudeLogin("work")] : []);
      const ctx = createProviderAvailabilityContext({
        providerIds,
        configOverrides: { anthropicBinaryPath: missingClaude() },
      });

      await expect(anthropicProvider.isAvailable(ctx)).resolves.toBe(expected);
    },
  );

  it("is not available when provider lookup throws", async () => {
    world.storeLogins([claudeLogin("work")]);
    const ctx = createProviderAvailabilityContext({ providersError: new Error("boom") });

    await expect(anthropicProvider.isAvailable(ctx)).resolves.toBe(false);
  });
});
