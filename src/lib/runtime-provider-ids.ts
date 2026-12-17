export type RuntimeProviderIdResolver = () => Promise<ReadonlySet<string>>;

export function createRuntimeProviderIdResolver(
  listProviderIds: () => Promise<string[]>,
): RuntimeProviderIdResolver {
  let pending: Promise<ReadonlySet<string>> | undefined;

  return () => {
    pending ??= listProviderIds().then((ids) => new Set(ids));
    return pending;
  };
}
