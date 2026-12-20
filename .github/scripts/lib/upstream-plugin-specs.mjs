export const UPSTREAM_PLUGIN_REFERENCE_ROOT = ".github/scripts/upstream-plugins";

const RAW_UPSTREAM_PLUGIN_SPECS = [
  {
    pluginId: "cursor-opencode-provider",
    packageName: "cursor-opencode-provider",
    distTag: "latest",
    repoOwner: "oakimov",
    repoName: "cursor-opencode-provider",
  },
  {
    pluginId: "opencode-gemini-auth",
    packageName: "opencode-gemini-auth",
    distTag: "latest",
    repoOwner: "jenslys",
    repoName: "opencode-gemini-auth",
  },
  {
    pluginId: "opencode-agy-auth",
    packageName: "@anthonyhaussman/opencode-agy-auth",
    // Track stable OpenCode 2 releases even when a newer alpha is available.
    distTag: "latest",
    repoOwner: "anthonyhaussman",
    repoName: "opencode-agy-auth",
    allowMissingRepositoryMetadata: true,
  },
];

export const UPSTREAM_PLUGIN_SPECS = Object.freeze(
  RAW_UPSTREAM_PLUGIN_SPECS.map((spec) =>
    Object.freeze({
      ...spec,
      repo: `${spec.repoOwner}/${spec.repoName}`,
      referenceDir: `${UPSTREAM_PLUGIN_REFERENCE_ROOT}/${spec.pluginId}`,
    }),
  ),
);

export function getUpstreamPluginSpec(pluginId) {
  return UPSTREAM_PLUGIN_SPECS.find((spec) => spec.pluginId === pluginId) ?? null;
}

export function getUpstreamPluginIssueTitle(pluginId) {
  return `[check] ${pluginId} had update`;
}
