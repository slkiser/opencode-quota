/**
 * OpenAI (ChatGPT) quota fetcher
 *
 * Reads OpenCode's OpenAI OAuth logins and queries
 * https://chatgpt.com/backend-api/wham/usage
 */

import { isIsoTime } from "../core/validate.js";
import type { CodexCliAuth } from "./codex-cli-auth.js";
import { sanitizeDisplayText } from "./display-sanitize.js";
import type { FixedWindowProjectionEvidence } from "./entries.js";
import { clampPercent } from "./format-utils.js";
import { failureFacts, requestJson, REQUEST_TIMEOUT_MS } from "./http.js";
import { finiteNumber, isRecord } from "./json-guards.js";
import {
  activeCredentialRows,
  type CredentialRow,
  readActiveCredentialRowsCached,
  readCredentialRows,
  readOAuthLogin,
} from "./opencode-auth.js";
import {
  deriveResolvedAuthIdentity,
  loginListIdentity,
  type ResolvedAuthIdentity,
} from "./resolved-auth-identity.js";
import type { QuotaError } from "./types.js";

interface OpenAIUsageResponse {
  plan_type?: unknown;
  rate_limit: { primary_window?: unknown; secondary_window?: unknown } | null;
  code_review_rate_limit?: { primary_window?: unknown } | null;
  spend_control?: { individual_limit?: unknown } | null;
  credits?: unknown;
  rate_limit_reset_credits?: { available_count?: unknown };
}

interface JwtPayload {
  exp?: number;
  chatgpt_account_id?: string;
  "https://api.openai.com/auth"?: { chatgpt_account_id?: string };
}

export function parseJwtPayload(token: string): JwtPayload | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    return JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as JwtPayload;
  } catch {
    return null;
  }
}

/** An absent account may be compared as unknown. Malformed or conflicting evidence may not. */
export function chatgptAccountId(
  claims: JwtPayload | null,
  ...stored: unknown[]
): string | undefined | null {
  let id: string | undefined;
  for (const value of [
    claims?.chatgpt_account_id,
    claims?.["https://api.openai.com/auth"]?.chatgpt_account_id,
    ...stored,
  ]) {
    if (value === undefined || value === null || value === "") continue;
    if (typeof value !== "string" || !/^[!-~]+$/u.test(value) || (id !== undefined && value !== id))
      return null;
    id = value;
  }
  return id;
}

export function isTokenSharingLogin(row: CredentialRow): boolean {
  return row.value.type === "oauth" && row.value.methodID === "chatgpt-token-sharing";
}

type OpenAIWindowKind = "hourly" | "weekly" | "monthly";

type OpenAIWindowValue = {
  percentRemaining: number;
  resetTimeIso?: string;
  fixedWindow?: FixedWindowProjectionEvidence;
};

type OpenAIWindows = Partial<Record<OpenAIWindowKind | "codeReview", OpenAIWindowValue>>;

const WINDOW_KIND_BY_DURATION: Readonly<Record<number, OpenAIWindowKind>> = {
  18000: "hourly",
  604800: "weekly",
  2592000: "monthly",
  2628000: "monthly",
};

function isoFromMilliseconds(milliseconds: number): string | undefined {
  if (!Number.isFinite(milliseconds) || milliseconds <= 0) return undefined;
  const date = new Date(milliseconds);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

function positiveSeconds(value: unknown): number | undefined {
  const seconds = finiteNumber(value);
  return seconds !== undefined && seconds > 0 ? seconds : undefined;
}

/** `reset_at` (epoch seconds) when it is a representable date, else `reset_after_seconds` from now. */
function resetTimeIso(window: Record<string, unknown>, observedAtMs: number): string | undefined {
  const resetAt = positiveSeconds(window.reset_at);
  const resetAfter = positiveSeconds(window.reset_after_seconds);
  return (
    (resetAt === undefined ? undefined : isoFromMilliseconds(Math.round(resetAt * 1000))) ??
    (resetAfter === undefined
      ? undefined
      : isoFromMilliseconds(observedAtMs + Math.round(resetAfter * 1000)))
  );
}

/** A window reporting `used_percent` (rate limits) or `remaining_percent` (spend limits). */
function parseWindowValue(
  window: unknown,
  observedAtMs: number,
  percentField: "used_percent" | "remaining_percent" = "used_percent",
): OpenAIWindowValue | null {
  if (!isRecord(window)) return null;
  const percent = finiteNumber(window[percentField]);
  if (percent === undefined) return null;
  return {
    percentRemaining: clampPercent(percentField === "used_percent" ? 100 - percent : percent),
    resetTimeIso: resetTimeIso(window, observedAtMs),
  };
}

/** A rate-limit window, classified by its duration; unknown durations are dropped. */
function parseRateLimitWindow(
  window: unknown,
  observedAtMs: number,
): { kind: OpenAIWindowKind; value: OpenAIWindowValue } | null {
  if (!isRecord(window) || typeof window.limit_window_seconds !== "number") return null;
  const durationSeconds = window.limit_window_seconds;
  const kind = WINDOW_KIND_BY_DURATION[durationSeconds];
  const value = kind ? parseWindowValue(window, observedAtMs) : null;
  if (!kind || !value) return null;

  const endsAtMs = value.resetTimeIso ? Date.parse(value.resetTimeIso) : Number.NaN;
  const startedAtMs = endsAtMs - durationSeconds * 1000;
  if (Number.isFinite(startedAtMs) && startedAtMs < observedAtMs && observedAtMs < endsAtMs) {
    value.fixedWindow = { startedAtIso: new Date(startedAtMs).toISOString() };
  }
  return { kind, value };
}

// Match whole Codex plan ids: workspace plans can also contain "pro" or "plus".
const PLAN_LABELS = new Map([
  ["team", "Business"],
  ["business", "Business"],
  ["plus", "Plus"],
  ["pro", "Pro"],
  ["prolite", "Pro"],
  ["promax", "Pro (Max)"],
  ["edu_pro", "Edu Pro"],
  ["edu_plus", "Edu Plus"],
  ["sci_plus", "Academic Researchers Plus"],
  ["self_serve_business_prolite", "Self Serve Business ProLite"],
]);

function derivePlanLabel(planType: unknown): string {
  const plan = typeof planType === "string" ? planType.trim() : "";
  if (!plan) return "OpenAI";
  return `OpenAI (${PLAN_LABELS.get(plan.toLowerCase()) ?? plan})`;
}

const OPENAI_USAGE_URL = "https://chatgpt.com/backend-api/wham/usage";
const OPENAI_AUTH_CACHE_MAX_AGE_MS = 5_000;
// Not `opencode`: in OpenCode 2 its OAuth entry is the Console login, which
// authorizes Console APIs, not OpenAI.
export const OPENAI_AUTH_SOURCE_KEYS = ["openai", "codex", "chatgpt"] as const;

type OpenAIAuthSourceKey = (typeof OPENAI_AUTH_SOURCE_KEYS)[number];

export type OpenAICredits = { balance?: string; unlimited?: boolean };

/** Credits only for an account OpenAI says has them (or unlimited); decimal strings stay exact. */
function parseCredits(value: unknown): OpenAICredits | undefined {
  if (!isRecord(value) || (value.has_credits !== true && value.unlimited !== true))
    return undefined;
  const balance = value.balance;
  return {
    ...(typeof balance === "string" && /^(?:0|[1-9]\d*)(?:\.\d+)?$/u.test(balance)
      ? { balance }
      : {}),
    ...(value.unlimited === true ? { unlimited: true } : {}),
  };
}

export type OpenAIResult =
  | {
      success: true;
      label: string;
      windows: OpenAIWindows;
      credits?: OpenAICredits;
      resets?: { count: number; expiries: string[] };
    }
  | QuotaError;

/** A stored OpenAI login: one OpenCode could not return, or one with an access token. */
export type OpenAIOAuthLogin =
  | { state: "failed"; sourceKey: OpenAIAuthSourceKey; error: string }
  | {
      state: "configured";
      sourceKey: OpenAIAuthSourceKey;
      accessToken: string;
      refreshToken?: string;
      expiresAt?: number;
      accountId?: string;
    };

type ResolvedOpenAIOAuth = { state: "none" } | OpenAIOAuthLogin;

/** One row's OpenAI sign-in: `none` for a row that is not an OAuth login or has no token. */
export function resolveOpenAIOAuth(row: CredentialRow): ResolvedOpenAIOAuth {
  const sourceKey = OPENAI_AUTH_SOURCE_KEYS.find((key) => key === row.integrationId);
  const login = sourceKey ? readOAuthLogin(row) : null;
  if (!sourceKey || !login) return { state: "none" };
  if (login.state === "failed") return { state: "failed", sourceKey, error: login.error };
  const { accessToken } = login;
  if (!accessToken) return { state: "none" };

  const jwt = parseJwtPayload(accessToken);
  const storedAccountId = login.fields.accountId;
  const accountId = isTokenSharingLogin(row)
    ? chatgptAccountId(jwt, storedAccountId, login.fields.account_id)
    : (jwt?.["https://api.openai.com/auth"]?.chatgpt_account_id ??
      (typeof storedAccountId === "string" ? storedAccountId : undefined));
  if (accountId === null)
    return { state: "failed", sourceKey, error: "Cannot verify the ChatGPT account." };
  return {
    state: "configured",
    sourceKey,
    accessToken,
    refreshToken: login.refreshToken,
    expiresAt: login.expiresAt,
    accountId,
  };
}

/**
 * The login OpenCode reports as active, the first of `openai`, `codex`, `chatgpt` with a token
 * or a resolve error (cached briefly).
 */
export async function readOpenAIAuthCached(): Promise<ResolvedOpenAIOAuth> {
  const rows = activeCredentialRows(
    (
      await readActiveCredentialRowsCached({
        maxAgeMs: OPENAI_AUTH_CACHE_MAX_AGE_MS,
        integrationIds: OPENAI_AUTH_SOURCE_KEYS,
      })
    ).filter((row) => row.registered !== false),
  );
  for (const sourceKey of OPENAI_AUTH_SOURCE_KEYS) {
    const row = rows.find((active) => active.integrationId === sourceKey);
    const oauth = row ? resolveOpenAIOAuth(row) : { state: "none" as const };
    if (oauth.state !== "none") return oauth;
  }
  return { state: "none" };
}

/** A stored OpenAI login (OAuth or API key) with its OAuth sign-in, when it has one. */
export type OpenAILogin = { row: CredentialRow; oauth?: OpenAIOAuthLogin };

/** Every stored OpenAI login, OAuth and API key; a failed one stays so it shows as an error. */
export async function readOpenAILogins(): Promise<OpenAILogin[]> {
  const rows = (
    await readCredentialRows(OPENAI_AUTH_SOURCE_KEYS, { methods: ["oauth", "key"] })
  ).filter((row) => row.registered !== false);
  return rows.map((row) => {
    if (row.value.type === "api") return { row };
    const oauth = resolveOpenAIOAuth(row);
    return oauth.state === "none" ? { row } : { row, oauth };
  });
}

/**
 * Who OpenAI is signed in as: each OAuth sign-in's account (or token), and each other login by
 * its connection, since its rows do not depend on a secret. A failed login can't be told apart.
 */
export async function openaiLoginsIdentity(
  logins: readonly OpenAILogin[],
  codexCli?: CodexCliAuth,
): Promise<ResolvedAuthIdentity | null> {
  const cliQualifiers =
    codexCli?.state === "configured"
      ? ["codex-cli", codexCli.location, codexCli.accountId ?? "", codexCli.accessToken]
      : codexCli
        ? ["codex-cli", codexCli.location, codexCli.state]
        : undefined;
  return loginListIdentity(
    "openai",
    await Promise.all(
      logins.map(async ({ row, oauth }) => {
        if (row.resolveError !== undefined || oauth?.state === "failed") {
          return { row, identity: null };
        }
        const principal = oauth
          ? oauth.accountId
            ? { kind: "stable-id" as const, value: oauth.accountId }
            : { kind: "credential" as const, value: oauth.refreshToken ?? oauth.accessToken }
          : { kind: "stable-id" as const, value: `connection:${row.id}` };
        return {
          row,
          identity: await deriveResolvedAuthIdentity({
            providerId: "openai",
            principal,
            // Bind only the sharing row to the CLI credential, even when it has no account id.
            ...(cliQualifiers && isTokenSharingLogin(row) ? { qualifiers: cliQualifiers } : {}),
          }),
        };
      }),
    ),
  );
}

/** A login label that can go into a shell command unquoted and is not read as an option. */
const SHELL_SAFE_LOGIN_LABEL = /^[A-Za-z0-9._@][A-Za-z0-9._@-]*$/u;
/** OpenAI's error codes are short snake_case words, e.g. `no_matching_rule`. */
const OPENAI_ERROR_CODE = /^[A-Za-z0-9_.-]{1,64}$/u;

/**
 * Only OpenAI's short error code, never the free-text body, which can echo
 * account details.
 */
function openAIErrorCode(body: string): string | undefined {
  try {
    const parsed = JSON.parse(body) as { error?: { code?: unknown } } | null;
    const code = parsed?.error?.code;
    return typeof code === "string" && OPENAI_ERROR_CODE.test(code) ? code : undefined;
  } catch {
    return undefined;
  }
}

function parseUsageResponse(data: OpenAIUsageResponse, showResets?: boolean): OpenAIResult {
  const observedAtMs = Date.now();
  const windows: OpenAIWindows = {};
  // Two windows of the same duration that disagree are both dropped instead of guessing.
  const conflictingKinds = new Set<OpenAIWindowKind>();
  for (const window of [data.rate_limit?.primary_window, data.rate_limit?.secondary_window]) {
    const parsed = parseRateLimitWindow(window, observedAtMs);
    if (!parsed || conflictingKinds.has(parsed.kind)) continue;

    const existing = windows[parsed.kind];
    if (!existing) {
      windows[parsed.kind] = parsed.value;
    } else if (
      existing.percentRemaining !== parsed.value.percentRemaining ||
      existing.resetTimeIso !== parsed.value.resetTimeIso ||
      existing.fixedWindow?.startedAtIso !== parsed.value.fixedWindow?.startedAtIso
    ) {
      delete windows[parsed.kind];
      conflictingKinds.add(parsed.kind);
    }
  }
  const individualLimit = parseWindowValue(
    data.spend_control?.individual_limit,
    observedAtMs,
    "remaining_percent",
  );
  if (!windows.monthly && individualLimit) windows.monthly = individualLimit;
  const codeReview = parseWindowValue(data.code_review_rate_limit?.primary_window, observedAtMs);
  if (codeReview) windows.codeReview = codeReview;

  const credits = parseCredits(data.credits);
  const count = showResets ? data.rate_limit_reset_credits?.available_count : undefined;
  const resets =
    typeof count === "number" && Number.isSafeInteger(count) && count >= 0
      ? { count, expiries: [] }
      : undefined;
  if (Object.keys(windows).length === 0 && credits === undefined && !resets) {
    return { success: false, error: "No quota data" };
  }

  return {
    success: true,
    label: derivePlanLabel(data.plan_type),
    windows,
    ...(credits ? { credits } : {}),
    ...(resets ? { resets } : {}),
  };
}

async function resetExpiries(
  headers: Record<string, string>,
  secrets: (string | undefined)[],
  timeoutMs: number,
  signal?: AbortSignal,
) {
  const reply = await requestJson("https://chatgpt.com/backend-api/wham/rate-limit-reset-credits", {
    headers,
    secrets,
    timeoutMs,
    signal,
  });
  if (!reply.ok || !isRecord(reply.json) || !Array.isArray(reply.json.credits)) return [];
  const dates: string[] = [];
  for (const credit of reply.json.credits) {
    if (!isRecord(credit) || credit.status !== "available" || !isIsoTime(credit.expires_at))
      continue;
    const ms = Date.parse(credit.expires_at);
    if (ms > Date.now()) dates.push(new Date(ms).toISOString());
  }
  return dates.sort();
}

export async function queryOpenAIQuota(options: {
  auth: OpenAIOAuthLogin;
  signal?: AbortSignal;
  showResets?: boolean;
  requestTimeoutMs?: number;
  loginLabel?: string;
}): Promise<OpenAIResult> {
  const { auth } = options;
  if (auth.state === "failed") {
    // Signing in again leaves a broken login with another label in place
    // (#316), so name the command that removes it when the label is known.
    // Not trimmed: " Work " is a different login than "Work".
    const label = options.loginLabel;
    const fix =
      label && SHELL_SAFE_LOGIN_LABEL.test(label)
        ? `Run \`opencode auth logout ${auth.sourceKey} ${label}\`, then \`opencode auth login openai\`.`
        : "Run `opencode auth login openai`.";
    return {
      success: false,
      error: `OpenAI sign-in could not be refreshed: ${auth.error}. ${fix}`,
    };
  }

  if (auth.expiresAt && auth.expiresAt < Date.now()) {
    return { success: false, error: "Token expired" };
  }

  const headers: Record<string, string> = {
    Authorization: `Bearer ${auth.accessToken}`,
    "User-Agent": "OpenCode-Quota-Toast/1.0",
    ...(auth.accountId ? { "ChatGPT-Account-Id": auth.accountId } : {}),
  };
  const deadline = Date.now() + (options.requestTimeoutMs ?? REQUEST_TIMEOUT_MS);
  const secrets = [auth.accessToken, auth.accountId];
  const reply = await requestJson(OPENAI_USAGE_URL, {
    headers,
    secrets,
    timeoutMs: options.requestTimeoutMs,
    signal: options.signal,
  });
  if (!reply.ok) {
    const { failure } = reply;
    const facts = failureFacts(failure);
    if (failure.kind !== "http") return { success: false, error: failure.detail, facts };
    const code = openAIErrorCode(failure.detail);
    return {
      success: false,
      error: `OpenAI API error ${failure.status}${code ? ` (${code})` : ""}`,
      facts,
    };
  }
  try {
    const result = parseUsageResponse(reply.json as OpenAIUsageResponse, options.showResets);
    const remaining = deadline - Date.now() - 100;
    if (result.success && result.resets?.count && remaining > 0) {
      result.resets.expiries = await resetExpiries(
        headers,
        secrets,
        remaining,
        options.signal,
      ).catch(() => []);
    }
    return result;
  } catch (err) {
    return {
      success: false,
      error: sanitizeDisplayText(err instanceof Error ? err.message : String(err)),
    };
  }
}
