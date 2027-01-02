/**
 * The providers as the store needs them: which ones the server settings turn on and which of
 * those are available, how to ask each one, and who it is signed in as. Every read takes the
 * settings the host holds now. The server can reuse a recent round of availability checks.
 */
import { createHmac, randomBytes } from "node:crypto";
import type {
  QuotaProvider,
  QuotaProviderCacheContext,
  QuotaProviderContext,
} from "../lib/entries.js";
import { externalPrefixes, readExternalSources } from "../lib/external-sources.js";
import { withOpenCodeConfigReadScope } from "../lib/opencode-config-files.js";
import {
  getQuotaProviderDisplayLabel,
  isLiveLocalUsageProviderId,
} from "../lib/provider-metadata.js";
import { exportProviderFromCheck } from "../lib/quota-export.js";
import {
  cloneQuotaProviders,
  QUOTA_PROVIDERS_AGGREGATE_ID,
  type QuotaProviderDefinition,
  selectEligibleQuotaProviderDefinitions,
} from "../lib/quota-providers.js";
import {
  deriveResolvedAuthIdentity,
  isResolvedAuthIdentityKeyDurable,
} from "../lib/resolved-auth-identity.js";
import { createRuntimeProviderIdResolver } from "../lib/runtime-provider-ids.js";
import type { AccountResult } from "../providers/contract.js";
import { getProviders } from "../providers/registry.js";
import type { LoadedSettings, Settings } from "../settings/index.js";
import { offProviderId } from "../settings/schema.js";
import { rowsFromProviderResult } from "./rows.js";
import { matchesQuotaProviderCurrentSelection } from "./selection.js";
import type {
  CheckForExport,
  ProviderIdentity,
  StoreProvider,
  StoreSource,
  StoreSourceRead,
} from "./store.js";
import type { SessionModel } from "./types.js";

export type ProviderSourceHost = {
  /** OpenCode's provider list, for availability and model checks. */
  listProviderIds: () => Promise<string[]>;
  /** The project folder quota is computed for. */
  workspaceRoot: string;
  /** The folder OpenCode runs the session in; see `QuotaProviderContext.locationDirectory`. */
  locationDirectory: string;
  settings: () => LoadedSettings;
  /** CLI filter, including providers discovered outside the registry. */
  onlyProviderId?: string;
  /** The registered providers in display order; `getProviders()` when absent. */
  providers?: () => readonly QuotaProvider[];
};

/** The settings the server reads besides the providers themselves. */
export type ServerSettings = {
  waitForQuotaReset: boolean;
  /** The export file, written after each snapshot change when on. */
  export: { enabled: boolean; path: string };
  /** Quota gauges through the host's OpenTelemetry MeterProvider. */
  telemetry: boolean;
};

export function customRowPrefix(definitionId: string): string {
  return `${QUOTA_PROVIDERS_AGGREGATE_ID}.custom.${definitionId}.`;
}

export function registeredProviders(host: ProviderSourceHost): readonly QuotaProvider[] {
  return host.providers ? host.providers() : getProviders();
}

/** All registered providers except the ids switched off, with custom mapped to its registry id. */
function registryProviderIds(
  providers: readonly QuotaProvider[],
  off: Settings["providers"]["off"],
): string[] {
  return providers.map((provider) => provider.id).filter((id) => !off.includes(offProviderId(id)));
}

/** What every provider reads from the settings when it checks its quota. */
export function providerContext(
  host: ProviderSourceHost,
  loaded: LoadedSettings = host.settings(),
  model?: SessionModel,
): QuotaProviderContext {
  const { settings, fromFile } = loaded;
  const { anthropic, cursor, opencode, openai } = settings.providers;
  return {
    resolveRuntimeProviderIds: createRuntimeProviderIdResolver(host.listProviderIds),
    workspaceRoot: host.workspaceRoot,
    locationDirectory: host.locationDirectory,
    config: {
      anthropicBinaryPath: anthropic.binaryPath,
      cursorPlan: cursor.plan,
      cursorIncludedApiUsd: cursor.includedApiUsd ?? undefined,
      cursorBillingCycleStartDay: cursor.billingCycleStartDay ?? undefined,
      opencodeMonthlyLimit: opencode.monthlyLimitUsd ?? undefined,
      openaiCodexCliSource: openai.codexCliSource,
      openaiResetCredits: openai.resetCredits,
      requestTimeoutMs: settings.providers.checking.requestTimeoutMs,
      requestTimeoutMsConfigured: fromFile.includes("providers.checking.requestTimeoutMs"),
      enabledProviders: registryProviderIds(registeredProviders(host), settings.providers.off),
      quotaProviders: cloneQuotaProviders(settings.providers.custom),
      currentModel: model?.id,
      currentProviderID: model?.providerID,
    },
  };
}

function providerIdsForModel(
  providers: readonly QuotaProvider[],
  ctx: QuotaProviderContext,
  model: SessionModel,
): string[] {
  return providers
    .filter((provider) =>
      matchesQuotaProviderCurrentSelection({
        provider,
        currentModel: model.id,
        currentProviderID: model.providerID,
        enabledProviders: ctx.config.enabledProviders,
        quotaProviders: ctx.config.quotaProviders,
      }),
    )
    .map((provider) => provider.id);
}

/** Row prefixes by provider id, for the providers serving `model` whose rows differ by model. */
function providerRowPrefixesForModel(
  providers: readonly QuotaProvider[],
  ctx: QuotaProviderContext,
  model: SessionModel,
): Record<string, string[]> {
  const serving = new Set(providerIdsForModel(providers, ctx, model));
  const result: Record<string, string[]> = {};
  for (const provider of providers) {
    if (!provider.rowPrefixesForModel || !model.id || !serving.has(provider.id)) continue;
    result[provider.id] = provider.rowPrefixesForModel(model.id);
  }
  return result;
}

/** OpenCode's provider ids; none when its list can't be read. */
async function openCodeProviderIds(ctx: QuotaProviderContext): Promise<ReadonlySet<string>> {
  try {
    return await ctx.resolveRuntimeProviderIds();
  } catch {
    return new Set();
  }
}

/**
 * The custom definitions (rows `customRowPrefix(id)`) that serve `model`; without OpenCode's
 * provider list none can be matched to a model.
 */
function customDefinitionIdsForModel(
  ctx: QuotaProviderContext,
  availableProviderIds: ReadonlySet<string>,
  model: SessionModel,
): string[] {
  return selectEligibleQuotaProviderDefinitions({
    definitions: ctx.config.quotaProviders ?? [],
    availableProviderIds,
    onlyCurrentModel: true,
    currentModel: model.id,
    currentProviderID: model.providerID,
  }).map((definition) => definition.id);
}

/** The quota-providers aggregate needs the custom definitions OpenCode can serve right now. */
async function cacheContextFor(
  provider: QuotaProvider,
  ctx: QuotaProviderContext,
): Promise<QuotaProviderCacheContext> {
  if (provider.id !== QUOTA_PROVIDERS_AGGREGATE_ID) return {};
  return {
    runtimeEligibleQuotaProviders: selectEligibleQuotaProviderDefinitions({
      definitions: ctx.config.quotaProviders ?? [],
      availableProviderIds: await ctx.resolveRuntimeProviderIds(),
    }),
  };
}

/** The signed-in account per the provider's cache policy; null when it can't be told safely. */
async function accountIdentity(
  provider: QuotaProvider,
  ctx: QuotaProviderContext,
  cacheContext: QuotaProviderCacheContext,
): Promise<string | null> {
  const policy = provider.cachePolicy;
  if (!policy || policy.kind === "uncached") return null;
  if (policy.kind === "account-neutral") return "account-neutral";
  try {
    return await policy.resolveIdentity(ctx, cacheContext);
  } catch {
    return null;
  }
}

/** Keys logins while the identity key can't be read; no account is saved then. */
const processLoginKey = randomBytes(32);

/**
 * Each login (a source id: an account number, a credential id, often an email) as an opaque id
 * keyed with the identity key (the install's protected key, or one held in memory where it
 * can't be protected), so the snapshot file and notice ids can't be matched against guessed
 * emails. Without that key no account identity exists either, so the store keeps such rows in
 * memory only, and a key of this process is enough.
 */
export async function keyedLogins(
  providerId: string,
  logins: readonly string[],
): Promise<string[]> {
  return Promise.all(
    logins.map(async (login) => {
      if (!login) return "";
      const keyed = await deriveResolvedAuthIdentity({
        providerId,
        principal: { kind: "stable-id", value: login },
        qualifiers: ["v6-row-login"],
      });
      return (
        keyed ??
        createHmac("sha256", processLoginKey)
          .update(JSON.stringify([providerId, login]))
          .digest("base64url")
      );
    }),
  );
}

/** Only settings that change this provider's answer may separate checks of the same login. */
function providerSettingsKey(
  id: string,
  config: QuotaProviderContext["config"],
  definition?: QuotaProviderDefinition,
): string {
  switch (id) {
    case "anthropic":
      return JSON.stringify([config.anthropicBinaryPath]);
    case "cursor":
      return JSON.stringify([
        config.cursorPlan,
        config.cursorIncludedApiUsd,
        config.cursorBillingCycleStartDay,
      ]);
    case "opencode":
      return JSON.stringify([config.opencodeMonthlyLimit]);
    case "openai":
      return config.openaiResetCredits
        ? JSON.stringify(["reset-credits", !!config.openaiCodexCliSource])
        : config.openaiCodexCliSource
          ? JSON.stringify(["codex-cli"])
          : "";
    case QUOTA_PROVIDERS_AGGREGATE_ID:
      return JSON.stringify(definition ?? config.quotaProviders ?? []);
    default:
      return "";
  }
}

function storeProvider(
  provider: QuotaProvider,
  ctx: QuotaProviderContext,
  checkingMinIntervalMs: number,
  definition?: QuotaProviderDefinition,
): StoreProvider {
  const settingsKey = providerSettingsKey(provider.id, ctx.config, definition);
  let minIntervalMs = definition?.minIntervalMs;
  if (provider.minIntervalMs !== undefined) {
    minIntervalMs = Math.max(provider.minIntervalMs, checkingMinIntervalMs, minIntervalMs ?? 0);
  } else if (isLiveLocalUsageProviderId(provider.id)) {
    // Cursor counts OpenCode's own history: cheap, and stale at once.
    minIntervalMs = 0;
  }
  const cacheContext = () =>
    definition
      ? Promise.resolve({ runtimeEligibleQuotaProviders: [definition] })
      : cacheContextFor(provider, ctx);
  const buildExportPart = (check: CheckForExport, accounts: readonly AccountResult[]) =>
    exportProviderFromCheck({
      ...check,
      providerId: provider.id,
      label: getQuotaProviderDisplayLabel(provider.id),
      customDefinitions: ctx.config.quotaProviders ?? [],
      accounts,
    });
  return {
    id: provider.id,
    ...(definition ? { key: `${provider.id}:${definition.id}` } : {}),
    label: getQuotaProviderDisplayLabel(provider.id),
    ...(minIntervalMs === undefined ? {} : { minIntervalMs }),
    ...(definition
      ? {
          restoreExportPart(snapshot) {
            // The saved rows can predate a failed check; only that check determines source status.
            const answered = snapshot.okAtMs === snapshot.checkedAtMs;
            return buildExportPart({ ...snapshot, checkedAtMs: snapshot.checkedAtMs! }, [
              {
                name: definition.label,
                login: definition.id,
                rows: answered ? snapshot.rows.map((row) => ({ ...row, key: row.id })) : [],
                errors: snapshot.error ? [{ message: "" }] : [],
              },
            ]);
          },
        }
      : {}),
    async identity(): Promise<ProviderIdentity> {
      const account = await accountIdentity(provider, ctx, await cacheContext());
      if (account === null) {
        const scope =
          provider.cachePolicy?.kind === "resolved-auth"
            ? await provider.cachePolicy.resolveScope?.(ctx)
            : undefined;
        return { key: scope ? `${scope}\u001f${settingsKey}` : settingsKey, persist: false };
      }
      // An account keyed in memory only is another one after a reload: its rows stay in memory.
      const persist =
        provider.cachePolicy.kind !== "resolved-auth" || isResolvedAuthIdentityKeyDurable();
      return { key: `${account}\u001f${settingsKey}`, persist };
    },
    async fetch(reason) {
      const request = reason === "manual" ? { ...ctx, manualRefresh: true } : ctx;
      const result = await provider.fetch(request, await cacheContext());
      const fetched = rowsFromProviderResult(provider.id, result);
      const exportPart = (check: CheckForExport) => buildExportPart(check, result.accounts);
      if (fetched.rowLogins) fetched.rowLogins = await keyedLogins(provider.id, fetched.rowLogins);
      if (fetched.emptyLogins)
        fetched.emptyLogins = await keyedLogins(provider.id, fetched.emptyLogins);
      return { ...fetched, buildExportPart: exportPart };
    },
  };
}

/** The store's source: the enabled and available providers, with the settings now. */
export function loadProviderSource(
  host: ProviderSourceHost,
  model?: SessionModel,
): Promise<StoreSource> {
  return withOpenCodeConfigReadScope(() => readProviderSource(host, model));
}

const AVAILABILITY_TTL_MS = 30_000;
const MAX_AVAILABILITY_ENTRIES = 32;

function checkAvailability(providers: QuotaProvider[], ctx: QuotaProviderContext) {
  return Promise.all(
    providers.map(async (provider) => {
      try {
        return await provider.isAvailable(ctx);
      } catch {
        return undefined;
      }
    }),
  );
}

function availabilityReader() {
  type Availability = ReturnType<typeof checkAvailability>;
  type Entry = {
    providers: QuotaProvider[];
    expires?: number;
    result: Availability;
    waiters: number;
  };
  const cache = new Map<string, Entry>();

  function remove(key: string, entry: Entry) {
    if (cache.get(key) === entry) cache.delete(key);
  }

  return (
    providers: QuotaProvider[],
    ctx: QuotaProviderContext,
    scope: string | undefined,
    read?: StoreSourceRead,
  ) => {
    const signal = read?.signal;
    // This read may have timed out while resolving provider scopes.
    signal?.throwIfAborted();
    const key = JSON.stringify([ctx.config.currentProviderID, ctx.config.currentModel, scope]);
    const previous = cache.get(key);
    let entry: Entry;
    if (
      !read?.freshAvailability &&
      previous &&
      (previous.expires === undefined || performance.now() < previous.expires) &&
      providers.length === previous.providers.length &&
      providers.every((provider, index) => provider === previous.providers[index])
    ) {
      entry = previous;
    } else {
      const next: Entry = {
        providers,
        waiters: 0,
        result: checkAvailability(providers, ctx).then((result) => {
          // A failed check is unavailable for this read; let the next read try again.
          if (result.includes(undefined)) remove(key, next);
          else next.expires = performance.now() + AVAILABILITY_TTL_MS;
          return result;
        }),
      };
      cache.delete(key);
      cache.set(key, next);
      if (cache.size > MAX_AVAILABILITY_ENTRIES) cache.delete(cache.keys().next().value!);
      entry = next;
    }

    const { result, expires } = entry;
    if (expires !== undefined) return result;
    entry.waiters++;
    // Keep sharing while another reader is waiting, but drop an abandoned unfinished check.
    const stopSharing = () => {
      if (--entry.waiters === 0 && entry.expires === undefined) remove(key, entry);
    };
    signal?.addEventListener("abort", stopSharing, { once: true });
    return result.finally(() => {
      signal?.removeEventListener("abort", stopSharing);
      if (!signal?.aborted) entry.waiters--;
    });
  };
}

/** Reuse availability checks within one server Location, model and credential source. */
export function createCachedProviderSource(host: ProviderSourceHost) {
  let available = availabilityReader();
  return {
    load(model?: SessionModel, read?: StoreSourceRead) {
      const checks = available;
      return withOpenCodeConfigReadScope(() =>
        readProviderSource(host, model, (providers, ctx, scope) =>
          checks(providers, ctx, scope, read),
        ),
      );
    },
    invalidate() {
      // Even an older source read still waiting for its scopes keeps the old cache.
      available = availabilityReader();
    },
  };
}

async function readProviderSource(
  host: ProviderSourceHost,
  model?: SessionModel,
  available: (
    providers: QuotaProvider[],
    ctx: QuotaProviderContext,
    scope: string | undefined,
  ) => ReturnType<typeof checkAvailability> = checkAvailability,
): Promise<StoreSource> {
  const loaded = host.settings();
  const providers = registeredProviders(host);
  const ctx = providerContext(host, loaded, model);
  // Resolve scopes even for unavailable or disabled providers: their absence must belong to
  // the same credential source as their rows. Settings changes keep that source's scope.
  const scopes = await Promise.all(
    providers.map(async (provider) => {
      if (provider.cachePolicy?.kind !== "resolved-auth") return undefined;
      const scope = await provider.cachePolicy.resolveScope?.(ctx);
      return scope === undefined ? undefined : [provider.id, scope];
    }),
  );
  const scoped = scopes.filter((scope) => scope !== undefined);
  const scope = scoped.length ? JSON.stringify(scoped) : undefined;
  const { enabledProviders } = ctx.config;
  const enabled = providers.filter((provider) => enabledProviders.includes(provider.id));
  const availability = await available(enabled, ctx, scope);
  const { config } = ctx;
  const availableProviderIds = config.quotaProviders?.length
    ? await openCodeProviderIds(ctx)
    : new Set<string>();
  const customDefinitions = selectEligibleQuotaProviderDefinitions({
    definitions: config.quotaProviders ?? [],
    availableProviderIds,
  });
  const separateCustomChecks = customDefinitions.some(
    (definition) => definition.minIntervalMs !== undefined,
  );
  const { minIntervalMs } = loaded.settings.providers.checking;
  const external = await readExternalSources(loaded.settings.providers.off, host.onlyProviderId);
  return {
    ...(scope === undefined ? {} : { scope }),
    providers: enabled
      .filter((_, index) => availability[index])
      .flatMap((provider) =>
        provider.id === QUOTA_PROVIDERS_AGGREGATE_ID && separateCustomChecks
          ? customDefinitions.map((definition) =>
              storeProvider(provider, ctx, minIntervalMs, definition),
            )
          : [storeProvider(provider, ctx, minIntervalMs)],
      ),
    minIntervalMs,
    external,
    providerIdsForModel: (model, files = external.providers) => [
      ...providerIdsForModel(providers, ctx, model),
      ...Object.keys(externalPrefixes(files, model)),
    ],
    // A custom definition's rows serve only the models the definition serves.
    rowPrefixesForModel: (model, files = external.providers) => ({
      ...externalPrefixes(files, model),
      ...providerRowPrefixesForModel(providers, ctx, model),
      [QUOTA_PROVIDERS_AGGREGATE_ID]: customDefinitionIdsForModel(
        ctx,
        availableProviderIds,
        model,
      ).map(customRowPrefix),
    }),
  };
}

export async function loadServerSettings(host: ProviderSourceHost): Promise<ServerSettings> {
  const { settings } = host.settings();
  return {
    waitForQuotaReset: settings.providers.checking.waitForQuotaReset,
    export: { enabled: settings.system.exportFile, path: settings.system.exportPath },
    telemetry: settings.system.telemetry,
  };
}
