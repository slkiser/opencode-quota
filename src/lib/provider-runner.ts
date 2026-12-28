import type { ProviderFetchResult } from "../providers/contract.js";
import type { QuotaProvider, QuotaProviderContext } from "./entries.js";
import { providerSignal } from "./http.js";

export { providerSignal };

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
