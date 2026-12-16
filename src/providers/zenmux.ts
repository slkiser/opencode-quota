/**
 * ZenMux: the PAYG credit balance GET https://zenmux.dev/api/v1/management/payg/balance reports.
 * The endpoint accepts only a Management API key (`sk-mgmt-…`), never the model API key, so it
 * is read from ZENMUX_MANAGEMENT_API_KEY or `providers.zenmux.settings.managementApiKey` and
 * never from the OpenCode login.
 */

import { isCanonicalAccountingDecimal } from "../lib/accounting-format.js";
import {
  API_KEY_VENDORS,
  readProviderConfigString,
  readVendorKeys,
} from "../lib/api-key-resolver.js";
import { sanitizeDisplaySnippet, sanitizeDisplayText } from "../lib/display-sanitize.js";
import type { QuotaProvider, QuotaProviderContext } from "../lib/entries.js";
import { errorWords, failureFacts, requestJson } from "../lib/http.js";
import { isRecord, nonEmptyString } from "../lib/json-guards.js";
import { modelProviderIncludesAny } from "../lib/provider-model-matching.js";
import type { QuotaError } from "../lib/types.js";
import { accountingDecimalFromNumber } from "./accounting-decimal.js";
import { vendorKeysPolicy } from "./cache-policies.js";
import { failedAccount, type ProviderFetchResult, type ProviderRow } from "./contract.js";
import { vendorKeyDetails } from "./result-helpers.js";

const LABEL = "ZenMux";
const SPEC = API_KEY_VENDORS.zenmux;
const DEFAULT_BASE_URL = "https://zenmux.ai/api/v1";

/** The balance endpoint on the base URL OpenCode uses for `zenmux` (its model calls). */
function balanceUrl(baseUrl: string | undefined): string {
  const base = (baseUrl?.trim() || DEFAULT_BASE_URL).replace(/\/+$/u, "");
  return `${base}/management/payg/balance`;
}

/**
 * The base URL OpenCode calls: the one in its provider list, else the one its config files set.
 * The terminal command has no running OpenCode, so it reads the config files.
 */
async function openCodeBaseUrl(ctx: QuotaProviderContext): Promise<string | undefined> {
  try {
    const providers = await ctx.client?.config?.providers?.();
    const listed = providers?.data?.providers.find((provider) => provider.id === "zenmux");
    if (listed?.baseURL) return listed.baseURL;
  } catch {
    // A client that cannot list providers falls back to the config files.
  }
  return await readProviderConfigString("zenmux", "baseURL", ctx.locationDirectory);
}
const USER_AGENT = "OpenCode-Quota-Toast/1.0";

const BALANCE_COMPONENTS = [
  ["total_credits", "Balance", "primary"],
  ["top_up_credits", "Topped up", "supplementary"],
  ["bonus_credits", "Bonus", "supplementary"],
] as const;

const MANAGEMENT_KEY_HINT =
  "ZenMux accepts only a Management API key (standard API keys are rejected); set ZENMUX_MANAGEMENT_API_KEY";

type ZenMuxBalance = { success: true; rows: ProviderRow[] };

/** The balance in its currency: total first, then how it was earned. */
function parseZenMuxBalance(payload: unknown): ZenMuxBalance {
  if (!isRecord(payload) || payload.success !== true || !isRecord(payload.data)) {
    throw new Error("ZenMux balance response returned an unexpected response shape");
  }

  const data = payload.data;
  const currency = nonEmptyString(data.currency)?.toUpperCase() ?? "USD";
  const rows: ProviderRow[] = [];
  for (const [field, label, prominence] of BALANCE_COMPONENTS) {
    const value = data[field];
    if (typeof value !== "number" || !Number.isFinite(value)) continue;
    const decimal = accountingDecimalFromNumber(value);
    if (!isCanonicalAccountingDecimal(decimal)) continue;
    rows.push({
      key: field,
      label,
      type: "balance",
      method: "remote_api",
      authority: "provider_reported",
      prominence,
      amount: { decimal, unit: { kind: "currency", code: currency } },
    });
  }
  if (rows.length === 0) {
    throw new Error("ZenMux balance response returned no balance");
  }
  return { success: true, rows };
}

async function queryZenMuxBalance(
  apiKey: string,
  url: string,
  requestTimeoutMs?: number,
): Promise<ZenMuxBalance | QuotaError> {
  const reply = await requestJson(url, {
    method: "GET",
    headers: { Authorization: `Bearer ${apiKey}`, "User-Agent": USER_AGENT },
    secrets: [apiKey],
    timeoutMs: requestTimeoutMs,
  });
  if (!reply.ok) {
    const { failure } = reply;
    const rejectedKey =
      failure.kind === "http" && (failure.status === 401 || failure.status === 403);
    return {
      success: false,
      error: rejectedKey
        ? MANAGEMENT_KEY_HINT
        : failure.kind === "http"
          ? `ZenMux API error ${failure.status}${errorWords(sanitizeDisplaySnippet(failure.detail, 120))}`
          : failure.detail,
      facts: failureFacts(failure),
    };
  }
  try {
    return parseZenMuxBalance(reply.json);
  } catch (err) {
    return {
      success: false,
      error: sanitizeDisplayText(err instanceof Error ? err.message : String(err)),
    };
  }
}

export const zenmuxProvider: QuotaProvider = {
  id: "zenmux",
  // The management balance endpoint rate-limits quota checks separately from model requests.
  minIntervalMs: 300_000,
  cachePolicy: vendorKeysPolicy("zenmux"),

  async isAvailable(ctx: QuotaProviderContext): Promise<boolean> {
    const keys = await readVendorKeys(SPEC, ctx.locationDirectory);
    return keys.envOrConfig !== null;
  },

  matchesCurrentModel(model: string): boolean {
    return modelProviderIncludesAny(model, ["zenmux"]);
  },

  async fetch(ctx: QuotaProviderContext): Promise<ProviderFetchResult> {
    const keys = await readVendorKeys(SPEC, ctx.locationDirectory);
    const debug = vendorKeyDetails(SPEC, keys, ctx.locationDirectory);
    if (!keys.envOrConfig) return { attempted: false, accounts: [], debug };

    const result = await queryZenMuxBalance(
      keys.envOrConfig.key,
      balanceUrl(await openCodeBaseUrl(ctx)),
      ctx.config?.requestTimeoutMs,
    );
    if (!result.success) {
      return {
        attempted: true,
        accounts: [failedAccount(LABEL, result.error, result.facts)],
        debug,
      };
    }
    return { attempted: true, accounts: [{ name: LABEL, rows: result.rows, errors: [] }], debug };
  },
};
