import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import { opencodeGlobalConfigDirs, opencodeProjectConfigDirs } from "./paths.js";
async function listLocalPlugins(dir) {
    try {
        await stat(dir);
    }
    catch {
        return [];
    }
    const out = [];
    let entries;
    try {
        entries = await readdir(dir);
    }
    catch {
        return [];
    }
    entries.sort();
    for (const name of entries) {
        if (!/\.(m?[jt]s)$/.test(name))
            continue;
        const full = path.join(dir, name);
        out.push({ id: name.replace(/\.(m?[jt]s)$/, ""), source: "local", path: full });
    }
    return out;
}
function configuredTarget(entry) {
    if (typeof entry === "string")
        return entry;
    if (Array.isArray(entry))
        return typeof entry[0] === "string" ? entry[0] : undefined;
    if (entry && typeof entry === "object") {
        const target = entry.package;
        return typeof target === "string" ? target : undefined;
    }
    return undefined;
}
// OpenCode's own plugin selectors: `*`, `<prefix>.*` and its built-in `opencode.*` ids.
function isSelector(target) {
    return target === "*" || target.endsWith(".*") || target.startsWith("opencode.");
}
function selects(selector, id) {
    return selector === "*" || (selector.endsWith(".*") ? id.startsWith(selector.slice(0, -1)) : selector === id);
}
/** Ids still enabled after replaying the config's add/`-` remove operations in OpenCode's order. */
function enabledIds(targets, local) {
    const known = new Set(local.map((plugin) => plugin.id));
    const enabled = new Set(known);
    for (const target of targets) {
        if (target.startsWith("-")) {
            for (const id of enabled)
                if (selects(target.slice(1), id))
                    enabled.delete(id);
        }
        else if (isSelector(target) || known.has(target)) {
            for (const id of known)
                if (selects(target, id))
                    enabled.add(id);
        }
        else {
            known.add(target);
            enabled.add(target);
        }
    }
    return enabled;
}
/** OpenCode plugins from config + local plugin directories (metadata only). */
export async function collectPlugins(workspaceRoot, config) {
    const targets = [...(config.plugin ?? []), ...(config.plugins ?? [])]
        .map(configuredTarget)
        .filter((target) => !!target);
    const out = [];
    const seen = new Set();
    for (const id of targets) {
        if (id.startsWith("-") || isSelector(id) || seen.has(id))
            continue;
        seen.add(id);
        out.push({ id, source: "npm" });
    }
    const local = [];
    for (const configDir of [...opencodeProjectConfigDirs(workspaceRoot), ...opencodeGlobalConfigDirs()]) {
        for (const p of await listLocalPlugins(path.join(configDir, "plugins"))) {
            local.push(p);
            if (seen.has(p.id))
                continue;
            seen.add(p.id);
            out.push(p);
        }
    }
    const enabled = enabledIds(targets, local);
    return out.filter((plugin) => enabled.has(plugin.id));
}
