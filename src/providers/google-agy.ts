import type { DebugDetail } from "../core/types.js";
import { queryAgyCliQuota } from "../lib/agy-cli.js";
import type { QuotaProvider, QuotaProviderContext } from "../lib/entries.js";
import { AGY_AUTH_KEYS, AGY_FLAVOR, compareAgyBuckets } from "../lib/google-agy.js";
import { googleLoginsIdentity, readGoogleLogins } from "../lib/google-oauth-quota.js";
import { parseProviderModelRef } from "../lib/provider-model-matching.js";
import type {
  GoogleAgyAuthSourceKey,
  GoogleAgyQuotaBucket,
  GoogleAgyQuotaSummaryResponse,
} from "../lib/types.js";
import {
  type AccountResult,
  failedAccount,
  FIVE_HOUR,
  keySlug,
  type ProviderRow,
  quotaRow,
  WEEKLY,
} from "./contract.js";
import {
  fetchGoogleProviderQuota,
  type GoogleProviderFlavor,
  isGoogleProviderAvailable,
  remainingCount,
} from "./google-oauth-provider.js";

function formatFamilyLabel(family: string): string {
  if (family === "Gemini Models") return "Gemini";
  if (family === "Claude and GPT models") return "Claude/GPT";
  return family;
}

/**
 * `<family>.<window>`, for example `claude_gpt.weekly`, labelled "Claude/GPT Weekly", with the
 * remaining count when AGY gives one (AGY does not name its unit). The row key is the same for
 * every source, so a row keeps its id, and the user's settings for it, whichever source answered.
 */
function agyRow(
  bucket: GoogleAgyQuotaBucket,
  method: ProviderRow["method"] = "remote_api",
): ProviderRow | undefined {
  const family = formatFamilyLabel(bucket.family);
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
    method,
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

/**
 * The Antigravity CLI's own numbers, when `providers.google-agy.agyCliSource` is on. It is a
 * separate account, named for its source, so its numbers are never read as an OpenCode login's.
 */
const AGY_CLI_ACCOUNT = "Google AGY (Antigravity CLI)";

async function fetchAgyCliQuota(
  ctx: QuotaProviderContext,
): Promise<{ attempted: boolean; accounts: AccountResult[]; debug: DebugDetail[] }> {
  const result = await queryAgyCliQuota({
    requestTimeoutMs: ctx.config?.requestTimeoutMsConfigured
      ? ctx.config.requestTimeoutMs
      : undefined,
  });
  if (!result.success) {
    return {
      attempted: true,
      accounts: [failedAccount(AGY_CLI_ACCOUNT, result.error, result.facts)],
      debug: [{ key: "agy_cli_source", value: "failed" }],
    };
  }
  return {
    attempted: true,
    accounts: [
      {
        name: AGY_CLI_ACCOUNT,
        rows: result.buckets.flatMap((bucket) => agyRow(bucket, "local_cli") ?? []),
        errors: [],
      },
    ],
    debug: [{ key: "agy_cli_source", value: "ready" }],
  };
}

/** An AGY runtime id, or an opencode-antigravity-auth model (`google/antigravity-…`). */
function isAgyModel(model: string): boolean {
  const { providerId, modelId } = parseProviderModelRef(model);
  if (providerId === "google") return modelId.startsWith("antigravity-");
  return (AGY_AUTH_KEYS as readonly string[]).includes(providerId);
}

export const googleAgyProvider: QuotaProvider = {
  id: "google-agy",
  cachePolicy: {
    kind: "resolved-auth",
    resolveIdentity: async (ctx) => {
      // The CLI reports no account of its own, so its rows cannot be told apart from another
      // account's after a sign-out or a switch. With the source on, no identity is claimed and
      // the rows stay in memory, as the store keeps rows whose account can't be told safely.
      if (ctx.config?.googleAgyCliSource) return null;
      return await googleLoginsIdentity(
        AGY_FLAVOR,
        await readGoogleLogins(AGY_FLAVOR, ctx.locationDirectory),
      );
    },
  },

  async isAvailable(ctx: QuotaProviderContext): Promise<boolean> {
    // The Antigravity CLI's own sign-in is a source of AGY quota too, when the settings ask for
    // it. It is then always checked, so that a CLI that is missing or fails says so.
    if (ctx.config?.googleAgyCliSource) return true;
    return await isGoogleProviderAvailable(AGY_PROVIDER, ctx);
  },

  matchesCurrentModel: isAgyModel,

  async fetch(ctx: QuotaProviderContext) {
    const logins = await fetchGoogleProviderQuota(AGY_PROVIDER, ctx);
    if (!ctx.config?.googleAgyCliSource) return logins;
    // The CLI is only asked when OpenCode's own logins have no quota number to show, so a login
    // that already reports one is not answered twice.
    if (logins.accounts.some((account) => account.rows.some((row) => row.type === "quota"))) {
      return logins;
    }
    const cli = await fetchAgyCliQuota(ctx);
    return {
      attempted: logins.attempted || cli.attempted,
      accounts: [...logins.accounts, ...cli.accounts],
      debug: [...logins.debug, ...cli.debug],
    };
  },
};
