/**
 * Anthropic Claude quota probing.
 *
 * OpenCode-backed checks ask each stored Claude login once at Anthropic's OAuth usage endpoint.
 * Claude Code-backed checks, and checks without an OpenCode login, probe the local Claude
 * CLI/runtime for install/auth state; when Claude auth
 * is confirmed but local quota windows are missing, the usage endpoint is asked with Claude's
 * own OAuth credentials (macOS Keychain first, then the local credentials file).
 */

import { AsyncLocalStorage } from "async_hooks";
import { execFile } from "child_process";
import { createHash, randomUUID } from "crypto";
import { existsSync } from "fs";
import { readFile } from "fs/promises";
import { homedir } from "os";
import { join, resolve } from "path";

import type { ErrorFacts } from "../core/errors.js";
import { isDefaultClaudeConfigDir, readEnvClaudeConfigDir } from "./claude-agent-config.js";
import { sanitizeDisplaySnippet, sanitizeDisplayText } from "./display-sanitize.js";
import { failureFacts, requestJson } from "./http.js";
import { asRecord, finiteNumber, nonEmptyString } from "./json-guards.js";
import { type CredentialRow, readCredentialRows, readOAuthLogin } from "./opencode-auth.js";
import {
  composeResolvedAuthIdentities,
  deriveResolvedAuthIdentity,
  loginListIdentity,
  type ResolvedAuthIdentity,
} from "./resolved-auth-identity.js";

const DEFAULT_CLAUDE_BINARY = "claude";
/** How `binaryPath` reads when the default `claude` ran from PATH. */
const CLAUDE_ON_PATH_DISPLAY = "claude (PATH)";
const CLAUDE_COMMAND_TIMEOUT_MS = 3_000;
const ANTHROPIC_DIAGNOSTICS_TTL_MS = 5_000;
const ANTHROPIC_OAUTH_BACKOFF_BASE_MS = 30_000;
const ANTHROPIC_OAUTH_COOLDOWN_MAX_MS = 15 * 60_000;
const ANTHROPIC_OAUTH_COOLDOWN_MAX_ENTRIES = 16;
/** A successful usage reply answers every probe with its token for this long. */
const ANTHROPIC_OAUTH_REUSE_MS = 60_000;
const ANTHROPIC_USAGE_URL = "https://api.anthropic.com/api/oauth/usage";
const ANTHROPIC_BETA_HEADER = "oauth-2025-04-20";
const CLAUDE_CODE_CREDENTIALS_SERVICE = "Claude Code-credentials";
const CLAUDE_NOT_AUTHENTICATED_MESSAGE =
  "Claude is not authenticated. Run `claude auth login` and try again.";
const CLAUDE_NO_LOCAL_QUOTA_MESSAGE =
  "Claude CLI auth detected, but local quota windows were not exposed.";
const CLAUDE_SIGN_IN_EXPIRED_MESSAGE =
  "Claude Code sign-in expired. Send a message with this Claude account to renew it.";
const ANTHROPIC_NO_QUOTA_MESSAGE =
  "Claude CLI auth detected, but quota was unavailable from the local CLI and OAuth credential sources.";

const USED_PERCENT_KEYS = [
  "utilization",
  "used_percentage",
  "usedPercentage",
  "used_percent",
  "usedPercent",
  "percent_used",
  "percentUsed",
];
const NESTED_USAGE_KEYS = [
  "quota",
  "usage",
  "rate_limits",
  "rateLimits",
  "oauth_usage",
  "oauthUsage",
];
const UNSUPPORTED_COMMAND_TEXT = ["unknown command", "unrecognized command", "unexpected argument"];
const UNAUTHENTICATED_TEXT = [
  "not logged in",
  "login required",
  "authentication required",
  "run `claude login`",
  "run `claude auth login`",
  "run claude login",
  "run claude auth login",
];
const COMMAND_MISSING_TEXT = [
  "command not found",
  "not recognized as an internal or external command",
  "no such file or directory",
];

export interface AnthropicQuotaResult {
  success: true;
  /** None on a plan without a 5-hour limit, such as Ultra. */
  five_hour?: { percentRemaining: number; resetTimeIso?: string };
  /** None on a plan without a weekly limit, such as Enterprise. */
  seven_day?: { percentRemaining: number; resetTimeIso?: string };
  extra_usage?: { percentRemaining: number };
  fable_weekly?: { percentRemaining: number; resetTimeIso?: string };
}

interface AnthropicQuotaError {
  success: false;
  error: string;
  facts?: ErrorFacts;
  /** Anthropic rejected the token (HTTP 401 or 403). */
  rejected?: true;
}

type AnthropicAuthStatus = "authenticated" | "unauthenticated" | "unknown";
type AnthropicQuotaSource = "claude-auth-status-json" | "claude-credentials-oauth-api" | "none";

/** What the Claude CLI and Claude's own credentials gave, without OpenCode's logins. */
export interface AnthropicDiagnostics {
  installed: boolean;
  version: string | null;
  authStatus: AnthropicAuthStatus;
  quotaSupported: boolean;
  quotaSource: AnthropicQuotaSource;
  /** Set when Claude's own OAuth token was read for the usage probe. */
  oauthCredentialSource?: "claude-credentials";
  /**
   * The Claude CLI the probe ran: the configured path, `claude (PATH)`, or an
   * install-folder path. Null when no Claude CLI was found.
   */
  binaryPath: string | null;
  checkedCommands: string[];
  message?: string;
  /** The facts of the usage request that failed. */
  facts?: ErrorFacts;
  quota?: AnthropicQuotaResult;
}

interface AnthropicProbeOptions {
  binaryPath?: string;
  requestTimeoutMs?: number;
}

type ClaudeCommandInvocation = {
  file: string;
  args: string[];
  display: string;
  /** Set when `args` holds one cmd.exe command line that must not be quoted a second time. */
  windowsVerbatimArguments?: boolean;
};

type QuotaWindow = { percentRemaining: number; resetTimeIso?: string };

type CommandResult = {
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  spawnErrorCode?: number | string;
  errorMessage?: string;
};

type AnthropicLocalDiagnostics = {
  installed: boolean;
  version: string | null;
  authStatus: AnthropicAuthStatus;
  binaryPath: string | null;
  checkedCommands: string[];
  message?: string;
  localQuota?: AnthropicQuotaResult;
  credentialIdentity?: ResolvedAuthIdentity | null;
  opaqueProbeId?: string;
};

/** A probe's value; `reuseUntilMs` ends its cache entry sooner than the usual few seconds. */
type ProbeResult<T> = { value: T; reuseUntilMs?: number };

type ProbeCacheEntry<T> = { value: T; expiresAtMs: number } | { inFlight: Promise<ProbeResult<T>> };

type ClaudeAccessToken = { accessToken: string; expiresAt?: number };

type AnthropicCredentialsAccess =
  | ({ state: "configured" } & ClaudeAccessToken)
  | { state: "unavailable"; detail: string };

type ClaudeCredentialSourceResult =
  | ({ state: "configured" } & ClaudeAccessToken)
  | { state: "not-found"; location: string }
  | { state: "unavailable"; detail: string };

type AnthropicFallbackQuota =
  | { state: "success"; quota: AnthropicQuotaResult; fetchedAtMs: number }
  | { state: "unavailable"; detail: string; facts?: ErrorFacts; rejected?: true };

type ParsedAuthProbe = {
  authStatus: AnthropicAuthStatus;
  message?: string;
  /** The parsed `auth status --json` output, kept when it confirms auth. */
  jsonPayload?: unknown;
  unsupportedCommand?: boolean;
};

const diagnosticsCache = new Map<string, ProbeCacheEntry<AnthropicDiagnostics>>();
const localDiagnosticsCache = new Map<string, ProbeCacheEntry<AnthropicLocalDiagnostics>>();
interface AnthropicOAuthProbeState {
  cooldowns: Map<string, { failureCount: number; blockedUntilMs: number; retryAtMs?: number }>;
  inFlight: Map<string, Promise<AnthropicFallbackQuota>>;
  recent: Map<string, { quota: AnthropicQuotaResult; checkedAtMs: number }>;
}

// OpenCode loads one copy of the plugin per location in the same process, and Anthropic's usage
// endpoint rate-limits per token, so every copy shares one backoff, request and recent reply.
const ANTHROPIC_OAUTH_PROBE_STATE = Symbol.for("@slkiser/opencode-quota/anthropic-oauth-probe/v1");
const anthropicOAuthProbeState = ((globalThis as Record<symbol, unknown>)[
  ANTHROPIC_OAUTH_PROBE_STATE
] ??= {
  cooldowns: new Map(),
  inFlight: new Map(),
  recent: new Map(),
}) as AnthropicOAuthProbeState;
const anthropicOAuthCooldowns = anthropicOAuthProbeState.cooldowns;
const anthropicOAuthInFlight = anthropicOAuthProbeState.inFlight;
const anthropicOAuthRecent = anthropicOAuthProbeState.recent;

type ResolvedAnthropicOAuth =
  | { state: "none" }
  | { state: "failed"; error: string }
  | { state: "expired"; expiresAt: number }
  | { state: "configured"; accessToken: string; expiresAt?: number };

/** A Claude sign-in's state; `none` for a row that is not an OAuth login or has no token. */
export function resolveAnthropicOAuth(
  row: CredentialRow,
  options: { nowMs?: number } = {},
): ResolvedAnthropicOAuth {
  const login = readOAuthLogin(row);
  if (!login) return { state: "none" };
  if (login.state === "failed") return { state: "failed", error: login.error };

  const { accessToken, expiresAt } = login;
  // An auth plugin (e.g. @cortexkit/opencode-anthropic-auth) stores a fake token and adds the
  // real one to each request itself; Anthropic answers the fake token with a 401 or a 429.
  if (!accessToken || login.fields.commonAuthPlaceholder === true) return { state: "none" };
  if (expiresAt !== undefined && expiresAt <= (options.nowMs ?? Date.now())) {
    return { state: "expired", expiresAt };
  }

  return expiresAt === undefined
    ? { state: "configured", accessToken }
    : { state: "configured", accessToken, expiresAt };
}

export type AnthropicLogin = {
  row: CredentialRow;
  auth: Exclude<ResolvedAnthropicOAuth, { state: "none" }>;
};

/**
 * Every OpenCode Claude sign-in with a token, in OpenCode's order (the one it uses first). A
 * sign-in OpenCode could not return, or whose token expired, stays, so it shows as its own error.
 */
export async function readAnthropicLogins(): Promise<AnthropicLogin[]> {
  return (await readCredentialRows(["anthropic"], { methods: ["oauth"] })).flatMap((row) => {
    if (row.integrationId !== "anthropic" || row.registered === false) return [];
    const auth = resolveAnthropicOAuth(row);
    return auth.state === "none" ? [] : [{ row, auth }];
  });
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function resolveAnthropicBinaryPath(binaryPath?: string): string {
  return binaryPath?.trim() || DEFAULT_CLAUDE_BINARY;
}

/**
 * Usual Claude CLI install locations, tried in order when `anthropicBinaryPath`
 * is not set and `claude` is not on the PATH of the OpenCode service. Windows
 * is skipped: set `anthropicBinaryPath` there.
 */
function claudeInstallFolderCandidates(): string[] {
  if (process.platform === "win32") return [];
  return [
    join(homedir(), ".claude", "local", "claude"),
    join(homedir(), ".local", "bin", "claude"),
    "/opt/homebrew/bin/claude",
    "/usr/local/bin/claude",
  ];
}

function formatCommandDisplayArg(value: string): string {
  const sanitized = sanitizeDisplayText(value);
  return /[\s"]/u.test(sanitized) ? JSON.stringify(sanitized) : sanitized;
}

function quoteWindowsCmdArg(value: string): string {
  const escaped = value.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/g, "$1$1");
  return `"${escaped}"`;
}

export function buildClaudeCommandInvocation(
  binaryPath: string,
  args: string[],
  runtime: { platform?: NodeJS.Platform; comspec?: string } = {},
): ClaudeCommandInvocation {
  const resolvedBinaryPath = resolveAnthropicBinaryPath(binaryPath);
  const display = [resolvedBinaryPath, ...args].map(formatCommandDisplayArg).join(" ");
  // On Windows, PATH lookups and .cmd/.bat shims only run through cmd.exe.
  const needsWindowsShell =
    !/[\\/]/u.test(resolvedBinaryPath) || /\.(?:cmd|bat)$/iu.test(resolvedBinaryPath);

  if ((runtime.platform ?? process.platform) === "win32" && needsWindowsShell) {
    return {
      file: runtime.comspec?.trim() || process.env["ComSpec"]?.trim() || "cmd.exe",
      // `/s` strips the first and last quote of what follows `/c`, so the command needs a pair of its own.
      args: [
        "/d",
        "/s",
        "/c",
        `"${[resolvedBinaryPath, ...args].map(quoteWindowsCmdArg).join(" ")}"`,
      ],
      display,
      // Otherwise Node and Bun quote that one argument again and cmd.exe sees \"claude\".
      windowsVerbatimArguments: true,
    };
  }

  return { file: resolvedBinaryPath, args: [...args], display };
}

function normalizeResetTimeIso(value: unknown): string | undefined {
  const text = nonEmptyString(value);
  if (!text) return undefined;
  const parsed = Date.parse(text);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : undefined;
}

/** A finite number, or a numeric string such as "35". */
function normalizeUsagePercent(value: unknown): number | undefined {
  if (typeof value !== "string") return finiteNumber(value);
  const text = nonEmptyString(value);
  return text === undefined ? undefined : finiteNumber(Number(text));
}

function parseQuotaWindow(window: unknown): QuotaWindow | null {
  const record = asRecord(window);
  if (!record) return null;

  const used = USED_PERCENT_KEYS.map((key) => normalizeUsagePercent(record[key])).find(
    (percent) => percent !== undefined,
  );
  if (used === undefined) return null;

  return {
    percentRemaining: Math.min(100, Math.round(100 - used)),
    resetTimeIso: normalizeResetTimeIso(
      record["resets_at"] ?? record["resetsAt"] ?? record["reset_at"] ?? record["resetAt"],
    ),
  };
}

/**
 * The share of Usage Credits used: `utilization`, or else `used_credits` over `monthly_limit`
 * of the same object, which an Enterprise login gets with a null `utilization`.
 */
function extraUsageUsedPercent(record: Record<string, unknown> | null): number | undefined {
  const utilization = finiteNumber(record?.["utilization"]);
  if (utilization !== undefined) return utilization;
  const usedCredits = finiteNumber(record?.["used_credits"]);
  const monthlyLimit = finiteNumber(record?.["monthly_limit"]);
  if (usedCredits === undefined || monthlyLimit === undefined || monthlyLimit <= 0) {
    return undefined;
  }
  return (usedCredits / monthlyLimit) * 100;
}

function parseExtraUsageQuota(extraUsage: unknown): { percentRemaining: number } | undefined {
  const record = asRecord(extraUsage);
  const used = extraUsageUsedPercent(record);
  if (record?.["is_enabled"] !== true || used === undefined || used < 0 || used > 100) {
    return undefined;
  }
  return { percentRemaining: Math.round(100 - used) };
}

/** The `weekly_scoped` limit for the Fable model in the OAuth usage `limits` list. */
function parseFableWeeklyWindow(limits: unknown): QuotaWindow | undefined {
  if (!Array.isArray(limits)) return undefined;

  for (const value of limits) {
    const limit = asRecord(value);
    const model = asRecord(asRecord(limit?.["scope"])?.["model"]);
    if (!limit || limit["kind"] !== "weekly_scoped" || model?.["display_name"] !== "Fable") {
      continue;
    }

    const window = parseQuotaWindow({
      utilization: limit["percent"],
      resets_at: limit["resets_at"],
    });
    if (window) return window;
  }

  return undefined;
}

/**
 * A usage window under its snake_case or camelCase key: the window, `null` when the plan has no
 * such limit (an explicit `null`), or `undefined` when the key is missing or malformed.
 */
function readWindow(
  candidate: Record<string, unknown>,
  snakeKey: string,
  camelKey: string,
): QuotaWindow | null | undefined {
  if (candidate[snakeKey] === null || candidate[camelKey] === null) return null;
  return parseQuotaWindow(candidate[snakeKey] ?? candidate[camelKey]) ?? undefined;
}

/**
 * The first of the response root and its nested usage objects that has the 5h and 7d windows.
 * A plan without one limit sends it as `null` (Ultra: `five_hour`, Enterprise: `seven_day`) and
 * keeps the other window. A missing or malformed window is still an unknown shape. A response
 * where both windows are null is returned so OAuth can still read monthly-only extra usage.
 */
function findUsageWindows(data: unknown): {
  root: Record<string, unknown>;
  fiveHour?: QuotaWindow;
  sevenDay?: QuotaWindow;
} | null {
  const root = asRecord(data);
  if (!root) return null;

  const candidates = [root, ...NESTED_USAGE_KEYS.map((key) => asRecord(root[key]))];
  let emptyWindows: { root: Record<string, unknown> } | null = null;
  for (const candidate of candidates) {
    if (!candidate) continue;
    const fiveHour = readWindow(candidate, "five_hour", "fiveHour");
    const sevenDay = readWindow(candidate, "seven_day", "sevenDay");
    if (fiveHour === undefined || sevenDay === undefined) continue;
    if (fiveHour === null && sevenDay === null) {
      emptyWindows ??= { root: candidate };
      continue;
    }
    return {
      root: candidate,
      ...(fiveHour ? { fiveHour } : {}),
      ...(sevenDay ? { sevenDay } : {}),
    };
  }

  return emptyWindows;
}

/**
 * Quota from Claude CLI `auth status --json`: only the 5h and 7d windows, and only when both are
 * there. A plan without one of them (Ultra, Enterprise) has Usage Credits or Fable weekly that
 * only the OAuth usage endpoint reads, so that reply is not local quota and the endpoint runs.
 */
function parseUsageResponse(data: unknown): AnthropicQuotaResult | null {
  const windows = findUsageWindows(data);
  if (!windows?.fiveHour || !windows.sevenDay) return null;
  return { success: true, five_hour: windows.fiveHour, seven_day: windows.sevenDay };
}

/** Quota from the OAuth usage endpoint: the 5h and 7d windows, Usage Credits and Fable weekly. */
function parseOAuthUsageResponse(data: unknown): AnthropicQuotaResult | null {
  const windows = findUsageWindows(data);
  if (!windows) return null;

  const extraUsage = parseExtraUsageQuota(windows.root["extra_usage"]);
  const fableWeekly = parseFableWeeklyWindow(windows.root["limits"]);
  if (!windows.fiveHour && !windows.sevenDay && !extraUsage && !fableWeekly) return null;
  return {
    success: true,
    ...(windows.fiveHour ? { five_hour: windows.fiveHour } : {}),
    ...(windows.sevenDay ? { seven_day: windows.sevenDay } : {}),
    ...(extraUsage ? { extra_usage: extraUsage } : {}),
    ...(fableWeekly ? { fable_weekly: fableWeekly } : {}),
  };
}

function buildAnthropicNoQuotaDiagnosticsMessage(detail?: string): string {
  const normalizedDetail = detail?.trim();
  return normalizedDetail
    ? `${ANTHROPIC_NO_QUOTA_MESSAGE} ${normalizedDetail}`
    : ANTHROPIC_NO_QUOTA_MESSAGE;
}

function extractClaudeAccessToken(data: unknown): ClaudeAccessToken | undefined {
  const root = asRecord(data);
  for (const candidate of [asRecord(root?.["claudeAiOauth"]), asRecord(root?.["oauth"]), root]) {
    for (const key of ["accessToken", "access_token", "token"]) {
      const accessToken = nonEmptyString(candidate?.[key]);
      if (!accessToken) continue;
      const expiresAt = candidate?.["expiresAt"];
      return typeof expiresAt === "number" ? { accessToken, expiresAt } : { accessToken };
    }
  }
  return undefined;
}

/** Reads the access token from stored Claude credentials; the Keychain may hold the bare token. */
function parseClaudeCredentials(
  content: string,
  source: { location: string; parseFailureLabel: string; allowPlainText: boolean },
): ClaudeCredentialSourceResult {
  const missing: ClaudeCredentialSourceResult = {
    state: "unavailable",
    detail: `Claude OAuth access token missing in ${source.location}.`,
  };
  const trimmed = content.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) {
    return source.allowPlainText && trimmed
      ? { state: "configured", accessToken: trimmed }
      : missing;
  }

  try {
    const token = extractClaudeAccessToken(JSON.parse(trimmed));
    return token ? { state: "configured", ...token } : missing;
  } catch (error) {
    return {
      state: "unavailable",
      detail: `Could not parse ${source.parseFailureLabel}: ${sanitizeDisplayText(errorText(error))}.`,
    };
  }
}

/**
 * Builds the child-process environment for a scoped Claude config folder:
 * - `string`: deletes any `CLAUDE_CONFIG_DIR` (case-insensitively on Windows) and sets `CLAUDE_CONFIG_DIR`.
 * - `null`: deletes any `CLAUDE_CONFIG_DIR` (case-insensitively on Windows) when scoping to the default folder.
 * - `undefined`: inherits `baseEnv` unchanged (returns `undefined`).
 */
export function buildClaudeSubprocessEnv(
  baseEnv: NodeJS.ProcessEnv,
  scopedConfigDir: string | null | undefined,
  platform: NodeJS.Platform = process.platform,
): NodeJS.ProcessEnv | undefined {
  if (scopedConfigDir === undefined) return undefined;
  const next: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(baseEnv)) {
    if (
      platform === "win32" ? key.toLowerCase() === "claude_config_dir" : key === "CLAUDE_CONFIG_DIR"
    ) {
      continue;
    }
    next[key] = value;
  }
  if (scopedConfigDir !== null) {
    next["CLAUDE_CONFIG_DIR"] = scopedConfigDir;
  }
  return next;
}

async function runCommand(
  file: string,
  args: string[],
  options: { windowsVerbatimArguments?: boolean } = {},
): Promise<CommandResult> {
  const scope = claudeConfigDirScope.getStore();
  // A scoped Claude Agent configDir reaches the Claude CLI the way OpenCode passes it,
  // deduplicating case-variant CLAUDE_CONFIG_DIR keys on Windows.
  const env =
    scope === undefined
      ? undefined
      : buildClaudeSubprocessEnv(process.env, scope.kind === "custom" ? scope.dir : null);
  return await new Promise<CommandResult>((resolvePromise) => {
    execFile(
      file,
      args,
      {
        encoding: "utf8",
        timeout: CLAUDE_COMMAND_TIMEOUT_MS,
        maxBuffer: 1024 * 1024,
        ...(env ? { env } : {}),
        // Without a console of its own (`opencode serve --service`), Windows shows one per child.
        windowsHide: true,
        ...(options.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}),
      },
      (error, stdout, stderr) => {
        if (!error) {
          resolvePromise({ code: 0, stdout, stderr, timedOut: false });
          return;
        }

        const execError = error as Error & { code?: number | string; killed?: boolean };
        resolvePromise({
          code: typeof execError.code === "number" ? execError.code : null,
          stdout,
          stderr,
          timedOut:
            execError.code === "ETIMEDOUT" ||
            execError.killed === true ||
            execError.message.toLowerCase().includes("timed out"),
          spawnErrorCode: execError.code,
          errorMessage: execError.message,
        });
      },
    );
  });
}

async function readClaudeCredentialsFromMacOSKeychain(): Promise<ClaudeCredentialSourceResult | null> {
  if (process.platform !== "darwin") return null;

  const service = claudeKeychainCredentialsService();
  const location = `macOS Keychain service ${service}`;
  const result = await runCommand("security", ["find-generic-password", "-s", service, "-w"]);
  if (result.code !== 0) return { state: "not-found", location };

  return parseClaudeCredentials(result.stdout, {
    location,
    parseFailureLabel: `Claude OAuth credentials from ${location}`,
    allowPlainText: true,
  });
}

type ClaudeConfigDirScope = { kind: "default" } | { kind: "custom"; dir: string };

/**
 * The Claude config folder of one Claude Agent account (`settings.configDir`) while its quota is
 * checked. It wins over CLAUDE_CONFIG_DIR, like OpenCode's per-model setting does.
 */
const claudeConfigDirScope = new AsyncLocalStorage<ClaudeConfigDirScope | undefined>();

function scopedClaudeConfigDir(): string | undefined {
  const scope = claudeConfigDirScope.getStore();
  return scope?.kind === "custom" ? scope.dir : undefined;
}

function normalizeClaudeConfigDirScope(
  configDir: string | undefined,
): ClaudeConfigDirScope | undefined {
  const envDir = readEnvClaudeConfigDir();
  if (configDir === undefined) {
    return envDir === undefined ? { kind: "default" } : undefined;
  }
  const normalized = resolve(configDir).normalize("NFC");
  // Match OpenCode's withoutDefaultFolder(): when CLAUDE_CONFIG_DIR is unset, the default
  // ~/.claude folder is used without setting CLAUDE_CONFIG_DIR so Keychain and CLI stay default.
  if (envDir === undefined && isDefaultClaudeConfigDir(normalized)) {
    return { kind: "default" };
  }
  return { kind: "custom", dir: configDir };
}

/** Runs `read` with Claude's config folder set to `configDir`; undefined keeps the default. */
export function withClaudeConfigDir<T>(
  configDir: string | undefined,
  read: () => Promise<T>,
): Promise<T> {
  return claudeConfigDirScope.run(normalizeClaudeConfigDirScope(configDir), read);
}

/** Claude Code preserves an explicitly empty config directory and normalizes Unicode only. */
function claudeConfigDir(): string {
  return (
    scopedClaudeConfigDir() ??
    readEnvClaudeConfigDir() ??
    join(homedir(), ".claude")
  ).normalize("NFC");
}

function claudeCredentialsPath(): string {
  return join(claudeConfigDir(), ".credentials.json");
}

/** Match Claude Code's storage identity, hashing before path joining can change the value. */
function claudeKeychainCredentialsService(): string {
  const secureStorageConfigDir = process.env.CLAUDE_SECURESTORAGE_CONFIG_DIR;
  // An empty secure-storage override selects the default item even with a custom config dir.
  if (secureStorageConfigDir === "") {
    return CLAUDE_CODE_CREDENTIALS_SERVICE;
  }
  if (
    secureStorageConfigDir === undefined &&
    !readEnvClaudeConfigDir() &&
    scopedClaudeConfigDir() === undefined
  ) {
    return CLAUDE_CODE_CREDENTIALS_SERVICE;
  }

  const directory =
    secureStorageConfigDir === undefined
      ? claudeConfigDir()
      : secureStorageConfigDir.normalize("NFC");
  const suffix = createHash("sha256").update(directory).digest("hex").slice(0, 8);
  return `${CLAUDE_CODE_CREDENTIALS_SERVICE}-${suffix}`;
}

function claudeProbeCacheKey(binaryPath: string): string {
  // Secure storage can switch accounts without changing the config directory or file path.
  return JSON.stringify([binaryPath, claudeCredentialsPath(), claudeKeychainCredentialsService()]);
}

async function readClaudeCredentialsFromFile(): Promise<ClaudeCredentialSourceResult> {
  const credentialsPath = claudeCredentialsPath();
  const location = sanitizeDisplayText(credentialsPath);

  let content: string;
  try {
    content = await readFile(credentialsPath, "utf8");
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code === "ENOENT") {
      return { state: "not-found", location };
    }
    return {
      state: "unavailable",
      detail: `Could not read Claude credentials file: ${sanitizeDisplayText(errorText(error))}`,
    };
  }

  return parseClaudeCredentials(content, {
    location,
    parseFailureLabel: `Claude credentials file ${location}`,
    allowPlainText: false,
  });
}

async function readClaudeOAuthAccessToken(): Promise<AnthropicCredentialsAccess> {
  const notFoundLocations: string[] = [];
  const unavailableDetails: string[] = [];
  for (const readSource of [
    readClaudeCredentialsFromMacOSKeychain,
    readClaudeCredentialsFromFile,
  ]) {
    const result = await readSource();
    if (result?.state === "configured") return result;
    if (result?.state === "unavailable") unavailableDetails.push(result.detail);
    if (result?.state === "not-found") notFoundLocations.push(result.location);
  }

  return {
    state: "unavailable",
    detail:
      unavailableDetails[0] ??
      `Claude OAuth credentials not found in ${notFoundLocations.join(" or ")}.`,
  };
}

/** The local probe pauses at most 15 minutes. The store honors a longer Retry-After. */
function startAnthropicOAuthCooldown(
  tokenFingerprint: string,
  serverRetryAtMs: number | undefined,
) {
  const nowMs = Date.now();
  const failureCount = anthropicOAuthCooldowns.get(tokenFingerprint)?.failureCount ?? 0;
  const backoffMs = Math.min(
    ANTHROPIC_OAUTH_COOLDOWN_MAX_MS,
    ANTHROPIC_OAUTH_BACKOFF_BASE_MS * 2 ** failureCount,
  );
  const retryAtMs = Math.max(nowMs + backoffMs, serverRetryAtMs ?? 0);
  const durationMs = Math.min(ANTHROPIC_OAUTH_COOLDOWN_MAX_MS, retryAtMs - nowMs);
  anthropicOAuthCooldowns.set(tokenFingerprint, {
    failureCount: failureCount + 1,
    blockedUntilMs: nowMs + durationMs,
    retryAtMs,
  });
  return { durationMs, retryAtMs };
}

function getAnthropicOAuthCooldownMessage(remainingMs: number): string {
  const seconds = Math.ceil(Math.min(ANTHROPIC_OAUTH_COOLDOWN_MAX_MS, remainingMs) / 1_000);
  return `Anthropic OAuth usage probe paused after HTTP 429; retry in ${seconds}s.`;
}

/** Keeps a successful reply for reuse, dropping replies too old to reuse. */
function rememberAnthropicOAuthReply(
  tokenFingerprint: string,
  quota: AnthropicQuotaResult,
  fetchedAtMs: number,
): void {
  for (const [fingerprint, entry] of anthropicOAuthRecent) {
    if (fetchedAtMs - entry.checkedAtMs >= ANTHROPIC_OAUTH_REUSE_MS)
      anthropicOAuthRecent.delete(fingerprint);
  }
  anthropicOAuthRecent.set(tokenFingerprint, { quota, checkedAtMs: fetchedAtMs });
}

/** Bounds the cooldown map, evicting the soonest-expiring entries other than this token. */
function retainAnthropicOAuthCooldownForToken(tokenFingerprint: string): void {
  const targetSize = anthropicOAuthCooldowns.has(tokenFingerprint)
    ? ANTHROPIC_OAUTH_COOLDOWN_MAX_ENTRIES
    : ANTHROPIC_OAUTH_COOLDOWN_MAX_ENTRIES - 1;
  const oldestFirst = [...anthropicOAuthCooldowns.entries()].sort(
    ([, left], [, right]) => left.blockedUntilMs - right.blockedUntilMs,
  );
  for (const [fingerprint] of oldestFirst) {
    if (anthropicOAuthCooldowns.size <= targetSize) break;
    if (fingerprint !== tokenFingerprint) anthropicOAuthCooldowns.delete(fingerprint);
  }
}

async function performAnthropicOAuthUsageRequest(
  accessToken: string,
  tokenFingerprint: string,
  requestTimeoutMs?: number,
): Promise<AnthropicFallbackQuota> {
  const reply = await requestJson(ANTHROPIC_USAGE_URL, {
    headers: { Authorization: `Bearer ${accessToken}`, "anthropic-beta": ANTHROPIC_BETA_HEADER },
    secrets: [accessToken],
    timeoutMs: requestTimeoutMs,
  });
  const status = reply.ok ? reply.status : reply.failure.status;
  // Any reply but a 429 ends the backoff; a 429 starts or extends it, even when its body stalls.
  const cooldown =
    status === 429 && !reply.ok
      ? startAnthropicOAuthCooldown(tokenFingerprint, reply.failure.retryAtMs)
      : undefined;
  if (status !== undefined && cooldown === undefined) {
    anthropicOAuthCooldowns.delete(tokenFingerprint);
  }

  if (reply.ok) {
    const quota = parseOAuthUsageResponse(reply.json);
    if (!quota) {
      return { state: "unavailable", detail: "Unexpected Anthropic quota response shape" };
    }
    const fetchedAtMs = Date.now();
    rememberAnthropicOAuthReply(tokenFingerprint, quota, fetchedAtMs);
    return { state: "success", quota, fetchedAtMs };
  }
  const { failure } = reply;
  const facts =
    cooldown === undefined
      ? failureFacts(failure)
      : { ...failureFacts(failure), retryAtMs: cooldown.retryAtMs };
  if (failure.kind === "invalid_json") {
    return { state: "unavailable", detail: "Failed to parse Anthropic quota response", facts };
  }
  if (failure.kind !== "http" || failure.status === undefined) {
    return { state: "unavailable", detail: failure.detail, facts };
  }

  const detail = failure.detail.slice(0, 120);
  const errorDetail = detail
    ? `Anthropic API error ${failure.status}: ${detail}`
    : `Anthropic API returned ${failure.status}`;
  return {
    state: "unavailable",
    detail:
      cooldown === undefined
        ? errorDetail
        : `${errorDetail} ${getAnthropicOAuthCooldownMessage(cooldown.durationMs)}`,
    facts,
    ...(failure.status === 401 || failure.status === 403 ? { rejected: true as const } : {}),
  };
}

async function queryAnthropicQuotaFromOAuthAccessToken(
  accessToken: string,
  requestTimeoutMs?: number,
): Promise<AnthropicFallbackQuota> {
  const tokenFingerprint = createHash("sha256").update(accessToken).digest("hex");
  retainAnthropicOAuthCooldownForToken(tokenFingerprint);

  const nowMs = Date.now();
  const cooldown = anthropicOAuthCooldowns.get(tokenFingerprint);
  if (cooldown && cooldown.blockedUntilMs > nowMs) {
    return {
      state: "unavailable",
      detail: getAnthropicOAuthCooldownMessage(cooldown.blockedUntilMs - nowMs),
      facts: {
        code: "rate_limited",
        status: 429,
        retryAtMs: cooldown.retryAtMs ?? cooldown.blockedUntilMs,
      },
    };
  }

  const recent = anthropicOAuthRecent.get(tokenFingerprint);
  if (
    recent &&
    nowMs >= recent.checkedAtMs &&
    nowMs - recent.checkedAtMs < ANTHROPIC_OAUTH_REUSE_MS
  ) {
    return { state: "success", quota: recent.quota, fetchedAtMs: recent.checkedAtMs };
  }

  // Concurrent probes with the same token share one request.
  const existingInFlight = anthropicOAuthInFlight.get(tokenFingerprint);
  if (existingInFlight) return await existingInFlight;

  const inFlight = performAnthropicOAuthUsageRequest(
    accessToken,
    tokenFingerprint,
    requestTimeoutMs,
  );
  anthropicOAuthInFlight.set(tokenFingerprint, inFlight);
  try {
    return await inFlight;
  } finally {
    if (anthropicOAuthInFlight.get(tokenFingerprint) === inFlight) {
      anthropicOAuthInFlight.delete(tokenFingerprint);
    }
  }
}

export async function queryAnthropicQuotaWithOAuth(
  accessToken: string,
  requestTimeoutMs?: number,
): Promise<AnthropicQuotaResult | AnthropicQuotaError> {
  const result = await queryAnthropicQuotaFromOAuthAccessToken(accessToken, requestTimeoutMs);
  if (result.state === "success") return result.quota;
  return {
    success: false,
    error: result.detail,
    ...(result.facts ? { facts: result.facts } : {}),
    ...(result.rejected ? { rejected: true } : {}),
  };
}

function extractAuthBoolean(data: unknown): boolean | undefined {
  const record = asRecord(data);
  if (!record) return undefined;

  const auth = asRecord(record["auth"]);
  for (const candidate of [
    record["authenticated"],
    record["isAuthenticated"],
    record["loggedIn"],
    auth?.["authenticated"],
    auth?.["loggedIn"],
  ]) {
    if (typeof candidate === "boolean") return candidate;
  }

  const status = nonEmptyString(record["status"])?.toLowerCase();
  if (status === "authenticated") return true;
  if (status === "unauthenticated") return false;
  return undefined;
}

function includesAnyPhrase(output: string, phrases: string[]): boolean {
  const normalized = output.toLowerCase();
  return phrases.some((phrase) => normalized.includes(phrase));
}

function parseVersion(output: string): string | null {
  const match = output.match(/\b\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?\b/);
  return match ? match[0] : null;
}

function isCommandMissing(result: CommandResult): boolean {
  return (
    result.spawnErrorCode === "ENOENT" ||
    includesAnyPhrase(
      `${result.stderr}\n${result.stdout}\n${result.errorMessage ?? ""}`,
      COMMAND_MISSING_TEXT,
    )
  );
}

function parseClaudeAuthStatusResult(result: CommandResult): ParsedAuthProbe {
  const combinedOutput = `${result.stdout}\n${result.stderr}`;
  if (includesAnyPhrase(combinedOutput, UNSUPPORTED_COMMAND_TEXT)) {
    return {
      authStatus: "unknown",
      unsupportedCommand: true,
      message: "Claude CLI authentication status JSON is unavailable in this version of Claude.",
    };
  }
  if (includesAnyPhrase(combinedOutput, UNAUTHENTICATED_TEXT)) {
    return { authStatus: "unauthenticated", message: CLAUDE_NOT_AUTHENTICATED_MESSAGE };
  }

  const trimmed = result.stdout.trim();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      const payload = JSON.parse(trimmed) as unknown;
      const auth = extractAuthBoolean(payload);
      if (auth === true) return { authStatus: "authenticated", jsonPayload: payload };
      if (auth === false) {
        return { authStatus: "unauthenticated", message: CLAUDE_NOT_AUTHENTICATED_MESSAGE };
      }
      return {
        authStatus: "unknown",
        message: "Could not verify Claude authentication status from JSON output.",
      };
    } catch {
      // Not JSON after all: fall through to exit-code-based handling.
    }
  }

  if (result.code === 0) return { authStatus: "authenticated" };
  if (result.timedOut) {
    return { authStatus: "unknown", message: "Timed out while running Claude CLI auth status." };
  }

  const detail = sanitizeDisplaySnippet(
    `${result.stderr}\n${result.stdout}\n${result.errorMessage ?? ""}`.trim(),
    160,
  );
  return {
    authStatus: "unknown",
    message: detail
      ? `Could not verify Claude authentication status. ${detail}`
      : "Could not verify Claude authentication status.",
  };
}

async function probeAnthropicLocalDiagnostics(
  configuredBinaryPath: string,
): Promise<AnthropicLocalDiagnostics> {
  const checkedCommands: string[] = [];
  const runClaude = async (binaryPath: string, args: string[]): Promise<CommandResult> => {
    const invocation = buildClaudeCommandInvocation(binaryPath, args);
    checkedCommands.push(invocation.display);
    return await runCommand(invocation.file, invocation.args, {
      windowsVerbatimArguments: invocation.windowsVerbatimArguments,
    });
  };

  let binaryPath = configuredBinaryPath;
  let versionResult = await runClaude(binaryPath, ["--version"]);
  // No configured path and no `claude` on PATH: the first install folder whose CLI runs wins.
  const installFolderCandidates =
    configuredBinaryPath === DEFAULT_CLAUDE_BINARY ? claudeInstallFolderCandidates() : [];
  if (isCommandMissing(versionResult)) {
    for (const candidate of installFolderCandidates) {
      if (!existsSync(candidate)) continue;
      binaryPath = candidate;
      versionResult = await runClaude(candidate, ["--version"]);
      if (!isCommandMissing(versionResult)) break;
    }
  }
  if (isCommandMissing(versionResult)) {
    const alsoChecked =
      installFolderCandidates.length > 0
        ? ` Also checked: ${installFolderCandidates.map(sanitizeDisplayText).join(", ")}.`
        : "";
    return {
      installed: false,
      version: null,
      authStatus: "unknown",
      binaryPath: null,
      checkedCommands,
      message: `Claude CLI (\`${sanitizeDisplayText(configuredBinaryPath)}\`) is not installed or not on PATH.${alsoChecked}`,
    };
  }

  const installed = {
    installed: true,
    version: parseVersion(`${versionResult.stdout}\n${versionResult.stderr}`),
    binaryPath: binaryPath === DEFAULT_CLAUDE_BINARY ? CLAUDE_ON_PATH_DISPLAY : binaryPath,
    checkedCommands,
  };
  let parsedAuth = parseClaudeAuthStatusResult(
    await runClaude(binaryPath, ["auth", "status", "--json"]),
  );
  if (parsedAuth.unsupportedCommand) {
    parsedAuth = parseClaudeAuthStatusResult(await runClaude(binaryPath, ["auth", "status"]));
  }
  if (parsedAuth.authStatus !== "authenticated") {
    return { ...installed, authStatus: parsedAuth.authStatus, message: parsedAuth.message };
  }

  const localQuota = parseUsageResponse(parsedAuth.jsonPayload);
  return localQuota
    ? { ...installed, authStatus: "authenticated", localQuota }
    : { ...installed, authStatus: "authenticated", message: CLAUDE_NO_LOCAL_QUOTA_MESSAGE };
}

export function clearAnthropicDiagnosticsCacheForTests(): void {
  diagnosticsCache.clear();
  localDiagnosticsCache.clear();
  anthropicOAuthCooldowns.clear();
  anthropicOAuthInFlight.clear();
  anthropicOAuthRecent.clear();
}

/**
 * Reuses a probe result for a few seconds, or until its `reuseUntilMs` if that comes sooner, and
 * shares one in-flight probe between concurrent callers. A failed probe is dropped so the next
 * call retries.
 */
async function getCachedProbe<T>(
  cache: Map<string, ProbeCacheEntry<T>>,
  key: string,
  probe: () => Promise<ProbeResult<T>>,
): Promise<T> {
  const cached = cache.get(key);
  if (cached && "inFlight" in cached) return (await cached.inFlight).value;
  if (cached && Date.now() < cached.expiresAtMs) return cached.value;

  const pending = { inFlight: probe() };
  cache.set(key, pending);
  try {
    const { value, reuseUntilMs } = await pending.inFlight;
    // A reused OAuth reply keeps the minute it was fetched in, so caching it again never extends it.
    const expiresAtMs = Math.min(
      Date.now() + ANTHROPIC_DIAGNOSTICS_TTL_MS,
      reuseUntilMs ?? Number.POSITIVE_INFINITY,
    );
    cache.set(key, { value, expiresAtMs });
    return value;
  } catch (error) {
    if (cache.get(key) === pending) cache.delete(key);
    throw error;
  }
}

async function getCachedAnthropicLocalDiagnostics(
  binaryPath?: string,
): Promise<AnthropicLocalDiagnostics> {
  const resolvedBinaryPath = resolveAnthropicBinaryPath(binaryPath);
  return await getCachedProbe(
    localDiagnosticsCache,
    claudeProbeCacheKey(resolvedBinaryPath),
    async () => ({
      value: await probeAnthropicLocalDiagnostics(resolvedBinaryPath),
    }),
  );
}

function buildDiagnostics(
  local: AnthropicLocalDiagnostics,
  outcome: {
    quotaSource: AnthropicQuotaSource;
    oauthCredentialSource?: "claude-credentials";
    message?: string;
    facts?: ErrorFacts;
    quota?: AnthropicQuotaResult;
  },
): AnthropicDiagnostics {
  return {
    installed: local.installed,
    version: local.version,
    authStatus: local.authStatus,
    quotaSupported: outcome.quota !== undefined,
    quotaSource: outcome.quotaSource,
    ...(outcome.oauthCredentialSource
      ? { oauthCredentialSource: outcome.oauthCredentialSource }
      : {}),
    binaryPath: local.binaryPath,
    checkedCommands: local.checkedCommands,
    ...(outcome.message ? { message: outcome.message } : {}),
    ...(outcome.facts ? { facts: outcome.facts } : {}),
    ...(outcome.quota ? { quota: outcome.quota } : {}),
  };
}

async function probeAnthropicDiagnostics(
  binaryPath: string,
  requestTimeoutMs?: number,
): Promise<ProbeResult<AnthropicDiagnostics>> {
  const local = await getCachedAnthropicLocalDiagnostics(binaryPath);
  if (local.localQuota) {
    return {
      value: buildDiagnostics(local, {
        quotaSource: "claude-auth-status-json",
        quota: local.localQuota,
      }),
    };
  }
  if (local.authStatus !== "authenticated") {
    return { value: buildDiagnostics(local, { quotaSource: "none", message: local.message }) };
  }

  const credentials = await readClaudeOAuthAccessToken();
  if (credentials.state !== "configured") {
    return {
      value: buildDiagnostics(local, {
        quotaSource: "none",
        message: buildAnthropicNoQuotaDiagnosticsMessage(credentials.detail),
      }),
    };
  }

  // Only Claude Code renews this token, when it runs. Anthropic can answer an expired one with a
  // 429, which looks like a rate limit and would repeat until then.
  if (credentials.expiresAt !== undefined && credentials.expiresAt <= Date.now()) {
    return {
      value: buildDiagnostics(local, {
        quotaSource: "none",
        oauthCredentialSource: "claude-credentials",
        message: CLAUDE_SIGN_IN_EXPIRED_MESSAGE,
        facts: { code: "login_expired" },
      }),
    };
  }

  const fallbackQuota = await queryAnthropicQuotaFromOAuthAccessToken(
    credentials.accessToken,
    requestTimeoutMs,
  );
  if (fallbackQuota.state !== "success") {
    return {
      value: buildDiagnostics(local, {
        quotaSource: "none",
        oauthCredentialSource: "claude-credentials",
        message: buildAnthropicNoQuotaDiagnosticsMessage(fallbackQuota.detail),
        facts: fallbackQuota.facts,
      }),
    };
  }
  return {
    value: buildDiagnostics(local, {
      quotaSource: "claude-credentials-oauth-api",
      oauthCredentialSource: "claude-credentials",
      quota: fallbackQuota.quota,
    }),
    reuseUntilMs: fallbackQuota.fetchedAtMs + ANTHROPIC_OAUTH_REUSE_MS,
  };
}

export async function getAnthropicDiagnostics(
  options: AnthropicProbeOptions = {},
): Promise<AnthropicDiagnostics> {
  const binaryPath = resolveAnthropicBinaryPath(options.binaryPath);
  return await getCachedProbe(diagnosticsCache, claudeProbeCacheKey(binaryPath), () =>
    probeAnthropicDiagnostics(binaryPath, options.requestTimeoutMs),
  );
}

export async function hasAnthropicCredentialsConfigured(
  options: AnthropicProbeOptions & {
    useClaudeCodeCredentials?: boolean;
    configDirs?: ReadonlyArray<string | undefined>;
  } = {},
): Promise<boolean> {
  try {
    // A login OpenCode could not return still counts, so it shows as an error.
    if (!options.useClaudeCodeCredentials && (await readAnthropicLogins()).length > 0) return true;
  } catch {
    // Fall back to the existing local Claude CLI probe.
  }

  const dirs =
    options.configDirs && options.configDirs.length > 0 ? options.configDirs : [undefined];
  const configured = await Promise.all(
    dirs.map(async (dir) => {
      try {
        const diagnostics = await (dir === undefined && options.configDirs === undefined
          ? getCachedAnthropicLocalDiagnostics(options.binaryPath)
          : withClaudeConfigDir(dir, () => getCachedAnthropicLocalDiagnostics(options.binaryPath)));
        return diagnostics.installed && diagnostics.authStatus === "authenticated";
      } catch {
        return false;
      }
    }),
  );
  return configured.some(Boolean);
}

/** Fingerprint each folder independently, including CLI-only logins with no readable token. */
async function claudeFolderIdentity(
  dir: string | undefined,
  options: AnthropicProbeOptions & { configDirs?: ReadonlyArray<string | undefined> },
): Promise<ResolvedAuthIdentity | null> {
  return await withClaudeConfigDir(dir, async () => {
    const qualifiers = [claudeConfigDir(), claudeKeychainCredentialsService()];
    const marker = (value: string) =>
      options.configDirs
        ? deriveResolvedAuthIdentity({
            providerId: "anthropic:claude-folder-state",
            principal: { kind: "stable-id", value },
            qualifiers,
          })
        : null;

    let local: AnthropicLocalDiagnostics;
    try {
      local = await getCachedAnthropicLocalDiagnostics(options.binaryPath);
    } catch {
      return marker(randomUUID());
    }
    if (!local.localQuota && local.authStatus !== "authenticated") {
      return (options.configDirs?.length ?? 0) > 1 ? marker(local.authStatus) : null;
    }

    const credentials = await readClaudeOAuthAccessToken();
    const identity =
      credentials.state === "configured"
        ? await deriveResolvedAuthIdentity({
            providerId: "anthropic:claude-credentials",
            principal: { kind: "credential", value: credentials.accessToken },
            qualifiers,
          })
        : null;

    // A token swap can precede expiry of both the CLI probe and its derived quota.
    const key = claudeProbeCacheKey(resolveAnthropicBinaryPath(options.binaryPath));
    if (local.credentialIdentity !== undefined && local.credentialIdentity !== identity) {
      localDiagnosticsCache.delete(key);
      local = await getCachedAnthropicLocalDiagnostics(options.binaryPath);
    }
    if (local.credentialIdentity === undefined) diagnosticsCache.delete(key);
    local.credentialIdentity = identity;
    if (identity !== null) return identity;

    // No account identifier is available. Share only this probe, never a five-minute
    // folder-wide identity (even a null store identity reuses rows in memory).
    local.opaqueProbeId ??= randomUUID();
    return marker(local.opaqueProbeId);
  });
}

/**
 * Who Claude is signed in as: every OpenCode login when there are some, since only they are
 * checked then; else the Claude CLI's credentials (including configured Claude Agent folders).
 */
export async function anthropicLoginsIdentity(
  logins: readonly AnthropicLogin[],
  options: AnthropicProbeOptions & { configDirs?: ReadonlyArray<string | undefined> } = {},
): Promise<ResolvedAuthIdentity | null> {
  if (logins.length > 0) {
    return loginListIdentity(
      "anthropic",
      await Promise.all(
        logins.map(async ({ row, auth }) => ({
          identity:
            auth.state === "configured"
              ? await deriveResolvedAuthIdentity({
                  providerId: "anthropic:opencode-auth",
                  principal: { kind: "credential", value: auth.accessToken },
                })
              : null,
          row,
        })),
      ),
    );
  }

  // Without configured folders the standalone CLI has no persistable account for opaque quota.
  const dirs = options.configDirs ?? [];
  if (dirs.length <= 1) return claudeFolderIdentity(dirs[0], options);

  const identities = await Promise.all(dirs.map((dir) => claudeFolderIdentity(dir, options)));
  if (!identities.every((identity) => identity !== null)) return null;
  return composeResolvedAuthIdentities({
    providerId: "anthropic:claude-agent-folders",
    identities,
  });
}

export { parseOAuthUsageResponse, parseUsageResponse };
