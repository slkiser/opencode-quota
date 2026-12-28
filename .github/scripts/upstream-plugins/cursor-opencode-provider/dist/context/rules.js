import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { opencodeConfigDirOverride, opencodeConfigFileNames, opencodeGlobalConfigDirs, opencodeProjectConfigDirs, } from "./paths.js";
function isRecord(value) {
    return !!value && typeof value === "object" && !Array.isArray(value);
}
/**
 * MCP servers by name. OpenCode 1.x puts them directly under `mcp`; 2.x puts
 * them under `mcp.servers` beside `mcp.timeout`, still reads the 1.x form, and
 * lets `mcp.servers` win on a shared name. An entry with a `type` is a server
 * of that name (2.x `normalizeMcp`, `packages/core/src/config/normalize.ts`).
 */
function mcpServers(mcp) {
    if (!isRecord(mcp))
        return {};
    const reserved = (name) => (name === "servers" || name === "timeout")
        && !(isRecord(mcp[name]) && (mcp[name].type === "local" || mcp[name].type === "remote"));
    return {
        ...Object.fromEntries(Object.entries(mcp).filter(([name]) => !reserved(name))),
        ...(reserved("servers") && isRecord(mcp.servers) ? mcp.servers : {}),
    };
}
async function exists(file) {
    try {
        await stat(file);
        return true;
    }
    catch {
        return false;
    }
}
async function readJsonConfig(dir) {
    // An empty path would name the process's working directory.
    if (!dir)
        return {};
    for (const name of opencodeConfigFileNames()) {
        const file = path.join(dir, name);
        if (!(await exists(file)))
            continue;
        try {
            const raw = await readFile(file, "utf-8");
            // Match strings first so comment markers inside URLs/plugin specifiers
            // survive. Remove comments before trailing commas (which may precede one).
            const uncommented = raw.replace(/"(?:\\.|[^"\\])*"|\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g, token => token.startsWith('"') ? token : " ");
            const stripped = uncommented.replace(/"(?:\\.|[^"\\])*"|,\s*(?=[}\]])/g, token => token.startsWith('"') ? token : "");
            const config = JSON.parse(stripped);
            return config.mcp === undefined ? config : { ...config, mcp: mcpServers(config.mcp) };
        }
        catch {
            return {};
        }
    }
    return {};
}
/** Same truthy rule as OpenCode's Flag.OPENCODE_DISABLE_PROJECT_CONFIG. */
export function isProjectConfigDisabled() {
    const value = process.env.OPENCODE_DISABLE_PROJECT_CONFIG?.toLowerCase();
    return value === "true" || value === "1";
}
function mergeConfig(base, overlay) {
    return {
        ...base,
        ...overlay,
        instructions: [...(base.instructions ?? []), ...(overlay.instructions ?? [])],
        // No dedupe: OpenCode applies plugin entries in order, so a repeat after an opt-out re-enables.
        plugin: [...(base.plugin ?? []), ...(overlay.plugin ?? [])],
        plugins: [...(base.plugins ?? []), ...(overlay.plugins ?? [])],
        mcp: { ...(base.mcp ?? {}), ...(overlay.mcp ?? {}) },
        permission: overlay.permission ?? base.permission,
    };
}
/**
 * Merged `opencode.json` / `opencode.jsonc` for MCP server ids, plugin lists,
 * and interaction guidance. Instruction file bodies are not collected here.
 */
export async function loadMergedConfig(workspaceRoot) {
    // Only its MCP servers: a direct tool is named after one, and without the
    // server's name it would be advertised as a host builtin.
    const { mcp } = await readJsonConfig(opencodeConfigDirOverride());
    const globalConfig = await readJsonConfig(opencodeGlobalConfigDirs()[0]);
    if (isProjectConfigDisabled())
        return mergeConfig(globalConfig, { mcp });
    // The bridge supplies native project config roots for an unchanged plugin:
    // The active host's project config directories are supplied by the path bridge; OpenCode defaults to .opencode.
    // Later roots have higher precedence, matching the host's native ordering.
    let projectConfig = await readJsonConfig(workspaceRoot);
    for (const configDir of opencodeProjectConfigDirs(workspaceRoot)) {
        projectConfig = mergeConfig(projectConfig, await readJsonConfig(configDir));
    }
    return mergeConfig(mergeConfig(globalConfig, projectConfig), { mcp });
}
