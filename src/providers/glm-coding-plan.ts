/**
 * Z.ai and Zhipu: one GLM coding plan fetcher with two endpoints. Each key stored in OpenCode
 * is queried as its own account; without stored keys, the key the resolver finds is.
 */

import { httpStatus } from "../core/errors.js";
import { API_KEY_VENDORS, type ApiKeyLoginSpec, readVendorKeys } from "../lib/api-key-resolver.js";
import { sanitizeDisplaySnippet, sanitizeDisplayText } from "../lib/display-sanitize.js";
import type { QuotaProvider, QuotaProviderContext } from "../lib/entries.js";
import { clampPercent } from "../lib/format-utils.js";
import { errorWords, failureFacts, httpFailureCode, requestJson } from "../lib/http.js";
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

type GlmEnvelope = {
  code?: unknown;
  msg?: unknown;
  success?: unknown;
  data?: { limits?: unknown } | null;
  limits?: unknown;
};

/** The customer endpoint's reply: the organizations of the account the key belongs to. */
type GlmCustomerInfo = {
  data?: { organizations?: unknown } | null;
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

/** The headers of a GLM request; a seat's own request names its organization and project. */
function glmHeaders(apiKey: string, team?: GlmTeamProject) {
  return {
    Authorization: apiKey,
    "User-Agent": "OpenCode-Quota-Toast/1.0",
    "Content-Type": "application/json",
    ...(team
      ? {
          "bigmodel-organization": String(team.organizationId ?? ""),
          "bigmodel-project": String(team.projectId ?? ""),
        }
      : {}),
  };
}

/** The reply's `limits`; Z.ai may put them at the top level. */
function glmLimits(endpoint: GlmEndpoint, body: GlmEnvelope): unknown {
  return endpoint.envelope === "zai" ? (body.data?.limits ?? body.limits) : body.data?.limits;
}

/** The personal path's answer to a Team Plan key: the user has no coding plan of their own. */
const NO_CODING_PLAN = /不存在|no coding plan/iu;

/** A Team Plan project (`projectType` 2) with the organization and the project it names. */
type GlmTeamProject = { organizationId: unknown; projectId: unknown };

/** The first Team Plan project among an account's organizations. */
function findTeamProject(organizations: readonly unknown[]): GlmTeamProject | undefined {
  for (const item of organizations) {
    const organization = asRecord(item);
    if (!organization || !Array.isArray(organization.projects)) continue;
    for (const member of organization.projects) {
      const project = asRecord(member);
      if (project?.projectType !== 2) continue;
      return {
        organizationId: project.organizationId ?? organization.organizationId,
        projectId: project.projectId,
      };
    }
  }
  return undefined;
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
  const customer = (info.ok ? info.json : undefined) as GlmCustomerInfo | undefined;
  const organizations = customer?.data?.organizations;
  if (!Array.isArray(organizations)) return undefined;
  const team = findTeamProject(organizations);
  if (!team) return undefined;

  const reply = await requestJson(`${endpoint.url}?type=2`, {
    headers: glmHeaders(apiKey, team),
    secrets: [apiKey],
    timeoutMs: requestTimeoutMs,
  });
  if (!reply.ok) {
    const { failure } = reply;
    return {
      success: false,
      error:
        failure.kind === "http"
          ? `${endpoint.label} Team plan API error ${failure.status}${errorWords(sanitizeDisplaySnippet(failure.detail, 120))}`
          : failure.detail,
      facts: failureFacts(failure),
    };
  }
  const limits = glmLimits(endpoint, reply.json as GlmEnvelope);
  if (!Array.isArray(limits) || limits.length === 0) {
    return { success: false, error: `${endpoint.label} Team plan returned no limits` };
  }
  return { success: true, rows: glmRows(limits as GlmLimit[]) };
}

async function queryGlmRows(
  endpoint: GlmEndpoint,
  apiKey: string,
  requestTimeoutMs?: number,
): Promise<GlmReply> {
  const apiError = `${endpoint.label} API error`;
  const reply = await requestJson(endpoint.url, {
    headers: glmHeaders(apiKey),
    secrets: [apiKey],
    timeoutMs: requestTimeoutMs,
  });
  if (!reply.ok) {
    const { failure } = reply;
    return {
      success: false,
      error:
        failure.kind === "http"
          ? `${apiError} ${failure.status}${errorWords(sanitizeDisplaySnippet(failure.detail, 120))}`
          : failure.detail,
      facts: failureFacts(failure),
    };
  }

  const body = reply.json as GlmEnvelope;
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

  try {
    if (
      endpoint.envelope === "zai" &&
      (body.success === false || (typeof body.code === "number" && body.code >= 400))
    ) {
      const message = typeof body.msg === "string" ? sanitizeDisplayText(body.msg) : "";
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
    return { success: true, rows: glmRows(limits as GlmLimit[]) };
  } catch (error) {
    return {
      success: false,
      error: sanitizeDisplayText(error instanceof Error ? error.message : String(error)),
    };
  }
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
