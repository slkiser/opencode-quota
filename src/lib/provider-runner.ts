import { AsyncLocalStorage } from "node:async_hooks";
import type { ProviderFetchResult } from "../providers/contract.js";
import type { QuotaProvider, QuotaProviderContext } from "./entries.js";

/** The runner and shared CLI launcher inherit this check's deadline without copying or
 * mutating the shared context that cache policies use as an identity key. */
export const providerSignal = new AsyncLocalStorage<AbortSignal>();

/** Discover credentials once per fetch. A slow lookup must not start work after the deadline. */
export function defineProvider<Found>({
  find,
  read,
  ...provider
}: Omit<QuotaProvider, "fetch"> & {
  find: (ctx: QuotaProviderContext) => Promise<Found>;
  read: (
    ctx: QuotaProviderContext,
    found: Found,
    signal?: AbortSignal,
  ) => Promise<ProviderFetchResult>;
}): QuotaProvider {
  return {
    ...provider,
    async fetch(ctx) {
      const signal = providerSignal.getStore();
      signal?.throwIfAborted();
      const found = await find(ctx);
      signal?.throwIfAborted();
      return read(ctx, found, signal);
    },
  };
}
