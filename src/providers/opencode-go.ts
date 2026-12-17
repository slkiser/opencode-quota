import { createHash } from "node:crypto";

import type { DebugDetail } from "../core/types.js";
import {
  API_KEY_VENDORS,
  hasVendorKey,
  readVendorKeys,
  type VendorKeys,
} from "../lib/api-key-resolver.js";
import type { QuotaProvider, QuotaProviderContext } from "../lib/entries.js";
import { selectConnectionCredentialRows } from "../lib/opencode-auth.js";
import {
  consoleLoginIdentity,
  consoleSignInFailure,
  resolveOpenCodeConsoleAuth,
} from "../lib/opencode-console-auth.js";
import { queryOpenCodeGoConsoleStatus, queryOpenCodeGoQuota } from "../lib/opencode-go.js";
import { isCanonicalProviderAvailable } from "../lib/provider-availability.js";
import { normalizeQuotaProviderId } from "../lib/provider-metadata.js";
import { composeResolvedAuthIdentities } from "../lib/resolved-auth-identity.js";
import type { OpenCodeGoResult, OpenCodeGoWindowKey } from "../lib/types.js";
import { vendorKeysIdentity } from "./cache-policies.js";
import {
  type FetchError,
  FIVE_HOUR,
  fetchError,
  MONTHLY,
  type ProviderFetchResult,
  type ProviderRow,
  quotaRow,
  WEEKLY,
} from "./contract.js";
import { fetchStoredKeys } from "./key-vendor.js";
import { vendorKeyDetails, vendorKeyState } from "./result-helpers.js";

const LABEL = "OpenCode Go";
const OPENCODE_GO_AUTH = API_KEY_VENDORS["opencode-go"];
const OPENCODE_GO_WINDOW_ORDER: OpenCodeGoWindowKey[] = ["rolling", "weekly", "monthly"];
const OPENCODE_GO_SLOTS = { rolling: FIVE_HOUR, weekly: WEEKLY, monthly: MONTHLY } as const;
const NOT_SUBSCRIBED_DETAIL = { key: "opencode_go_state", value: "not_subscribed" };

type LoginOutcome =
  | { state: "success"; rows: ProviderRow[] }
  | { state: "empty" }
  | { state: "failure"; error: FetchError };

type Subscription =
  | { state: "unknown" }
  | { state: "checking"; result: Promise<LoginOutcome> }
  | { state: "subscribed" }
  | { state: "not-subscribed"; retryAt: number };

const subscriptions = new Map<string, Subscription>();
const SUBSCRIPTION_RETRY_MS = 5 * 60_000;

export function __resetOpenCodeGoNotSubscribedForTests(): void {
  subscriptions.clear();
}

function fingerprintCredential(apiKey: string): string {
  return createHash("sha256").update(apiKey).digest("hex");
}

function retainCurrentCredentialFingerprints(current: ReadonlySet<string>): void {
  for (const fingerprint of subscriptions.keys()) {
    if (!current.has(fingerprint)) subscriptions.delete(fingerprint);
  }
}

/**
 * Go's one key list. `opencode` is a legacy alias of the `opencode-go` integration in the
 * credential database (see API_KEY_VENDORS). Alias rows must not become additional
 * connections: prefer native rows and collapse rows holding the same credential (e.g. Zen + Go
 * sharing a workspace key). Console OAuth credentials cannot authorize this API and are skipped.
 */
async function readGoKeys(directory: string): Promise<VendorKeys> {
  return await readVendorKeys(OPENCODE_GO_AUTH, directory, {
    selectRows: (rows) =>
      selectConnectionCredentialRows(
        rows.filter((row) => row.value.type !== "oauth"),
        "opencode-go",
      ),
  });
}

/** The selected windows of one Go reply, in the order 5h, weekly, monthly. */
function goRows(
  result: Extract<OpenCodeGoResult, { success: true }>,
  selectedWindows: readonly OpenCodeGoWindowKey[],
): ProviderRow[] {
  return OPENCODE_GO_WINDOW_ORDER.filter((window) => selectedWindows.includes(window)).map(
    (window) =>
      quotaRow({
        ...OPENCODE_GO_SLOTS[window],
        percentRemaining: result[window].percentRemaining,
        resetsAt: result[window].resetTimeIso,
        ...(result[window].startTimeIso ? { windowStartedAt: result[window].startTimeIso } : {}),
      }),
  );
}

/** Only a confirmed absence can suppress a background request. A failed probe is retryable. */
async function checkSubscription(apiKey: string, ctx: QuotaProviderContext): Promise<LoginOutcome> {
  const key = fingerprintCredential(apiKey);
  const current = subscriptions.get(key);
  if (current?.state === "checking") return current.result;
  if (current?.state === "not-subscribed" && !ctx.manualRefresh && Date.now() < current.retryAt) {
    return { state: "empty" };
  }
  const result = queryOpenCodeGoQuota(apiKey, {
    requestTimeoutMs: ctx.config.requestTimeoutMs,
  }).then((reply): LoginOutcome => {
    if (reply.success) return { state: "success", rows: goRows(reply, OPENCODE_GO_WINDOW_ORDER) };
    if (reply.notSubscribed) return { state: "empty" };
    return { state: "failure", error: fetchError(reply.error, reply.facts) };
  });
  const checking = { state: "checking", result } as const;
  subscriptions.set(key, checking);
  let next: Subscription = { state: "unknown" };
  try {
    const outcome = await result;
    if (outcome.state === "success") next = { state: "subscribed" };
    if (outcome.state === "empty")
      next = { state: "not-subscribed", retryAt: Date.now() + SUBSCRIPTION_RETRY_MS };
    return outcome;
  } finally {
    // A removed or replaced credential must not be reinserted by a late answer.
    if (subscriptions.get(key) === checking) subscriptions.set(key, next);
  }
}

export const opencodeGoProvider: QuotaProvider = {
  id: "opencode-go",
  cachePolicy: {
    kind: "resolved-auth",
    /**
     * The keys' identity; with a usable Console login, that login and its usable keys together,
     * since Go reads the Console first and falls back to the keys. A key login that is empty or
     * not an API key is left out, so it never hides a Console account switch.
     */
    async resolveIdentity(ctx) {
      const keys = await readVendorKeys(OPENCODE_GO_AUTH, ctx.locationDirectory);
      const consoleAuth = await resolveOpenCodeConsoleAuth();
      if (consoleAuth.state !== "configured") return await vendorKeysIdentity("opencode-go", keys);
      const consoleIdentity = await consoleLoginIdentity("opencode-go", consoleAuth.credential);
      if (!consoleIdentity) return null;
      const usableKeysIdentity = await vendorKeysIdentity("opencode-go", {
        ...keys,
        logins: keys.logins.filter((login) => login.auth.state === "configured"),
      });
      return await composeResolvedAuthIdentities({
        providerId: "opencode-go",
        identities: usableKeysIdentity ? [consoleIdentity, usableKeysIdentity] : [consoleIdentity],
      });
    },
  },

  async isAvailable(ctx: QuotaProviderContext): Promise<boolean> {
    // OpenCode lists opencode-go only for an account with Go access, so a Console sign-in
    // without Go adds no Go line. A key works without the listing.
    const listed = await isCanonicalProviderAvailable({
      ctx,
      providerId: "opencode-go",
      fallbackOnError: false,
    });
    if (listed) return true;
    if (vendorKeyState(await readGoKeys(ctx.locationDirectory)).state === "configured") return true;
    subscriptions.clear();
    return false;
  },

  matchesCurrentModel(model: string): boolean {
    const [provider] = model.toLowerCase().split("/", 2);
    return normalizeQuotaProviderId(provider) === "opencode-go";
  },

  async fetch(ctx: QuotaProviderContext): Promise<ProviderFetchResult> {
    const windows = OPENCODE_GO_WINDOW_ORDER;
    const selectedWindowsDetail = { key: "selected_windows", value: windows.join(",") };
    const consoleAuth = await resolveOpenCodeConsoleAuth();

    if (consoleAuth.state === "none") {
      const keys = await readGoKeys(ctx.locationDirectory);
      return await fetchWithApiKey(ctx, keys, [
        ...vendorKeyDetails(OPENCODE_GO_AUTH, keys, ctx.locationDirectory),
        selectedWindowsDetail,
      ]);
    }

    let consoleError: string;
    let consoleFailure: FetchError;
    if (consoleAuth.state === "configured") {
      const consoleResult = await queryOpenCodeGoConsoleStatus(consoleAuth.credential, {
        requestTimeoutMs: ctx.config.requestTimeoutMs,
      });
      if (consoleResult.success) {
        return {
          attempted: true,
          accounts: [
            { name: LABEL, login: "console:go", rows: goRows(consoleResult, windows), errors: [] },
          ],
          debug: [
            { key: "console_auth_state", value: "configured" },
            { key: "go_source", value: "console" },
            selectedWindowsDetail,
          ],
        };
      }
      if (consoleResult.notSubscribed === true) {
        return {
          attempted: true,
          accounts: [],
          empty: true,
          debug: [
            { key: "console_auth_state", value: "configured" },
            NOT_SUBSCRIBED_DETAIL,
            selectedWindowsDetail,
          ],
        };
      }
      consoleError = consoleResult.error;
      consoleFailure = fetchError(consoleError, consoleResult.facts);
    } else {
      // OpenCode refreshes the Console token when it is read, so an expired one is rare.
      const failure = consoleSignInFailure(consoleAuth);
      consoleError = failure.detail;
      consoleFailure = { message: failure.message };
    }

    // The Console request or sign-in failed, or the sign-in expired: fall back to the API-key
    // path and surface the console error in diagnostics. Without an API key the failure is Go's
    // one error row.
    const keys = await readGoKeys(ctx.locationDirectory);
    return await fetchWithApiKey(
      ctx,
      keys,
      [
        ...vendorKeyDetails(OPENCODE_GO_AUTH, keys, ctx.locationDirectory),
        { key: "console_auth_state", value: consoleAuth.state },
        { key: "console_error", value: consoleError },
        { key: "go_source", value: "legacy_key" },
        selectedWindowsDetail,
      ],
      consoleFailure,
    );
  },
};

/**
 * The API-key path. `consoleFailure` is set when the Console sign-in or its request failed;
 * without an API key it becomes Go's one error row.
 */
async function fetchWithApiKey(
  ctx: QuotaProviderContext,
  keys: VendorKeys,
  debug: DebugDetail[],
  consoleFailure?: FetchError,
): Promise<ProviderFetchResult> {
  // Keys without a Go plan mean nothing to show, unless the Console failed: then its failure is
  // Go's one error row, so the Console's last rows stay.
  const notSubscribed: ProviderFetchResult = consoleFailure
    ? {
        attempted: true,
        accounts: [{ name: LABEL, rows: [], errors: [consoleFailure] }],
        debug: [...debug, NOT_SUBSCRIBED_DETAIL],
      }
    : { attempted: true, accounts: [], empty: true, debug: [...debug, NOT_SUBSCRIBED_DETAIL] };

  if (!keys.envOrConfig) {
    const storedKeys = keys.logins.flatMap(({ auth }) =>
      auth.state === "configured" ? [auth.apiKey] : [],
    );
    retainCurrentCredentialFingerprints(new Set(storedKeys.map(fingerprintCredential)));
    if (!hasVendorKey(keys)) {
      return consoleFailure
        ? {
            attempted: true,
            accounts: [{ name: LABEL, rows: [], errors: [consoleFailure] }],
            debug,
          }
        : { attempted: false, accounts: [], debug };
    }

    // Keep an empty login through normalization when a different key failed.
    const { accounts } = await fetchStoredKeys({
      providerName: LABEL,
      keys,
      brokenFirst: true,
      async fetchKey(apiKey) {
        const outcome = await checkSubscription(apiKey, ctx);
        switch (outcome.state) {
          case "success":
            return { rows: outcome.rows, errors: [] };
          case "empty":
            return { empty: true, rows: [], errors: [] };
          case "failure":
            return { rows: [], errors: [outcome.error] };
        }
      },
    });
    if (accounts.every((account) => account.empty) && storedKeys.length > 0) {
      return consoleFailure
        ? { ...notSubscribed, accounts: [...notSubscribed.accounts, ...accounts] }
        : notSubscribed;
    }
    return { attempted: true, accounts, debug };
  }

  const apiKey = keys.envOrConfig.key;
  retainCurrentCredentialFingerprints(new Set([fingerprintCredential(apiKey)]));
  const outcome = await checkSubscription(apiKey, ctx);
  if (outcome.state === "empty") return notSubscribed;
  if (outcome.state === "failure") {
    return {
      attempted: true,
      accounts: [{ name: LABEL, rows: [], errors: [outcome.error] }],
      debug: [...debug, { key: "live_fetch_error", value: outcome.error.message }],
    };
  }

  return {
    attempted: true,
    accounts: [{ name: LABEL, rows: outcome.rows, errors: [] }],
    debug,
  };
}
