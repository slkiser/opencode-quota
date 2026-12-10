import { antigravityBinary } from "../lib/antigravity-cli.js";
import type { QuotaProvider, QuotaProviderContext } from "../lib/entries.js";
import {
  AGY_AUTH_KEYS,
  AGY_FLAVOR,
  compareAgyBuckets,
  formatAgyFamilyLabel,
} from "../lib/google-agy.js";
import { isAnyProviderIdAvailable } from "../lib/provider-availability.js";
import { parseProviderModelRef } from "../lib/provider-model-matching.js";
import type {
  GoogleAgyAuthSourceKey,
  GoogleAgyQuotaBucket,
  GoogleAgyQuotaSummaryResponse,
} from "../lib/types.js";
import { FIVE_HOUR, keySlug, type ProviderRow, quotaRow, WEEKLY } from "./contract.js";
import { fetchAntigravityCliQuota } from "./google-agy-cli.js";
import {
  fetchGoogleProviderQuota,
  type GoogleProviderFlavor,
  googleCachePolicy,
  isGoogleProviderAvailable,
  remainingCount,
} from "./google-oauth-provider.js";

/**
 * `<family>.<window>`, for example `claude_gpt.weekly`, labelled "Claude/GPT Weekly", with the
 * remaining count when AGY gives one (AGY does not name its unit).
 */
function agyRow(bucket: GoogleAgyQuotaBucket): ProviderRow | undefined {
  const family = formatAgyFamilyLabel(bucket.family);
  const familyKey = keySlug(family);
  if (!familyKey) return undefined;
  const slot = bucket.window === "weekly" ? WEEKLY : FIVE_HOUR;
  const remaining = remainingCount(bucket.remainingAmount, "unit");
  return {
    ...quotaRow({
      key: `${familyKey}.${slot.key}`,
      label: `${family} ${slot.label}`,
      window: slot.window,
      percentRemaining: bucket.percentRemaining,
      resetsAt: bucket.resetTimeIso,
    }),
    ...(remaining ? { remaining } : {}),
  };
}

const AGY_PROVIDER: GoogleProviderFlavor<
  GoogleAgyAuthSourceKey,
  GoogleAgyQuotaSummaryResponse,
  GoogleAgyQuotaBucket
> = {
  quota: AGY_FLAVOR,
  compareBuckets: compareAgyBuckets,
  row: agyRow,
};

/** An AGY runtime id, or an opencode-antigravity-auth model (`google/antigravity-…`). */
function isAgyModel(model: string): boolean {
  const { providerId, modelId } = parseProviderModelRef(model);
  if (providerId === "google") return modelId.startsWith("antigravity-");
  if (providerId === ACP_PROVIDER) return true;
  return (AGY_AUTH_KEYS as readonly string[]).includes(providerId);
}

const ACP_PROVIDER = "antigravity-acp";
const legacyCache = googleCachePolicy(AGY_PROVIDER);

async function agySource(ctx: QuotaProviderContext): Promise<"cli" | "legacy" | undefined> {
  const hasAcp = await isAnyProviderIdAvailable({
    ctx,
    candidateIds: [ACP_PROVIDER],
    fallbackOnError: false,
  });
  if (hasAcp || ctx.config?.currentProviderID === ACP_PROVIDER) return "cli";
  if (await isGoogleProviderAvailable(AGY_PROVIDER, ctx)) return "legacy";
  if (antigravityBinary()) return "cli";
}

export const googleAgyProvider: QuotaProvider = {
  id: "google-agy",
  cachePolicy: {
    kind: "resolved-auth",
    async resolveIdentity(ctx) {
      // CLI quota belongs to the local CLI session. It has no durable OpenCode login identity.
      if ((await agySource(ctx)) === "cli") return null;
      return legacyCache.resolveIdentity(ctx, {});
    },
  },
  async isAvailable(ctx) {
    return (await agySource(ctx)) !== undefined;
  },
  matchesCurrentModel: isAgyModel,
  async fetch(ctx) {
    if ((await agySource(ctx)) !== "cli") return fetchGoogleProviderQuota(AGY_PROVIDER, ctx);
    const account = await fetchAntigravityCliQuota(ctx.config?.requestTimeoutMs);
    return {
      attempted: true,
      accounts: [account],
      debug: [{ key: "quota_source", value: "agy CLI" }],
    };
  },
};
