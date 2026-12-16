/**
 * Anthropic Claude: the 5h, weekly, Usage Credits and Fable weekly windows of each Claude login
 * stored in OpenCode, or of the login the Claude CLI or its credentials file holds.
 */

import type { DebugDetail } from "../core/types.js";
import {
  type AnthropicDiagnostics,
  type AnthropicLogin,
  type AnthropicQuotaResult,
  anthropicLoginsIdentity,
  getAnthropicDiagnostics,
  hasAnthropicCredentialsConfigured,
  queryAnthropicQuotaWithOAuth,
  readAnthropicLogins,
  withClaudeConfigDir,
} from "../lib/anthropic.js";
import {
  claudeAgentConfigDirs,
  claudeAgentFolderLabels,
  defaultClaudeConfigDir,
  readEnvClaudeConfigDir,
} from "../lib/claude-agent-config.js";
import { sanitizeDisplayText } from "../lib/display-sanitize.js";
import type { QuotaProvider, QuotaProviderContext } from "../lib/entries.js";
import { isCanonicalProviderAvailable } from "../lib/provider-availability.js";
import { resolveQuotaProviderSessionModelIdentity } from "../lib/quota-providers.js";
import {
  FIVE_HOUR,
  type FetchError,
  failedAccount,
  fetchEachLogin,
  fetchError,
  type ProviderFetchResult,
  type ProviderRow,
  quotaRow,
  WEEKLY,
} from "./contract.js";
import { statusDetailsFromRecord } from "./result-helpers.js";

function quotaRows(quota: AnthropicQuotaResult, method: ProviderRow["method"]): ProviderRow[] {
  const rows: ProviderRow[] = [];
  // A plan without a 5-hour limit (Ultra) or a weekly one (Enterprise) has no such row.
  if (quota.five_hour) {
    rows.push(
      quotaRow({
        ...FIVE_HOUR,
        percentRemaining: quota.five_hour.percentRemaining,
        resetsAt: quota.five_hour.resetTimeIso,
      }),
    );
  }
  if (quota.seven_day) {
    rows.push(
      quotaRow({
        ...WEEKLY,
        percentRemaining: quota.seven_day.percentRemaining,
        resetsAt: quota.seven_day.resetTimeIso,
      }),
    );
  }
  if (quota.extra_usage) {
    rows.push(
      quotaRow({
        key: "extra_usage",
        label: "Extra usage",
        window: "month",
        percentRemaining: quota.extra_usage.percentRemaining,
      }),
    );
  }
  if (quota.fable_weekly) {
    rows.push(
      quotaRow({
        key: "weekly_fable",
        label: "Fable",
        window: "week",
        percentRemaining: quota.fable_weekly.percentRemaining,
        resetsAt: quota.fable_weekly.resetTimeIso,
      }),
    );
  }
  return rows.map((row) => ({ ...row, method }));
}

const LOGIN_HINT = "Run `opencode auth login anthropic`.";

/** One OpenCode login's rows: one usage request for a usable token, else why it has none. */
async function fetchOpenCodeLogin(
  auth: AnthropicLogin["auth"],
  requestTimeoutMs: number | undefined,
): Promise<{ rows: ProviderRow[]; errors: FetchError[]; rejected?: true }> {
  if (auth.state === "failed") {
    return {
      rows: [],
      errors: [{ message: `Anthropic sign-in could not be read: ${auth.error}. ${LOGIN_HINT}` }],
    };
  }
  if (auth.state === "expired") {
    return { rows: [], errors: [{ message: `Anthropic sign-in expired. ${LOGIN_HINT}` }] };
  }
  const result = await queryAnthropicQuotaWithOAuth(auth.accessToken, requestTimeoutMs);
  if (!result.success) {
    return {
      rows: [],
      errors: [fetchError(result.error, result.facts)],
      ...(result.rejected ? { rejected: true } : {}),
    };
  }
  return { rows: quotaRows(result, "remote_api"), errors: [] };
}

/** The Claude CLI's details for /quota_status. */
function cliStatusDetails(diagnostics: AnthropicDiagnostics) {
  return statusDetailsFromRecord({
    cli_installed: diagnostics.installed ? "true" : "false",
    cli_version: diagnostics.version ?? "(none)",
    binary_path: diagnostics.binaryPath ?? "(none)",
    auth_status: diagnostics.authStatus,
    quota_supported: diagnostics.quotaSupported ? "true" : "false",
    quota_source: diagnostics.quotaSource === "none" ? "(none)" : diagnostics.quotaSource,
    oauth_credential_source: diagnostics.oauthCredentialSource ?? "(none)",
    checked_commands: diagnostics.checkedCommands.join(" | ") || "(none)",
  });
}

/** The Claude CLI's diagnostics, or the status details and error of a probe that threw. */
async function probeClaudeCli(options: {
  binaryPath?: string;
  requestTimeoutMs?: number;
}): Promise<AnthropicDiagnostics | { failure: string; debug: DebugDetail[] }> {
  try {
    return await getAnthropicDiagnostics(options);
  } catch (error) {
    const message = sanitizeDisplayText(error instanceof Error ? error.message : String(error));
    return {
      failure: `Claude CLI probe failed: ${message}`,
      debug: statusDetailsFromRecord({ cli_installed: "false" }),
    };
  }
}

/**
 * The Claude CLI's own quota, or the usage endpoint asked with
 * Claude's own credentials. Not set up when the CLI is missing or signed out.
 */
async function fetchFromClaudeCli(options: {
  binaryPath?: string;
  requestTimeoutMs?: number;
}): Promise<ProviderFetchResult> {
  const diagnostics = await probeClaudeCli(options);
  if ("failure" in diagnostics) {
    return {
      attempted: true,
      accounts: [failedAccount("Claude", diagnostics.failure)],
      debug: diagnostics.debug,
    };
  }

  const debug = cliStatusDetails(diagnostics);
  if (diagnostics.quota) {
    const method =
      diagnostics.quotaSource === "claude-auth-status-json" ? "local_cli" : "remote_api";
    return {
      attempted: true,
      accounts: [{ name: "Claude", rows: quotaRows(diagnostics.quota, method), errors: [] }],
      debug,
    };
  }
  const signedIn =
    diagnostics.authStatus === "authenticated" || diagnostics.oauthCredentialSource !== undefined;
  if (signedIn && diagnostics.message) {
    return {
      attempted: true,
      accounts: [failedAccount("Claude", diagnostics.message, diagnostics.facts)],
      debug,
    };
  }
  return { attempted: false, accounts: [], debug };
}

async function safeClaudeAgentConfigDirs(directory: string): Promise<Array<string | undefined>> {
  try {
    return await claudeAgentConfigDirs(directory);
  } catch {
    return [undefined];
  }
}

/** Consolidates per-folder CLI debug details into one set of unique keys for /quota_status. */
function mergeFolderDebugDetails(
  detailsLists: ReadonlyArray<readonly DebugDetail[]>,
): DebugDetail[] {
  const byKey = new Map<string, string[]>();
  for (const list of detailsLists) {
    for (const item of list) {
      const existing = byKey.get(item.key);
      if (existing) existing.push(item.value);
      else byKey.set(item.key, [item.value]);
    }
  }
  const firstMeaningful = (key: string): string | undefined => {
    const values = byKey.get(key);
    if (!values || values.length === 0) return undefined;
    return values.find((value) => value !== "(none)") ?? values[0];
  };
  const anyTrue = (key: string): string | undefined => {
    const values = byKey.get(key);
    if (!values || values.length === 0) return undefined;
    return values.includes("true") ? "true" : "false";
  };
  const mergedAuthStatus = (): string | undefined => {
    const values = byKey.get("auth_status");
    if (!values || values.length === 0) return undefined;
    if (values.includes("authenticated")) return "authenticated";
    if (values.includes("unauthenticated")) return "unauthenticated";
    return values[0];
  };
  const mergedCheckedCommands = (): string | undefined => {
    const values = byKey.get("checked_commands");
    if (!values || values.length === 0) return undefined;
    const commands = [
      ...new Set(
        values
          .flatMap((value) => (value === "(none)" ? [] : value.split(" | ")))
          .map((command) => command.trim())
          .filter(Boolean),
      ),
    ];
    return commands.join(" | ") || "(none)";
  };

  return statusDetailsFromRecord({
    cli_installed: anyTrue("cli_installed"),
    cli_version: firstMeaningful("cli_version"),
    binary_path: firstMeaningful("binary_path"),
    auth_status: mergedAuthStatus(),
    quota_supported: anyTrue("quota_supported"),
    quota_source: firstMeaningful("quota_source"),
    oauth_credential_source: firstMeaningful("oauth_credential_source"),
    checked_commands: mergedCheckedCommands(),
  });
}

/** One account per Claude Agent config folder, named cleanly when there are several. */
async function fetchFromClaudeAgentFolders(
  ctx: QuotaProviderContext,
  options: { binaryPath?: string; requestTimeoutMs?: number },
): Promise<ProviderFetchResult> {
  const dirs = await safeClaudeAgentConfigDirs(ctx.locationDirectory);
  if (dirs.length === 1) {
    return await withClaudeConfigDir(dirs[0], () => fetchFromClaudeCli(options));
  }

  const labels = claudeAgentFolderLabels(dirs);
  const results = await Promise.all(
    dirs.map(async (dir, index) => ({
      label: labels[index] ?? "default",
      login: JSON.stringify([
        "claude-agent",
        dir ?? readEnvClaudeConfigDir() ?? defaultClaudeConfigDir(),
      ]),
      result: await withClaudeConfigDir(dir, () => fetchFromClaudeCli(options)),
    })),
  );
  return {
    attempted: results.some(({ result }) => result.attempted),
    accounts: results.flatMap(({ label, login, result }) =>
      result.accounts.map((account) => ({
        ...account,
        name: `Claude ${label}`,
        accountLabel: label,
        login,
      })),
    ),
    debug: mergeFolderDebugDetails(results.map(({ result }) => result.debug)),
  };
}

/**
 * The OpenCode providers that run Claude Code, so their quota is Claude Code's login:
 * openchamber's `claude-code` and OpenCode's own Claude Agent provider, `claude-agent`.
 */
const CLAUDE_CODE_RUNTIME_IDS = ["claude-code", "claude-agent"];

/** Only Claude Agent reads per-model folders. Openchamber inherits Claude Code's environment. */
async function anthropicRuntime(
  ctx: QuotaProviderContext,
): Promise<"claude-agent" | "claude-code" | "anthropic"> {
  const currentProviderId = (
    ctx.config.currentProviderID ??
    resolveQuotaProviderSessionModelIdentity({ currentModel: ctx.config.currentModel ?? "" })
      ?.providerId
  )
    ?.trim()
    .toLowerCase();
  if (
    currentProviderId === "claude-agent" ||
    currentProviderId === "claude-code" ||
    currentProviderId === "anthropic"
  ) {
    return currentProviderId;
  }
  try {
    const runtimeIds = await ctx.resolveRuntimeProviderIds();
    if (runtimeIds.has("anthropic")) return "anthropic";
    if (runtimeIds.has("claude-agent")) return "claude-agent";
    if (runtimeIds.has("claude-code")) return "claude-code";
  } catch {
    // Fall back to the stored OpenCode logins.
  }
  return "anthropic";
}

export const anthropicProvider: QuotaProvider = {
  id: "anthropic",
  // The usage endpoint rate-limits quota checks separately from model requests.
  minIntervalMs: 300_000,
  cachePolicy: {
    kind: "resolved-auth",
    async resolveScope(ctx) {
      const runtime = await anthropicRuntime(ctx);
      const dirs =
        runtime === "claude-agent"
          ? await safeClaudeAgentConfigDirs(ctx.locationDirectory)
          : [undefined];
      const inherited = readEnvClaudeConfigDir() ?? defaultClaudeConfigDir();
      return JSON.stringify([runtime, dirs.map((dir) => (dir ?? inherited).normalize("NFC"))]);
    },
    async resolveIdentity(ctx) {
      const runtime = await anthropicRuntime(ctx);
      const logins = runtime === "anthropic" ? await readAnthropicLogins() : [];
      const configDirs =
        runtime === "claude-agent"
          ? await safeClaudeAgentConfigDirs(ctx.locationDirectory)
          : [undefined];
      return anthropicLoginsIdentity(logins, {
        binaryPath: ctx.config.anthropicBinaryPath,
        configDirs,
      });
    },
  },

  async isAvailable(ctx: QuotaProviderContext): Promise<boolean> {
    const providerAvailable = await isCanonicalProviderAvailable({
      ctx,
      providerId: "anthropic",
      fallbackOnError: false,
    });
    if (!providerAvailable) return false;

    const runtime = await anthropicRuntime(ctx);
    const configDirs =
      runtime === "claude-agent"
        ? await safeClaudeAgentConfigDirs(ctx.locationDirectory)
        : undefined;

    return await hasAnthropicCredentialsConfigured({
      binaryPath: ctx.config?.anthropicBinaryPath,
      useClaudeCodeCredentials: runtime !== "anthropic",
      configDirs,
    });
  },

  matchesCurrentModel(model: string): boolean {
    const normalized = model.toLowerCase();
    return ["anthropic", ...CLAUDE_CODE_RUNTIME_IDS].some((id) => normalized.startsWith(`${id}/`));
  },

  async fetch(ctx: QuotaProviderContext): Promise<ProviderFetchResult> {
    const cliOptions = {
      binaryPath: ctx.config?.anthropicBinaryPath,
      requestTimeoutMs: ctx.config?.requestTimeoutMs,
    };
    const runtime = await anthropicRuntime(ctx);
    if (runtime === "claude-agent") return await fetchFromClaudeAgentFolders(ctx, cliOptions);
    if (runtime === "claude-code") return await fetchFromClaudeCli(cliOptions);
    const logins = await readAnthropicLogins();
    if (logins.length === 0) return await fetchFromClaudeCli(cliOptions);

    // Only the OpenCode logins are checked, so the Claude CLI starts only when Anthropic
    // rejects one of them: its details then say whether Claude's own credentials still work.
    let rejected = false;
    const accounts = await fetchEachLogin({
      providerName: "Claude",
      logins,
      async fetchLogin({ auth }) {
        const fetched = await fetchOpenCodeLogin(auth, cliOptions.requestTimeoutMs);
        if (fetched.rejected) rejected = true;
        return fetched;
      },
    });
    if (rejected) {
      const diagnostics = await probeClaudeCli(cliOptions);
      const debug = "failure" in diagnostics ? diagnostics.debug : cliStatusDetails(diagnostics);
      return { attempted: true, accounts, debug };
    }
    const quotaSupported = accounts.some((account) => account.rows.length > 0);
    return {
      attempted: true,
      accounts,
      debug: statusDetailsFromRecord({
        quota_supported: quotaSupported ? "true" : "false",
        quota_source: quotaSupported ? "opencode-auth-oauth-api" : "(none)",
        oauth_credential_source: "opencode-auth",
      }),
    };
  },
};
