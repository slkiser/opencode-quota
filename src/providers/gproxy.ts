/**
 * GProxy quota: one GPROXY gateway's usage report, configured like any other OpenCode API-key
 * provider. The effective OpenCode provider settings (`providers.gproxy.settings`, or the legacy
 * `provider.gproxy.options`) supply the `baseURL` and the optional `quotaMode`, and the fixed
 * usage path resolves against the former. The API key is optional and comes from the common
 * pipeline: `GPROXY_API_KEY`, the provider settings, or a stored API-key login. One reply feeds
 * either the provider summary (`quotaMode: "provider"`, the default) or one account-level quota
 * source per open credential (`quotaMode: "accounts"`).
 */
import axios, { AxiosError, isAxiosError } from "axios";
import { groupBy, map, mean, round } from "lodash-es";
import { ZodError } from "zod";

import type { DebugDetail } from "../core/types.js";
import { LABEL_MAX_CODE_POINTS } from "../core/validate.js";
import {
  API_KEY_VENDORS,
  getApiKeyCheckedPaths,
  readProviderConfigString,
  resolveApiKey,
} from "../lib/api-key-resolver.js";
import type { QuotaProvider, QuotaProviderContext } from "../lib/entries.js";
import {
  boundedGproxyLabel,
  gproxyHttpUsageSchema,
  type OpenAccount,
} from "../lib/gproxy-usage.js";
import { parseRetryAfterMs, REQUEST_TIMEOUT_MS, RequestFailedError } from "../lib/http.js";
import { getCredentialDatabasePaths } from "../lib/opencode-auth.js";
import { modelProviderMatchesRuntimeId } from "../lib/provider-model-matching.js";
import {
  deriveResolvedAuthIdentity,
  type ResolvedAuthIdentity,
} from "../lib/resolved-auth-identity.js";
import {
  failedAccount,
  keySlug,
  quotaRow,
  type AccountResult,
  type ProviderFetchResult,
  type ProviderRow,
} from "./contract.js";
import { simpleApiKeyStatusDetails } from "./result-helpers.js";

/** The label the report and account fallbacks use. */
const LABEL = "GProxy";

const GPROXY_PROVIDER_ID = "gproxy";

/** The fixed usage path, resolved against the configured `baseURL`. */
const USAGE_PATH = "/admin/api/credentials/usage?enabled=true";

/**
 * The reply size cap. A 4.3.0 reply carries the whole usage list in one response, so there is no
 * pagination to split it; the cap only stops an unexpectedly large reply.
 */
const MAX_BYTES = 2 * 1024 * 1024;
const REQUEST_FAILED_MESSAGE = "GProxy usage request failed";

/**
 * The fixed diagnostic for a 403 denial: the facts still carry the status, but the text names only
 * the remedy. It carries no reply body, quota URL or key, so a denied reply never leaks either.
 */
const DENIED_MESSAGE =
  "GPROXY denied quota access. If the gateway requires authentication, check that the connection's apiKey has management permission and access to the required GPROXY scope.";

/**
 * One private client for every GProxy request: the Node HTTP adapter with no redirects, the reply
 * size cap, JSON replies and no proxy from the environment. The request interceptor re-runs the
 * old transport's URL acceptance — a URL with credentials is refused before any request — because
 * Axios would otherwise turn userinfo into Basic auth and drop its own Authorization.
 */
const http = axios.create({
  adapter: "http",
  maxContentLength: MAX_BYTES,
  maxRedirects: 0,
  proxy: false,
  responseType: "json",
  headers: { Accept: "application/json" },
});

http.interceptors.request.use((config) => {
  /* Preserve URL acceptance of old transport before Axios applies Basic auth. */
  void new Request(config.url ?? "");
  return config;
});

/** The one resolved gateway's display layout: the default provider summary or explicit accounts. */
type GproxyQuotaMode = "provider" | "accounts";

/** The one resolved gateway: its usage URL, its optional key, its layout, and where the key was looked for. */
type ResolvedGproxyConnection = {
  quotaUrl: string;
  key: string | null;
  quotaMode: GproxyQuotaMode;
  debug: DebugDetail[];
};

/**
 * The gateway from the standard OpenCode provider configuration: `baseURL` is required and the
 * fixed usage path resolves against it, while the key stays optional so a keyless gateway still
 * works. `quotaMode` selects the display layout and defaults to `provider` when omitted or empty.
 * No `baseURL`, one that cannot carry the usage path, or any `quotaMode` outside the two layouts
 * makes GProxy unavailable without a request.
 */
async function resolveGproxyConnection(
  ctx: QuotaProviderContext,
): Promise<ResolvedGproxyConnection | null> {
  const directory = ctx.locationDirectory;
  const [baseURL, configuredMode, auth] = await Promise.all([
    readProviderConfigString(GPROXY_PROVIDER_ID, "baseURL", directory),
    readProviderConfigString(GPROXY_PROVIDER_ID, "quotaMode", directory),
    resolveApiKey(API_KEY_VENDORS.gproxy, directory),
  ]);
  if (!baseURL) return null;
  // Only the two layouts exist. `readProviderConfigString` already folds omitted and empty values
  // into undefined, so anything else that is not a layout makes GProxy unavailable.
  if (
    configuredMode !== undefined &&
    configuredMode !== "provider" &&
    configuredMode !== "accounts"
  ) {
    return null;
  }
  const quotaUrl = URL.parse(USAGE_PATH, baseURL);
  if (quotaUrl === null) return null;
  return {
    quotaUrl: quotaUrl.href,
    key: auth?.key ?? null,
    quotaMode: configuredMode ?? "provider",
    debug: simpleApiKeyStatusDetails({
      configured: auth !== null,
      source: auth?.source ?? null,
      checkedPaths: getApiKeyCheckedPaths(API_KEY_VENDORS.gproxy, directory),
      credentialDatabasePaths: getCredentialDatabasePaths(),
    }),
  };
}

/** A quota-bearing row carrying a text instead of a percent. */
function textRow(fields: { key: string; label: string; text: string }): ProviderRow {
  return {
    key: fields.key,
    label: fields.label,
    type: "quota",
    method: "remote_api",
    authority: "provider_reported",
    prominence: "primary",
    text: fields.text,
  };
}

/** A row label from a `windowId`: the cleaned id within the limit, else its slug, else a fallback. */
function windowLabel(windowId: string): string {
  return boundedGproxyLabel(windowId, LABEL_MAX_CODE_POINTS, keySlug(windowId) || "Window");
}

/** One row per open window of an account: a quota row or a "No sample"/"malformed" text row. */
function accountWindowsToRows(account: OpenAccount): ProviderRow[] {
  return account.windows.map(({ key, windowId, sample }) => {
    const label = windowLabel(windowId);
    switch (sample.kind) {
      case "value":
        return quotaRow({
          key,
          label,
          percentRemaining: round(sample.remaining),
          resetsAt: sample.resetsAt,
        });
      case "none":
        return textRow({ key, label, text: "No sample" });
      default:
        return textRow({ key, label, text: "malformed" });
    }
  });
}

/**
 * `accounts` mode: one AccountResult per non-empty account, named by its sanitized credential
 * label. The two-element login keeps identities compatible with the former workaround connection
 * whose id is `gproxy`.
 */
function individualAccounts(accounts: readonly OpenAccount[]): AccountResult[] {
  return accounts
    .filter((account) => account.windows.length > 0)
    .map((account) => ({
      name: boundedGproxyLabel(account.credential.label ?? "", LABEL_MAX_CODE_POINTS, "Account"),
      login: JSON.stringify([GPROXY_PROVIDER_ID, account.credential.id]),
      rows: accountWindowsToRows(account),
      errors: [],
    }));
}

/**
 * `provider` mode: a row per `windowId` seen across its credentials. A window with at least one
 * valid sample becomes a standard quota row carrying the mean remaining quota rounded to the
 * nearest whole percent; missing and malformed samples stay out of the mean. A window without any
 * valid sample remains a text row counting it. No reset time: credentials of one window can reset
 * apart.
 */
function summarizeWindows(accounts: readonly OpenAccount[]): ProviderRow[] {
  const groups = groupBy(
    accounts.flatMap(({ windows }) => windows),
    ({ key }) => key,
  );

  // The `window.` prefix keeps even numeric ids in first-appearance order.
  return map(groups, (windows, key) => {
    const label = windowLabel(windows[0].windowId);
    const remaining = windows.flatMap(({ sample }) =>
      sample.kind === "value" ? [sample.remaining] : [],
    );
    if (remaining.length === 0) {
      return textRow({ key, label, text: `${windows.length} without a sample` });
    }
    return quotaRow({
      key,
      label,
      percentRemaining: round(mean(remaining)),
    });
  });
}

/**
 * The layout switch for the one reply: `provider` mode returns a single AccountResult named
 * `GProxy` whose rows summarize the whole report; its one-element login can't collide with an
 * account's two-element login. `accounts` mode returns one AccountResult per non-empty account.
 */
function gproxyAccounts(
  accounts: readonly OpenAccount[],
  quotaMode: GproxyQuotaMode,
): AccountResult[] {
  if (quotaMode === "accounts") return individualAccounts(accounts);
  return [
    {
      name: LABEL,
      login: JSON.stringify([GPROXY_PROVIDER_ID]),
      rows: summarizeWindows(accounts),
      errors: [],
    },
  ];
}

/**
 * The kept vocabulary of an Axios failure: with a reply, only its status and Retry-After survive
 * (401 is `login_expired`, 429 `rate_limited`, 403 gets the fixed denial text, any other status
 * `provider_error`); without one, a cancelled request is `timeout`, a reply past the cap or a
 * body Axios could not form `bad_response`, and anything else `network`. The raw error, message,
 * config, request, cause and reply body never ride along.
 */
function mapAxiosError(error: unknown): RequestFailedError {
  const axiosError = isAxiosError(error) ? error : undefined;
  const response = axiosError?.response;
  if (response) {
    const { status, headers } = response;
    const retryAfter: unknown = headers["retry-after"];
    const now = Date.now();
    const waitMs = parseRetryAfterMs(typeof retryAfter === "string" ? retryAfter : null, now);
    const facts = {
      status,
      ...(waitMs === undefined ? {} : { retryAtMs: now + waitMs }),
    };

    switch (status) {
      case 401:
        return new RequestFailedError(REQUEST_FAILED_MESSAGE, {
          code: "login_expired",
          ...facts,
        });
      case 403:
        return new RequestFailedError(DENIED_MESSAGE, {
          code: "provider_error",
          ...facts,
        });
      case 429:
        return new RequestFailedError(REQUEST_FAILED_MESSAGE, {
          code: "rate_limited",
          ...facts,
        });
      default:
        return new RequestFailedError(REQUEST_FAILED_MESSAGE, {
          code: "provider_error",
          ...facts,
        });
    }
  }
  switch (axiosError?.code) {
    case AxiosError.ERR_CANCELED:
      return new RequestFailedError(REQUEST_FAILED_MESSAGE, { code: "timeout" });
    case AxiosError.ERR_BAD_RESPONSE:
      return new RequestFailedError(REQUEST_FAILED_MESSAGE, { code: "bad_response" });
    default:
      return new RequestFailedError(REQUEST_FAILED_MESSAGE, { code: "network" });
  }
}

/**
 * One request for the resolved gateway: the fixed full URL, no Authorization at all without a key
 * and the trimmed key as a literal Bearer otherwise, and one deadline for the whole transaction,
 * the body read included.
 */
async function fetchTarget(
  { key, quotaUrl }: ResolvedGproxyConnection,
  timeoutMs = REQUEST_TIMEOUT_MS,
): Promise<OpenAccount[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await http
      .get<unknown>(quotaUrl, {
        signal: controller.signal,
        headers: { Authorization: key === null ? undefined : `Bearer ${key}` },
      })
      .then(({ data }) => gproxyHttpUsageSchema.parse(data))
      .catch((error: unknown): never => {
        if (error instanceof ZodError) {
          throw new RequestFailedError(REQUEST_FAILED_MESSAGE, { code: "bad_response" });
        } else {
          throw mapAxiosError(error);
        }
      });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The cache identity of the resolved gateway: its key when one resolves, else the quota URL
 * itself, with the quota URL and the layout as qualifiers, so neither another endpoint, another
 * layout, nor another key for this one ever shares it. Null without a usable `baseURL`, which
 * leaves the store its own key.
 */
async function resolveCacheIdentity(
  ctx: QuotaProviderContext,
): Promise<ResolvedAuthIdentity | null> {
  const connection = await resolveGproxyConnection(ctx);
  if (!connection) return null;
  return deriveResolvedAuthIdentity({
    providerId: GPROXY_PROVIDER_ID,
    // Without a key the quota URL is the stable id, so a key equal to a URL can never collide
    // with it: `principal.kind` joins the hash.
    principal:
      connection.key === null
        ? { kind: "stable-id", value: connection.quotaUrl }
        : { kind: "credential", value: connection.key },
    qualifiers: [connection.quotaUrl, connection.quotaMode],
  });
}

async function isGproxyAvailable(ctx: QuotaProviderContext): Promise<boolean> {
  return (await resolveGproxyConnection(ctx)) !== null;
}

async function fetchGproxyQuota(ctx: QuotaProviderContext): Promise<ProviderFetchResult> {
  // No request unless this provider is enrolled, so auto mode stays quiet when it is off.
  if (!ctx.config.enabledProviders.includes(GPROXY_PROVIDER_ID)) {
    return { attempted: false, accounts: [], debug: [] };
  }

  const connection = await resolveGproxyConnection(ctx);
  if (!connection) return { attempted: false, accounts: [], debug: [] };

  try {
    const accounts = await fetchTarget(connection, ctx.config.requestTimeoutMs);
    const results = gproxyAccounts(accounts, connection.quotaMode);
    // An answer with no rows of any account clears the last rows without an error.
    if (results.every((account) => account.rows.length === 0)) {
      return { attempted: true, accounts: [], empty: true, debug: connection.debug };
    }
    return { attempted: true, accounts: results, debug: connection.debug };
  } catch (error) {
    const failure =
      error instanceof RequestFailedError
        ? error
        : new RequestFailedError(REQUEST_FAILED_MESSAGE, { code: "network" });
    return {
      attempted: true,
      accounts: [failedAccount(LABEL, failure.message, failure.facts)],
      debug: connection.debug,
    };
  }
}

export const gproxyProvider: QuotaProvider = {
  id: GPROXY_PROVIDER_ID,
  cachePolicy: {
    kind: "resolved-auth",
    resolveIdentity: resolveCacheIdentity,
  },
  isAvailable: isGproxyAvailable,
  matchesCurrentModel(model) {
    return modelProviderMatchesRuntimeId(model, GPROXY_PROVIDER_ID);
  },
  fetch: fetchGproxyQuota,
};
