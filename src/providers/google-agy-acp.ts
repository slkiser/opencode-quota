import { access, constants, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import type { QuotaErrorCode } from "../core/types.js";
import type { QuotaProvider } from "../lib/entries.js";
import { asRecord, finiteNumber, nonEmptyString } from "../lib/json-guards.js";
import { isCanonicalProviderAvailable } from "../lib/provider-availability.js";
import { getQuotaProviderRuntimeIds } from "../lib/provider-metadata.js";
import { modelProviderMatchesRuntimeId } from "../lib/provider-model-matching.js";
import {
  envWithCaseInsensitiveOverride,
  envWithTrustedPath,
  isInsideProject,
  isShellLauncherPath,
  listTrustedPathDirectories,
  runQuotaCli,
  untrustedProjectFolders,
} from "../lib/quota-cli.js";
import {
  failedAccount,
  FIVE_HOUR,
  keySlug,
  type ProviderFetchResult,
  WEEKLY,
  type WindowRow,
  windowRows,
} from "./contract.js";
import { agyFamilyLabel, googleAgyProvider } from "./google-agy.js";

const ID = "google-agy-acp";
// Prefer `usage --json` (agy 1.5.22+): when signed out it fails immediately instead of opening
// a browser sign-in flow. Fall back to `-p /usage` only for older 1.5.10–1.5.21 CLIs.
const PRIMARY_USAGE_ARGS = ["usage", "--json"] as const;
const LEGACY_USAGE_ARGS = ["-p", "/usage", "--output-format", "json"] as const;
const UNKNOWN_SUBCOMMAND_PATTERN =
  /\b(unknown|unrecognized|invalid)\b[\s\S]{0,40}\b(command|subcommand|choice)\b|\bunexpected\s+argument\s+["']?usage["']?/iu;
const SIGN_IN_REQUIRED_PATTERN =
  /\b(please sign in|not signed in|authentication required|login required|not authenticated|not logged in)\b/iu;

function windowsFallbackAgyPaths(): string[] {
  const paths: string[] = [];
  const localAppData = process.env.LOCALAPPDATA?.trim();
  const userProfile = process.env.USERPROFILE?.trim();
  if (localAppData) paths.push(path.join(localAppData, "agy", "bin", "agy.exe"));
  if (userProfile) paths.push(path.join(userProfile, ".local", "bin", "agy.exe"));
  return paths;
}

async function resolveAgy(workspace: string) {
  const home = homedir();
  const project = await untrustedProjectFolders(path, workspace, home);
  const inside = (file: string) => isInsideProject(path, project, file);
  const directories = listTrustedPathDirectories(path, process.env.PATH, project);
  const resolved = await Promise.all(
    directories.map((dir) => realpath(dir).catch(() => undefined)),
  );
  const trusted = resolved.filter((dir): dir is string => !!dir && !inside(dir));
  const windows = process.platform === "win32";
  const override = process.env.OPENCODE_AGY_PATH?.trim();
  const candidates = override
    ? [override]
    : [
        ...new Set([
          ...trusted.map((dir) => path.join(dir, windows ? "agy.exe" : "agy")),
          ...(windows ? windowsFallbackAgyPaths() : []),
        ]),
      ];
  for (const candidate of candidates) {
    if (!path.isAbsolute(candidate) || inside(candidate) || isShellLauncherPath(path, candidate)) {
      continue;
    }
    try {
      const file = await realpath(candidate);
      if (inside(file) || isShellLauncherPath(path, file)) continue;
      if (windows && path.extname(file).toLowerCase() !== ".exe") continue;
      if (!(await stat(file)).isFile()) continue;
      await access(file, constants.X_OK);
      // Temporary workaround for google-antigravity/antigravity-cli#1866: prevent background
      // updater console flashes on Windows during quota probes. Exact lowercase "true" is required
      // per google-antigravity/antigravity-cli#1046; remove once upstream hides `--bg-updater`
      // children with CREATE_NO_WINDOW.
      const env = envWithCaseInsensitiveOverride(
        envWithTrustedPath(process.env, trusted, path),
        "AGY_CLI_DISABLE_AUTO_UPDATE",
        "true",
      );
      return {
        file,
        env,
        cwd: inside(home) ? path.parse(home).root : home,
      };
    } catch {
      // A missing or invalid override must not silently run another executable.
    }
  }
  return undefined;
}

function failure(message: string, code?: QuotaErrorCode): ProviderFetchResult {
  // Never surface the command line, stderr, response text or exception from the CLI.
  return {
    attempted: true,
    accounts: [failedAccount("agy", message, code ? { code } : undefined)],
    debug: [],
  };
}

function parseUsage(text: string): ProviderFetchResult {
  let output: unknown;
  try {
    output = JSON.parse(text);
  } catch {
    return failure("agy /usage did not return valid JSON", "bad_response");
  }
  const envelope = asRecord(output);
  const groups = Array.isArray(envelope?.groups)
    ? envelope.groups
    : envelope?.status === "SUCCESS"
      ? asRecord(asRecord(envelope.command)?.data)?.groups
      : undefined;
  if (!Array.isArray(groups)) {
    const errorText = nonEmptyString(envelope?.error) ?? "";
    if (SIGN_IN_REQUIRED_PATTERN.test(errorText)) {
      return failure("agy CLI is not signed in. Run `agy login`.", "login_expired");
    }
    return failure("agy CLI probe failed");
  }
  const windows: WindowRow[] = [];
  for (const group of Array.isArray(groups) ? groups : []) {
    const name = nonEmptyString(group?.name);
    if (!name || !Array.isArray(group?.buckets)) continue;
    const family = agyFamilyLabel(name);
    const key = keySlug(family);
    if (!key) continue;
    for (const bucket of group.buckets) {
      const fraction = finiteNumber(bucket?.remaining_fraction);
      if (fraction === undefined || fraction < 0 || fraction > 1) continue;
      const slot =
        bucket.window === "weekly" ? WEEKLY : bucket.window === "5h" ? FIVE_HOUR : undefined;
      if (!slot) continue;
      // The CLI reports the Unix epoch for an unused window.
      const reset = Date.parse(nonEmptyString(bucket.reset_time) ?? "");
      windows.push({
        slot: { key: `${key}.${slot.key}`, label: `${family} ${slot.label}`, window: slot.window },
        value: {
          percentRemaining: fraction * 100,
          resetTimeIso: reset > 0 ? new Date(reset).toISOString().replace(".000Z", "Z") : undefined,
        },
      });
    }
  }
  if (!windows.length) return failure("agy /usage reported no quota buckets", "no_data");
  return {
    attempted: true,
    accounts: [{ name: "agy", rows: windowRows(windows, "local_cli"), errors: [] }],
    debug: [],
  };
}

export const googleAgyAcpProvider: QuotaProvider = {
  id: ID,
  // Only agy knows which account its keyring selects.
  cachePolicy: { kind: "uncached" },
  async isAvailable(ctx) {
    const currentProviderID = ctx.config.currentProviderID?.trim().toLowerCase();
    if (
      (currentProviderID && getQuotaProviderRuntimeIds(ID).includes(currentProviderID)) ||
      (await isCanonicalProviderAvailable({ ctx, providerId: ID, fallbackOnError: false }))
    ) {
      return true;
    }
    return (
      process.env.OPENCODE_QUOTA_AGY_CLI === "1" && !(await googleAgyProvider.isAvailable(ctx))
    );
  },
  matchesCurrentModel: (model) => modelProviderMatchesRuntimeId(model, ID),
  // Gemini models draw on the Gemini quota; every other model AGY serves draws on Claude/GPT.
  rowPrefixesForModel: (model) => [`${ID}.${/gemini/iu.test(model) ? "gemini" : "claude_gpt"}.`],
  async fetch(ctx) {
    const invocation = await resolveAgy(ctx.workspaceRoot ?? process.cwd());
    if (!invocation) return failure("agy CLI not found on the trusted PATH");
    const configuredTimeoutMs = ctx.config.requestTimeoutMsConfigured
      ? ctx.config.requestTimeoutMs
      : undefined;
    const run = (args: readonly string[]) =>
      runQuotaCli(
        {
          ...invocation,
          args,
          shell: false,
          stdin: "ignore",
          // Leave time for process cleanup before the store's 60 s deadline.
          timeoutMs: Math.min(configuredTimeoutMs ?? 15_000, 55_000),
          killGraceMs: 250,
          stdoutLimitBytes: 1024 * 1024,
          stderrLimitBytes: 16 * 1024,
        },
        "exit",
      );
    let result = await run(PRIMARY_USAGE_ARGS);
    if (!result.truncated && !result.timedOut && !result.spawnErrorCode && result.code !== 0) {
      const combined = `${result.stdout.toString("utf8")}\n${result.stderr.toString("utf8")}`;
      if (SIGN_IN_REQUIRED_PATTERN.test(combined)) {
        return failure("agy CLI is not signed in. Run `agy login`.", "login_expired");
      }
      if (UNKNOWN_SUBCOMMAND_PATTERN.test(combined)) {
        result = await run(LEGACY_USAGE_ARGS);
      }
    }
    if (result.truncated) return failure("agy CLI output exceeded its limit", "bad_response");
    if (result.timedOut) return failure("agy /usage timed out", "timeout");
    if (result.spawnErrorCode || result.code !== 0) {
      const combined = `${result.stdout.toString("utf8")}\n${result.stderr.toString("utf8")}`;
      if (SIGN_IN_REQUIRED_PATTERN.test(combined)) {
        return failure("agy CLI is not signed in. Run `agy login`.", "login_expired");
      }
      return failure("agy CLI probe failed");
    }
    return parseUsage(result.stdout.toString("utf8"));
  },
};
