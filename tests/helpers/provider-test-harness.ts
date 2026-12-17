import { vi } from "vite-plus/test";

import { createRuntimeProviderIdResolver } from "../../src/lib/runtime-provider-ids.js";
import { NO_PROJECT_DIRECTORY } from "./opencode-folders.js";

type ProviderAvailabilityContextOptions = {
  providerIds?: string[];
  providersError?: Error;
  configOverrides?: Record<string, unknown>;
};

export function createProviderAvailabilityContext(
  options: ProviderAvailabilityContextOptions = {},
) {
  const { providerIds = [], providersError, configOverrides = {} } = options;

  const providers = providersError
    ? vi.fn().mockRejectedValue(providersError)
    : vi.fn().mockResolvedValue(providerIds);
  return {
    listProviderIds: providers,
    resolveRuntimeProviderIds: createRuntimeProviderIdResolver(providers),
    locationDirectory: NO_PROJECT_DIRECTORY,
    config: {
      ...configOverrides,
    },
  } as any;
}
