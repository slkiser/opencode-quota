/**
 * Claude Agent `settings.configDir` resolution and display labels, matching OpenCode 2's
 * `claude-agent` config handling (`query-options.ts` `configDirs` and `withoutDefaultFolder`).
 */

import { homedir } from "node:os";
import { join, resolve } from "node:path";

import { LABEL_MAX_CODE_POINTS } from "../core/validate.js";
import { sanitizeSingleLineDisplayText } from "./display-sanitize.js";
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

/** Missing settings inherit the previous layer. An explicit empty list uses Claude's own folder. */
function configDirValues(settings: Record<string, unknown> | null): string[] | undefined {
  const value = settings?.["configDir"];
  if (value === undefined) return undefined;
  const list = Array.isArray(value) ? value : [value];
  return list.filter((item): item is string => typeof item === "string");
}

function expandConfigDir(rawPath: string): string {
  const path = rawPath.replace(/\{env:([^}]+)\}/gu, (_, name: string) => process.env[name] ?? "");
  return resolve(path.startsWith("~/") ? join(homedir(), path.slice(2)) : path).normalize("NFC");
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
 * override or clear (`null` or `[]`) provider-level and per-model `configDir`.
 *
 * `undefined` stands for Claude's default folder (matching OpenCode's `withoutDefaultFolder()`
 * when `CLAUDE_CONFIG_DIR` is unset).
 */
export async function claudeAgentConfigDirs(directory: string): Promise<Array<string | undefined>> {
  let providerDirs: string[] | undefined;
  const modelEntries = new Map<string, { dirs?: string[]; disabled?: boolean }>();

  for (const { config } of await readOpenCodeConfigs(directory)) {
    // OpenCode migrates v1 options, then replaces whole providers with same-file v2 entries.
    const native = asRecord(asRecord(config["providers"])?.["claude-agent"]);
    const agent = native ?? asRecord(asRecord(config["provider"])?.["claude-agent"]);
    if (!agent) continue;
    const key = native ? "settings" : "options";
    providerDirs = configDirValues(asRecord(agent[key])) ?? providerDirs;

    for (const [modelId, rawModel] of Object.entries(asRecord(agent["models"]) ?? {})) {
      if (rawModel === null) {
        modelEntries.delete(modelId);
        continue;
      }
      const model = asRecord(rawModel);
      if (!model) continue;

      const entry = modelEntries.get(modelId) ?? {};
      if (typeof model["disabled"] === "boolean") entry.disabled = model["disabled"];
      const dirs = configDirValues(asRecord(model[key]));
      if (dirs !== undefined) entry.dirs = dirs;
      modelEntries.set(modelId, entry);
    }
  }

  const envDir = readEnvClaudeConfigDir();
  const defaultDir = defaultClaudeConfigDir();
  const normalizeEntry = (raw: string | undefined): string | undefined => {
    if (raw === undefined) return undefined;
    const expanded = expandConfigDir(raw);
    return envDir === undefined && isDefaultClaudeConfigDir(expanded) ? undefined : expanded;
  };

  const candidates: Array<string | undefined> = providerDirs?.length
    ? [...providerDirs]
    : [undefined];
  for (const entry of modelEntries.values()) {
    if (entry.disabled || !entry.dirs) continue;
    if (entry.dirs.length === 0) candidates.push(undefined);
    else candidates.push(...entry.dirs);
  }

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
    .map(sanitizeSingleLineDisplayText)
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
    const effectiveDir = dir ?? envDir ?? defaultDir;
    const isDefault = effectiveDir === "~/.claude" || isDefaultClaudeConfigDir(effectiveDir);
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

  // Truncation can introduce new collisions. Reserve even names that occur later in the list.
  const labels = entries.map(({ label }) => boundedLabel(label));
  const reserved = new Set(labels.map((label) => label.toLowerCase()));
  const assigned = new Set<string>();
  return labels.map((label) => {
    let candidate = label;
    if (assigned.has(label.toLowerCase())) {
      let number = 2;
      do {
        candidate = boundedLabel(label, ` (${number++})`);
      } while (reserved.has(candidate.toLowerCase()));
      reserved.add(candidate.toLowerCase());
    }
    assigned.add(candidate.toLowerCase());
    return candidate;
  });
}

function boundedLabel(label: string, suffix = ""): string {
  const points = Array.from(label);
  const limit = LABEL_MAX_CODE_POINTS - suffix.length;
  if (points.length <= limit) return label + suffix;
  return `${points
    .slice(0, limit - 1)
    .join("")
    .trimEnd()}…${suffix}`;
}
