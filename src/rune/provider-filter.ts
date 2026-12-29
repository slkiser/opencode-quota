import { searchSettings } from "../settings/search.js";

export type ProviderLabel = { id: string; label: string };

/**
 * Provider and custom-provider row keys that match `query`, in their original order. A `reveal`
 * row key (from Settings' own search) stays visible while a local filter hides it.
 */
export function filterProviderKeys(
  providers: readonly ProviderLabel[],
  custom: readonly ProviderLabel[],
  query: string,
  reveal?: string,
): { keys: string[]; total: number } {
  const entries = [
    ...providers.map((provider) => ({
      rowKey: "provider." + provider.id,
      searchable: {
        id: "provider." + provider.id,
        title: provider.label,
        key: provider.id,
        keywords: [provider.id],
      },
    })),
    ...custom.map((entry) => ({
      rowKey: "custom." + entry.id,
      searchable: {
        id: "custom." + entry.id,
        title: entry.label,
        key: entry.id,
        keywords: [entry.id],
      },
    })),
  ];
  const matched = new Set(
    searchSettings(
      entries.map((entry) => entry.searchable),
      query,
    ).map((item) => item.id),
  );
  const filtering = query.trim().length > 0;
  return {
    keys: entries
      .filter((entry) => !filtering || matched.has(entry.rowKey) || entry.rowKey === reveal)
      .map((entry) => entry.rowKey),
    total: entries.length,
  };
}
