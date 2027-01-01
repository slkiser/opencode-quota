/**
 * OpenAI (Plus/Pro) provider wrapper.
 */

import type { DebugDetail } from "../core/types.js";
import { codePointLength, LABEL_MAX_CODE_POINTS } from "../core/validate.js";
import { type CodexCliAuth, readCodexCliAuth } from "../lib/codex-cli-auth.js";
import { sanitizeSingleLineDisplayText } from "../lib/display-sanitize.js";
import type { QuotaProviderContext } from "../lib/entries.js";
import {
  type OpenAILogin,
  isTokenSharingLogin,
  type OpenAIResult,
  openaiLoginsIdentity,
  queryOpenAIQuota,
  readOpenAIAuthCached,
  readOpenAILogins,
} from "../lib/openai.js";
import { isCanonicalProviderAvailable } from "../lib/provider-availability.js";
import { modelProviderIncludesAny } from "../lib/provider-model-matching.js";
import { defineProvider } from "../lib/provider-runner.js";
import { resolveQuotaProviderSessionModelIdentity } from "../lib/quota-providers.js";
import type { ResolvedAuthIdentity } from "../lib/resolved-auth-identity.js";
import {
  type AccountResult,
  FIVE_HOUR,
  failedAccount,
  fetchError,
  fetchEachLogin,
  MONTHLY,
  type ProviderFetchResult,
  type ProviderRow,
  WEEKLY,
  windowRows,
} from "./contract.js";
import { statusDetailsFromRecord } from "./result-helpers.js";

/** OpenCode 2's Sign in with ChatGPT token cannot query ChatGPT usage (#316). */
async function cliSource(ctx: QuotaProviderContext, logins: readonly OpenAILogin[]) {
  if (
    ctx.config?.openaiCodexCliSource !== true ||
    !logins.some(({ row, oauth }) => isTokenSharingLogin(row) && oauth?.state === "configured")
  )
    return undefined;
  return readCodexCliAuth();
}

/** A row that says why a login has no ChatGPT quota number. */
function statusRow(text: string): ProviderRow {
  return {
    key: "status",
    label: "Status",
    type: "status",
    method: "local_estimation",
    authority: "locally_derived",
    prominence: "primary",
    text,
  };
}

const TOKEN_SHARING_STATUS = "ChatGPT quota unavailable for Sign in with ChatGPT";
function truncateCodePoints(text: string, max: number): string {
  return [...text].slice(0, max).join("");
}

/** Keep OpenAI's composed account text valid without splitting Unicode surrogate pairs. */
function boundedOpenAIAccountLabel(
  alias: string | undefined,
  plan: string | undefined,
  source?: "Codex CLI",
): string | undefined {
  const cleanAlias = alias ? sanitizeSingleLineDisplayText(alias) : undefined;
  const cleanPlan = plan ? sanitizeSingleLineDisplayText(plan) : undefined;
  if (!cleanPlan && !cleanAlias) return undefined;
  const category = source ? `${source}${cleanPlan ? `, ${cleanPlan}` : ""}` : (cleanPlan ?? "");
  const boundedCategory = truncateCodePoints(category, LABEL_MAX_CODE_POINTS);
  if (!cleanAlias || cleanAlias === "OpenAI") {
    return codePointLength(category) <= LABEL_MAX_CODE_POINTS
      ? undefined
      : boundedCategory || undefined;
  }
  const suffixLength = boundedCategory ? [...` (${boundedCategory})`].length : 0;
  const aliasLimit = LABEL_MAX_CODE_POINTS - suffixLength;
  const boundedAlias = truncateCodePoints(cleanAlias, Math.max(0, aliasLimit)).trim();
  const bounded =
    boundedCategory && aliasLimit > 0 && boundedAlias
      ? `${boundedAlias} (${boundedCategory})`
      : boundedCategory || boundedAlias;
  const full = boundedCategory ? `${cleanAlias} (${category})` : cleanAlias;
  return codePointLength(full) <= LABEL_MAX_CODE_POINTS ? undefined : bounded || undefined;
}

function accountMatch(login: OpenAILogin, cli: CodexCliAuth): "same" | "different" | "unknown" {
  const account = login.oauth?.state === "configured" ? login.oauth.accountId : undefined;
  if (!account || cli.state !== "configured" || !cli.accountId) return "unknown";
  return account === cli.accountId ? "same" : "different";
}

/** A rejected or expired CLI sign-in needs `codex login`; a network failure does not. */
function isAuthFailure(result: OpenAIResult): boolean {
  if (result.success) return false;
  if (result.error === "Token expired") return true;
  return result.facts?.status === 401 || result.facts?.status === 403;
}

/**
 * Active is per integration: keep the session's active login first, then
 * other active logins, preserving source order within each set. Without the
 * session's login, an active OAuth login (which has quota numbers) goes before
 * an active API key (which only has a status).
 */
function sortActiveLoginsFirst(
  logins: readonly OpenAILogin[],
  currentIntegrationId: string | undefined,
): OpenAILogin[] {
  return [...logins].sort(({ row: left }, { row: right }) => {
    const activeOrder = Number(right.active) - Number(left.active);
    if (activeOrder !== 0 || !left.active) return activeOrder;
    const sessionOrder =
      Number(right.integrationId === currentIntegrationId) -
      Number(left.integrationId === currentIntegrationId);
    if (sessionOrder !== 0) return sessionOrder;
    return Number(left.value.type === "api") - Number(right.value.type === "api");
  });
}

function tokenStatus({ row, oauth: login }: OpenAILogin): string {
  if (row.value.type === "api") return row.resolveError !== undefined ? "failed" : "api key";
  if (!login) return "(none)";
  if (login.state === "failed") return "failed";
  return login.expiresAt && login.expiresAt < Date.now() ? "expired" : "valid";
}

/**
 * Status details of the login OpenCode marks active. A row it did not mark
 * active (e.g. an env-selected connection or a failed active lookup) is never
 * reported as the active one.
 */
function activeLoginStatusDetails(logins: readonly OpenAILogin[]): DebugDetail[] {
  const active = logins.find(({ row }) => row.active);
  if (!active) {
    // With stored logins but none marked active, which one OpenCode uses is unknown.
    const value = logins.length > 0 ? "unknown" : "(none)";
    return statusDetailsFromRecord({
      auth_configured: logins.length > 0 ? "true" : "false",
      auth_source: value,
      auth_method: value,
      token_status: value,
      token_expires_at: value,
    });
  }
  const { row: activeRow, oauth: login } = active;
  const isKey = activeRow.value.type === "api";
  const expiresAt = login?.state === "configured" ? login.expiresAt : undefined;
  return statusDetailsFromRecord({
    auth_configured: isKey || login ? "true" : "false",
    auth_source: isKey ? activeRow.integrationId : (login?.sourceKey ?? "(none)"),
    auth_method: typeof activeRow.value.methodID === "string" ? activeRow.value.methodID : "(none)",
    token_status: tokenStatus(active),
    token_expires_at: expiresAt ? new Date(expiresAt).toISOString() : "(none)",
  });
}

const CODE_REVIEW = { key: "code_review", label: "Code review", window: "code_review" } as const;

function quotaWindowRows(result: Extract<OpenAIResult, { success: true }>): ProviderRow[] {
  const rows = windowRows([
    { slot: FIVE_HOUR, value: result.windows.hourly },
    { slot: WEEKLY, value: result.windows.weekly },
    { slot: MONTHLY, value: result.windows.monthly },
    { slot: CODE_REVIEW, value: result.windows.codeReview },
  ]);
  if (result.resets) {
    rows.push({
      key: "reset_credits",
      label: "Resets",
      type: "balance",
      method: "remote_api",
      authority: "provider_reported",
      prominence: "primary",
      amount: { decimal: String(result.resets.count), unit: { kind: "count", unit: "unit" } },
      resetCreditExpiries: result.resets.expiries,
    });
  }
  const credits = result.credits;
  if (!credits) return rows;
  rows.push({
    key: "codex_credits",
    label: "Codex credits",
    type: "balance",
    method: "remote_api",
    authority: "provider_reported",
    prominence: "primary",
    ...(credits.unlimited === true
      ? { text: "Unlimited credits" }
      : credits.balance !== undefined
        ? { amount: { decimal: credits.balance, unit: { kind: "count", unit: "credit" } } }
        : { text: "No data" }),
  });
  return rows;
}

/**
 * Without any listed login, OpenCode can still report an active OpenAI
 * sign-in (one its connection list does not show), so query that one.
 */
async function fetchActiveLoginQuota(options: {
  signal?: AbortSignal;
  requestTimeoutMs?: number;
  showResets?: boolean;
}): Promise<{ attempted: boolean; accounts: AccountResult[] }> {
  const auth = await readOpenAIAuthCached();
  if (auth.state === "none") return { attempted: false, accounts: [] };
  const result = await queryOpenAIQuota({ ...options, auth });
  if (!result.success) {
    return { attempted: true, accounts: [failedAccount("OpenAI", result.error, result.facts)] };
  }
  const plan = result.label.match(/^OpenAI \((.*)\)$/u)?.[1];
  const accountLabel = boundedOpenAIAccountLabel(undefined, plan);
  return {
    attempted: true,
    accounts: [
      {
        name: result.label,
        ...(accountLabel ? { accountLabel } : {}),
        rows: quotaWindowRows(result),
        errors: [],
      },
    ],
  };
}

// The store gives each read a fresh context. Remember only its opaque identity so a
// concurrent `codex login` cannot put the new sign-in's quota under the old cache key,
// without breaking CLI quota when a second unrelated OpenAI login fails to resolve.
type ExpectedIdentityCheck =
  | { state: "failed" }
  | {
      state: "resolved";
      identity: ResolvedAuthIdentity | null;
      cliKey: ResolvedAuthIdentity | null;
    };

const expectedIdentity = new WeakMap<QuotaProviderContext, ExpectedIdentityCheck>();

async function sharingCliIdentity(
  logins: readonly OpenAILogin[],
  cli: CodexCliAuth | undefined,
): Promise<ResolvedAuthIdentity | null> {
  const sharingLogins = logins.filter(
    ({ row, oauth }) =>
      isTokenSharingLogin(row) && row.resolveError === undefined && oauth?.state === "configured",
  );
  return openaiLoginsIdentity(sharingLogins, cli);
}

export const openaiProvider = defineProvider({
  id: "openai",
  cachePolicy: {
    kind: "resolved-auth",
    resolveIdentity: async (ctx) => {
      // The store can still fetch after a failed or timed-out lookup.
      const enabled = ctx.config?.openaiCodexCliSource === true;
      if (enabled) expectedIdentity.set(ctx, { state: "failed" });
      const logins = await readOpenAILogins();
      const cli = await cliSource(ctx, logins);
      const identity = await openaiLoginsIdentity(logins, cli);
      if (enabled) {
        const cliKey = identity === null ? await sharingCliIdentity(logins, cli) : null;
        expectedIdentity.set(ctx, { state: "resolved", identity, cliKey });
      }
      return identity;
    },
  },

  async isAvailable(ctx: QuotaProviderContext): Promise<boolean> {
    // Best-effort: if provider lookup errors, preserve current permissive fallback.
    if (await isCanonicalProviderAvailable({ ctx, providerId: "openai", fallbackOnError: true })) {
      return true;
    }
    // Without an OpenAI alias, an OAuth sign-in or a stored API key counts.
    return (await readOpenAILogins()).some(({ row, oauth }) => oauth || row.value.type === "api");
  },

  matchesCurrentModel(model: string): boolean {
    return modelProviderIncludesAny(model, ["openai", "chatgpt", "codex"]);
  },

  async find(ctx) {
    const currentIntegrationId =
      ctx.config?.currentProviderID ??
      resolveQuotaProviderSessionModelIdentity({ currentModel: ctx.config?.currentModel ?? "" })
        ?.providerId;
    const logins = sortActiveLoginsFirst(await readOpenAILogins(), currentIntegrationId);
    const cli = await cliSource(ctx, logins);
    const expected = expectedIdentity.get(ctx);
    const identityChanged =
      cli?.state === "configured" &&
      expected !== undefined &&
      (expected.state === "failed" ||
        (expected.identity !== null
          ? expected.identity !== (await openaiLoginsIdentity(logins, cli))
          : expected.cliKey !== (await sharingCliIdentity(logins, cli))));
    return { logins, cli, identityChanged };
  },

  async read(ctx, { logins, cli, identityChanged }, signal): Promise<ProviderFetchResult> {
    const options = {
      signal,
      requestTimeoutMs: ctx.config?.requestTimeoutMs,
      showResets: ctx.config?.openaiResetCredits,
    };
    const sharing = logins.find(({ row }) => isTokenSharingLogin(row));
    const match = cli && sharing ? accountMatch(sharing, cli) : undefined;
    // A single unverified result belongs to the CLI alone. Never give it the OpenCode alias.
    const cliOnly = logins.length === 1 && cli?.state === "configured" && match === "unknown";
    let cliRequest: Promise<OpenAIResult> | undefined;
    // Names span every stored account (OAuth and API key) so numbering and the
    // `(active)` marker match the accounts OpenCode actually holds.
    const accounts = await fetchEachLogin({
      providerName: "OpenAI",
      logins: cliOnly
        ? logins.map((login) => ({ ...login, row: { ...login.row, label: "" } }))
        : logins,
      numberUnnamed: (row) => row.value.type === "api",
      async fetchLogin(entry) {
        const { row, oauth: login } = entry;
        if (isTokenSharingLogin(row)) {
          const unavailable = (text: string) => ({ rows: [statusRow(text)], errors: [] });
          if (!cli || cli.state === "missing" || login?.state !== "configured")
            return unavailable(TOKEN_SHARING_STATUS);
          if (cli.state === "unavailable")
            return unavailable(`${TOKEN_SHARING_STATUS}: ${cli.detail}`);
          const verdict = accountMatch(entry, cli);
          if (verdict === "different")
            return unavailable(
              "ChatGPT quota unavailable: the Codex CLI sign-in belongs to a different ChatGPT account. Run `codex login` to switch it.",
            );
          if (verdict === "unknown" && !cliOnly)
            return unavailable(
              "ChatGPT quota unavailable: cannot verify the Codex CLI account across multiple OpenAI logins.",
            );
          if (identityChanged)
            return unavailable(
              "Cannot verify the Codex CLI sign-in for this check. Refresh quota.",
            );
          if (cli.expiresAt !== undefined && cli.expiresAt <= Date.now()) {
            return {
              rows: [],
              errors: [fetchError("Codex CLI: Token expired. Run `codex login` to renew it.")],
            };
          }
          cliRequest ??= queryOpenAIQuota({ ...options, auth: cli });
          const result = await cliRequest;
          if (!result.success) {
            const hint = isAuthFailure(result) ? ". Run `codex login` to renew it." : "";
            return {
              rows: [],
              errors: [fetchError(`Codex CLI: ${result.error}${hint}`, result.facts)],
            };
          }
          const plan = result.label.match(/^OpenAI \((.*)\)$/u)?.[1];
          return {
            rows: quotaWindowRows(result),
            errors: [],
            accountLabel: boundedOpenAIAccountLabel(row.label, plan, "Codex CLI"),
            fallbackName: `OpenAI (Codex CLI${plan ? `, ${plan}` : ""})`,
          };
        }
        if (row.value.type === "api") {
          if (row.resolveError !== undefined) {
            return {
              rows: [],
              errors: [{ message: `OpenAI API key could not be read: ${row.resolveError}` }],
            };
          }
          // ChatGPT's usage endpoint only accepts OAuth credentials, so an API-key
          // account reports its lack of ChatGPT quota instead of a quota number.
          return {
            rows: [statusRow("ChatGPT quota unavailable for API key")],
            errors: [],
            accountLabel: boundedOpenAIAccountLabel(row.label, undefined),
          };
        }
        if (!login) return null;
        const result = await queryOpenAIQuota({
          ...options,
          auth: login,
          loginLabel: row.label,
        });
        if (!result.success) return { rows: [], errors: [fetchError(result.error, result.facts)] };
        const plan = result.label.match(/^OpenAI \((.*)\)$/u)?.[1];
        return {
          rows: quotaWindowRows(result),
          errors: [],
          accountLabel: boundedOpenAIAccountLabel(row.label, plan),
          fallbackName: result.label,
        };
      },
    });

    const debug = [
      ...activeLoginStatusDetails(logins),
      ...statusDetailsFromRecord({
        codex_cli_state:
          ctx.config?.openaiCodexCliSource === true ? cli?.state : sharing ? "off" : undefined,
        codex_cli_sign_in: cli?.location,
        codex_cli_account: match,
        codex_cli_expires_at:
          cli?.state === "configured" && cli.expiresAt !== undefined
            ? new Date(cli.expiresAt).toISOString()
            : undefined,
      }),
    ];
    if (accounts.length > 0) return { attempted: true, accounts, debug };
    return { ...(await fetchActiveLoginQuota(options)), debug };
  },
});
