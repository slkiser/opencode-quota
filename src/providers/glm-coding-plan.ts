/**
 * Z.ai and Zhipu: one GLM coding plan fetcher with two endpoints. Each key stored in OpenCode
 * is queried as its own account; without stored keys, the key the resolver finds is.
 */

import { httpStatus } from "../core/errors.js";
import { secretValuesRedactor } from "../core/redact.js";
import { API_KEY_VENDORS, type ApiKeyLoginSpec, readVendorKeys } from "../lib/api-key-resolver.js";
import { sanitizeDisplaySnippet, sanitizeDisplayText } from "../lib/display-sanitize.js";
import type { QuotaProvider, QuotaProviderContext } from "../lib/entries.js";
import { clampPercent } from "../lib/format-utils.js";
import {
  errorWords,
  failureFacts,
  httpFailureCode,
  type RequestFailure,
  requestJson,
} from "../lib/http.js";
import { asRecord, isRecord } from "../lib/json-guards.js";
import type { QuotaError } from "../lib/types.js";
import { vendorKeysPolicy } from "./cache-policies.js";
import {
  FIVE_HOUR,
  failedAccount,
  fetchError,
  type ProviderFetchResult,
  type ProviderRow,
  WEEKLY,
  windowRows,
} from "./contract.js";
import { fetchStoredKeys, isKeyVendorAvailable } from "./key-vendor.js";
import { vendorKeyDetails } from "./result-helpers.js";

/** One GLM coding plan endpoint: Z.ai (global) or Zhipu (China). */
type GlmEndpoint = {
  label: string;
  url: string;
  auth: ApiKeyLoginSpec;
  /** Z.ai also reports errors in a 200 reply and may put `limits` at the top level. */
  envelope: "zai" | "zhipu";
};

const GLM_ENDPOINTS: Readonly<Record<"zai" | "zhipu", GlmEndpoint>> = {
  zai: {
    label: "Z.ai",
    url: "https://api.z.ai/api/monitor/usage/quota/limit",
    auth: API_KEY_VENDORS.zai,
    envelope: "zai",
  },
  zhipu: {
    label: "Zhipu",
    url: "https://bigmodel.cn/api/monitor/usage/quota/limit",
    auth: API_KEY_VENDORS.zhipu,
    envelope: "zhipu",
  },
};

/** One entry of the reply's `limits`: unit 3 is the 5h window, unit 6 the week. */
type GlmLimit = {
  type: string;
  unit: number;
  usage: number;
  currentValue?: number;
  percentage: number;
  nextResetTime?: number;
};

type GlmWindow = { percentRemaining: number; resetTimeIso?: string };

type GlmReply = { success: true; rows: ProviderRow[] } | QuotaError;

const MCP = { key: "mcp", label: "MCP", window: "mcp" } as const;

/**
 * The percent left: from exact credit values when a credit limit has them, else reported. The
 * reported one is read first, so a malformed `percentage` fails the reply either way.
 */
function percentRemaining(limit: GlmLimit): number {
  const reported = clampPercent(100 - limit.percentage);
  if (
    limit.type === "CREDIT_LIMIT" &&
    typeof limit.usage === "number" &&
    Number.isFinite(limit.usage) &&
    limit.usage > 0 &&
    typeof limit.currentValue === "number" &&
    Number.isFinite(limit.currentValue) &&
    limit.currentValue >= 0
  ) {
    return clampPercent(((limit.usage - limit.currentValue) / limit.usage) * 100);
  }
  return reported;
}

/** The 5h, weekly and MCP rows of the reply's limits; a later limit of a window wins. */
function glmRows(limits: GlmLimit[]): ProviderRow[] {
  const windows: { fiveHour?: GlmWindow; weekly?: GlmWindow; mcp?: GlmWindow } = {};
  for (const limit of limits) {
    const resetDate = limit.nextResetTime ? new Date(Math.round(limit.nextResetTime)) : null;
    const resetTimeIso =
      resetDate && Number.isFinite(resetDate.valueOf()) && resetDate.valueOf() > 0
        ? resetDate.toISOString()
        : undefined;
    const window = { percentRemaining: percentRemaining(limit), resetTimeIso };

    const isQuotaWindow = limit.type === "TOKENS_LIMIT" || limit.type === "CREDIT_LIMIT";
    if (isQuotaWindow && limit.unit === 3) windows.fiveHour = window;
    else if (isQuotaWindow && limit.unit === 6) windows.weekly = window;
    else if (limit.type === "TIME_LIMIT") windows.mcp = window;
  }
  return windowRows([
    { slot: FIVE_HOUR, value: windows.fiveHour },
    { slot: WEEKLY, value: windows.weekly },
    { slot: MCP, value: windows.mcp },
  ]);
}

/** Printable single-line ASCII characters valid in an HTTP header value. */
const VALID_HEADER_ID = /^[\x20-\x7e]+$/u;

/** A Team Plan project (`projectType` 2) with validated organization and project header values. */
type GlmTeamProject = { organizationId: string; projectId: string };

/** A non-empty single-line printable-ASCII header id, from a trimmed string or finite number. */
function validHeaderId(value: unknown): string | undefined {
  const raw =
    typeof value === "string"
      ? value.trim()
      : typeof value === "number" && Number.isFinite(value)
        ? String(value)
        : "";
  return raw && VALID_HEADER_ID.test(raw) ? raw : undefined;
}

/** The headers of a GLM request; a seat's own request names its organization and project. */
function glmHeaders(apiKey: string, team?: GlmTeamProject) {
  const organizationId = team ? validHeaderId(team.organizationId) : undefined;
  const projectId = team ? validHeaderId(team.projectId) : undefined;
  return {
    Authorization: apiKey,
    "User-Agent": "OpenCode-Quota-Toast/1.0",
    "Content-Type": "application/json",
    ...(organizationId && projectId
      ? {
          "bigmodel-organization": organizationId,
          "bigmodel-project": projectId,
        }
      : {}),
  };
}

/** The reply's `limits`; Z.ai may put them at the top level. */
function glmLimits(endpoint: GlmEndpoint, body: Record<string, unknown>): unknown {
  const data = asRecord(body.data);
  return endpoint.envelope === "zai" ? (data?.limits ?? body.limits) : data?.limits;
}

/** The personal path's answer to a Team Plan key: the user has no coding plan of their own. */
const NO_CODING_PLAN = /不存在\s*coding\s*plan|no\s+coding\s+plan/iu;

/** The first valid Team Plan project among an account's organizations. */
function findTeamProject(organizations: readonly unknown[]): GlmTeamProject | undefined {
  for (const item of organizations) {
    const organization = asRecord(item);
    if (!organization || !Array.isArray(organization.projects)) continue;
    for (const member of organization.projects) {
      const project = asRecord(member);
      if (project?.projectType !== 2) continue;
      const organizationId = validHeaderId(project.organizationId ?? organization.organizationId);
      const projectId = validHeaderId(project.projectId);
      if (!organizationId || !projectId) continue;
      return { organizationId, projectId };
    }
  }
  return undefined;
}

function glmRequestFailure(apiError: string, failure: RequestFailure): GlmReply {
  return {
    success: false,
    error:
      failure.kind === "http"
        ? `${apiError} ${failure.status}${errorWords(sanitizeDisplaySnippet(failure.detail, 120))}`
        : failure.detail,
    facts: failureFacts(failure),
  };
}

type GlmEnvelopeOptions = {
  endpoint: GlmEndpoint;
  body: unknown;
  apiError: string;
  secrets: readonly string[];
  emptyLimitsError?: string;
};

/** Parses one 2xx GLM JSON reply (personal or Team Plan), classifying Z.ai errors and redacting secrets. */
function parseGlmEnvelope({
  endpoint,
  body,
  apiError,
  secrets,
  emptyLimitsError,
}: GlmEnvelopeOptions): GlmReply {
  const redact = secretValuesRedactor(secrets);
  if (!isRecord(body)) return { success: false, error: "Invalid quota data" };
  try {
    if (
      endpoint.envelope === "zai" &&
      (body.success === false || (typeof body.code === "number" && body.code >= 400))
    ) {
      const message = typeof body.msg === "string" ? redact(sanitizeDisplayText(body.msg)) : "";
      const fallback = typeof body.code === "number" ? `${apiError} ${body.code}` : apiError;
      const status = httpStatus(body.code);
      return {
        success: false,
        error: message || fallback,
        ...(status && status >= 400 ? { facts: { code: httpFailureCode(status), status } } : {}),
      };
    }

    const limits = glmLimits(endpoint, body);
    if (!Array.isArray(limits)) return { success: false, error: "Invalid quota data" };
    if (emptyLimitsError && limits.length === 0) {
      return { success: false, error: emptyLimitsError };
    }
    return { success: true, rows: glmRows(limits as GlmLimit[]) };
  } catch (error) {
    return {
      success: false,
      error: redact(sanitizeDisplayText(error instanceof Error ? error.message : String(error))),
    };
  }
}

/**
 * The rows of the key's Team Plan seat. The personal path can't see a seat: `type=2` with the
 * headers of the seat's organization and project reads it, and the key names that project.
 * Nothing when the customer endpoint fails or the key names no team project, so the personal
 * path's own answer stands.
 */
async function queryTeamRows(
  endpoint: GlmEndpoint,
  apiKey: string,
  requestTimeoutMs?: number,
): Promise<GlmReply | undefined> {
  const info = await requestJson(new URL("/api/biz/customer/getCustomerInfo", endpoint.url).href, {
    headers: glmHeaders(apiKey),
    secrets: [apiKey],
    timeoutMs: requestTimeoutMs,
  });
  const customer = info.ok ? asRecord(info.json) : undefined;
  const organizations = asRecord(customer?.data)?.organizations;
  if (!Array.isArray(organizations)) return undefined;
  const team = findTeamProject(organizations);
  if (!team) return undefined;

  const apiError = `${endpoint.label} Team plan API error`;
  const secrets = [apiKey, team.organizationId, team.projectId];
  const reply = await requestJson(`${endpoint.url}?type=2`, {
    headers: glmHeaders(apiKey, team),
    secrets,
    timeoutMs: requestTimeoutMs,
  });
  if (!reply.ok) return glmRequestFailure(apiError, reply.failure);
  return parseGlmEnvelope({
    endpoint,
    body: reply.json,
    apiError,
    secrets,
    emptyLimitsError: `${endpoint.label} Team plan returned no limits`,
  });
}

async function queryGlmRows(
  endpoint: GlmEndpoint,
  apiKey: string,
  requestTimeoutMs?: number,
): Promise<GlmReply> {
  const apiError = `${endpoint.label} API error`;
  const secrets = [apiKey];
  const reply = await requestJson(endpoint.url, {
    headers: glmHeaders(apiKey),
    secrets,
    timeoutMs: requestTimeoutMs,
  });
  if (!reply.ok) return glmRequestFailure(apiError, reply.failure);

  const body = reply.json;
  // A Team Plan key has no plan of its own: its seat is read the team way.
  if (
    isRecord(body) &&
    body.success === false &&
    typeof body.msg === "string" &&
    NO_CODING_PLAN.test(body.msg)
  ) {
    const team = await queryTeamRows(endpoint, apiKey, requestTimeoutMs);
    if (team) return team;
  }

  return parseGlmEnvelope({ endpoint, body, apiError, secrets });
}

async function fetchGlmQuota(
  endpoint: GlmEndpoint,
  ctx: QuotaProviderContext,
): Promise<ProviderFetchResult> {
  const requestTimeoutMs = ctx.config?.requestTimeoutMs;
  const keys = await readVendorKeys(endpoint.auth, ctx.locationDirectory);
  const authDetails = vendorKeyDetails(endpoint.auth, keys, ctx.locationDirectory);
  if (!keys.envOrConfig) {
    const stored = await fetchStoredKeys({
      providerName: endpoint.label,
      keys,
      brokenFirst: false,
      async fetchKey(apiKey) {
        const result = await queryGlmRows(endpoint, apiKey, requestTimeoutMs);
        if (!result.success) return { rows: [], errors: [fetchError(result.error, result.facts)] };
        return { rows: result.rows, errors: [] };
      },
    });
    return { ...stored, debug: authDetails };
  }

  const result = await queryGlmRows(endpoint, keys.envOrConfig.key, requestTimeoutMs);
  if (!result.success) {
    return {
      attempted: true,
      accounts: [failedAccount(endpoint.label, result.error, result.facts)],
      debug: [...authDetails, { key: "live_fetch_error", value: result.error }],
    };
  }
  return {
    attempted: true,
    accounts: [{ name: endpoint.label, rows: result.rows, errors: [] }],
    debug: authDetails,
  };
}

function glmProvider(
  id: "zai" | "zhipu",
  matchesCurrentModel: (model: string) => boolean,
): QuotaProvider {
  const endpoint = GLM_ENDPOINTS[id];
  return {
    id,
    cachePolicy: vendorKeysPolicy(id),

    async isAvailable(ctx: QuotaProviderContext): Promise<boolean> {
      return await isKeyVendorAvailable({
        ctx,
        providerId: id,
        availability: "listed-and-key",
        readKeys: () => readVendorKeys(endpoint.auth, ctx.locationDirectory),
      });
    },

    matchesCurrentModel,

    fetch: (ctx: QuotaProviderContext) => fetchGlmQuota(endpoint, ctx),
  };
}

export const zaiProvider = glmProvider("zai", (model) => {
  const lower = model.toLowerCase();
  const provider = lower.split("/")[0] ?? "";
  return provider.includes("zai") || lower.includes("glm");
});

export const zhipuProvider = glmProvider("zhipu", (model) => {
  const provider = model.toLowerCase().split("/")[0] ?? "";
  return provider.includes("zhipu") || provider === "glm-coding-plan";
});
