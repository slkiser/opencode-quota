/**
 * Claude Agent `settings.configDir` resolution and display labels, matching OpenCode 2's
 * `claude-agent` config handling (`query-options.ts` `configDirs` and `withoutDefaultFolder`).
 */

import { homedir } from "node:os";
import { join, resolve } from "node:path";

import { asRecord } from "./json-guards.js";
import { readOpenCodeConfigs } from "./opencode-config-files.js";

/** Claude Code's default config folder (`~/.claude`), normalized to NFC. */
export function defaultClaudeConfigDir(): string {
  return resolve(join(homedir(), ".claude")).normalize("NFC");
}

/** Reads `CLAUDE_CONFIG_DIR` from `env`, matching case-insensitively on Windows. */
export function readEnvClaudeConfigDir(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): string | undefined {
  if (env["CLAUDE_CONFIG_DIR"] !== undefined) return env["CLAUDE_CONFIG_DIR"];
  if (platform !== "win32") return undefined;
  for (const [key, value] of Object.entries(env)) {
    if (key.toLowerCase() === "claude_config_dir" && value !== undefined) {
      return value;
    }
  }
  return undefined;
}

/** Whether `dir` resolves to Claude Code's default `~/.claude` folder. */
export function isDefaultClaudeConfigDir(
  dir: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  const normalized = resolve(dir).normalize("NFC");
  const defaultDir = defaultClaudeConfigDir();
  return platform === "win32"
    ? normalized.toLowerCase() === defaultDir.toLowerCase()
    : normalized === defaultDir;
}

/** `settings.configDir` as OpenCode accepts it: one folder path or a list of them. */
function configDirValues(settings: Record<string, unknown>): string[] {
  const value = settings["configDir"];
  const list = Array.isArray(value) ? value : [value];
  return list.filter((item): item is string => typeof item === "string" && item.trim() !== "");
}

function expandConfigDir(rawPath: string): string {
  const trimmed = rawPath.trim();
  const expanded =
    trimmed === "~"
      ? homedir()
      : trimmed.startsWith("~/") || trimmed.startsWith("~\\")
        ? join(homedir(), trimmed.slice(2))
        : trimmed;
  return resolve(expanded).normalize("NFC");
}

function dedupeKey(
  dir: string | undefined,
  envDir: string | undefined,
  defaultDir: string,
  platform: NodeJS.Platform,
): string {
  const effective =
    dir ??
    (envDir === undefined ? defaultDir : envDir === "" ? "" : resolve(envDir).normalize("NFC"));
  return platform === "win32" ? effective.toLowerCase() : effective;
}

/**
 * The Claude config folders OpenCode's Claude Agent uses for `directory`: the provider's
 * `settings.configDir` (else Claude's default) plus every enabled model's own `settings.configDir`.
 *
 * Within each config file, native `providers` overrides legacy `provider`. Higher-priority files
 * override or clear (`null`, `""`, or `[]`) provider-level and per-model `configDir`.
 *
 * `undefined` stands for Claude's default folder (matching OpenCode's `withoutDefaultFolder()`
 * when `CLAUDE_CONFIG_DIR` is unset).
 */
export async function claudeAgentConfigDirs(directory: string): Promise<Array<string | undefined>> {
  let providerDirs: string[] | undefined;
  const modelEntries = new Map<string, { dirs?: string[]; disabled?: boolean }>();

  for (const { config } of await readOpenCodeConfigs(directory)) {
    // Legacy `provider` first, then native `providers` overrides it within the same file.
    for (const key of ["provider", "providers"] as const) {
      const agent = asRecord(asRecord(config[key])?.["claude-agent"]);
      if (!agent) continue;

      const providerSettings = asRecord(agent["settings"]);
      if (
        providerSettings &&
        Object.hasOwn(providerSettings, "configDir") &&
        providerSettings["configDir"] !== undefined
      ) {
        const own = configDirValues(providerSettings);
        providerDirs = own.length > 0 ? own : undefined;
      }

      const models = asRecord(agent["models"]);
      if (!models) continue;
      for (const [modelId, rawModel] of Object.entries(models)) {
        if (rawModel === null) {
          modelEntries.delete(modelId);
          continue;
        }
        const model = asRecord(rawModel);
        if (!model) continue;

        const entry = modelEntries.get(modelId) ?? {};
        if (typeof model["disabled"] === "boolean") {
          entry.disabled = model["disabled"];
        }
        const modelSettings = asRecord(model["settings"]);
        if (
          modelSettings &&
          Object.hasOwn(modelSettings, "configDir") &&
          modelSettings["configDir"] !== undefined
        ) {
          const own = configDirValues(modelSettings);
          entry.dirs = own.length > 0 ? own : undefined;
        }
        modelEntries.set(modelId, entry);
      }
    }
  }

  const envDir = readEnvClaudeConfigDir();
  const defaultDir = defaultClaudeConfigDir();
  const normalizeEntry = (raw: string | undefined): string | undefined => {
    if (raw === undefined) return undefined;
    const expanded = expandConfigDir(raw);
    return envDir === undefined && isDefaultClaudeConfigDir(expanded) ? undefined : expanded;
  };

  const candidates: Array<string | undefined> = [
    ...(providerDirs ?? [undefined]),
    ...[...modelEntries.values()].flatMap((entry) =>
      entry.disabled === true ? [] : (entry.dirs ?? []),
    ),
  ];

  const dirs: Array<string | undefined> = [];
  const seen = new Set<string>();
  for (const candidate of candidates) {
    const normalized = normalizeEntry(candidate);
    const key = dedupeKey(normalized, envDir, defaultDir, process.platform);
    if (seen.has(key)) continue;
    seen.add(key);
    dirs.push(normalized);
  }
  return dirs.length > 0 ? dirs : [undefined];
}

function cleanSegment(segment: string): string {
  const stripped = segment.replace(/^\.+/u, "");
  return stripped || segment;
}

function pathSegments(dir: string): string[] {
  return dir
    .split(/[\\/]+/u)
    .map((segment) => segment.trim())
    .filter(Boolean);
}

/**
 * Clean, collision-safe labels for multiple Claude Agent config folders:
 * - default `~/.claude` folder -> `"default"`
 * - other folders -> basename without leading dots (e.g. `~/.claude-2` -> `"claude-2"`)
 * - colliding folders -> add parent folder names until unique (e.g. `work/claude`, `personal/claude`)
 */
export function claudeAgentFolderLabels(dirs: ReadonlyArray<string | undefined>): string[] {
  const envDir = readEnvClaudeConfigDir();
  const defaultDir = defaultClaudeConfigDir();

  const entries = dirs.map((dir) => {
    const isDefault =
      (dir === undefined && envDir === undefined) ||
      (dir !== undefined && isDefaultClaudeConfigDir(dir));
    const effectiveDir = dir ?? envDir ?? defaultDir;
    const rawSegments = pathSegments(effectiveDir);
    const cleanedSegments = rawSegments.map(cleanSegment);
    return {
      isDefault,
      rawSegments,
      cleanedSegments,
      depth: 1,
      useRaw: false,
      label: isDefault ? "default" : (cleanedSegments.at(-1) ?? "default"),
    };
  });

  const maxDepth = Math.max(1, ...entries.map((entry) => entry.cleanedSegments.length));
  for (let pass = 0; pass <= maxDepth + 1; pass++) {
    const counts = new Map<string, number>();
    for (const entry of entries) {
      const key = entry.label.toLowerCase();
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }

    let changed = false;
    for (const entry of entries) {
      if ((counts.get(entry.label.toLowerCase()) ?? 0) <= 1) continue;
      if (entry.isDefault) continue;

      const segments = entry.useRaw ? entry.rawSegments : entry.cleanedSegments;
      if (entry.depth < segments.length) {
        entry.depth += 1;
        entry.label = segments.slice(-entry.depth).join("/");
        changed = true;
      } else if (!entry.useRaw) {
        entry.useRaw = true;
        entry.depth = Math.min(2, entry.rawSegments.length);
        entry.label = entry.rawSegments.slice(-entry.depth).join("/");
        changed = true;
      }
    }
    if (!changed) break;
  }

  const finalCounts = new Map<string, number>();
  return entries.map((entry) => {
    const key = entry.label.toLowerCase();
    const seen = (finalCounts.get(key) ?? 0) + 1;
    finalCounts.set(key, seen);
    return seen === 1 ? entry.label : `${entry.label} (${seen})`;
  });
}
