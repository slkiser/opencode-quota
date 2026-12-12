import { access, constants, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import type { QuotaErrorCode } from "../core/types.js";
import type { QuotaProvider } from "../lib/entries.js";
import { asRecord, finiteNumber, nonEmptyString } from "../lib/json-guards.js";
import { isCanonicalProviderAvailable } from "../lib/provider-availability.js";
import { modelProviderMatchesRuntimeId } from "../lib/provider-model-matching.js";
import {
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
// Also works with agy versions before 1.5.22 introduced the equivalent usage --json.
const USAGE_ARGS = ["-p", "/usage", "--output-format", "json"] as const;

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
    : trusted.map((dir) => path.join(dir, windows ? "agy.exe" : "agy"));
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
      return {
        file,
        env: envWithTrustedPath(process.env, trusted, path),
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
  if (envelope?.status !== "SUCCESS") return failure("agy CLI probe failed");
  const command = asRecord(envelope.command);
  const groups = asRecord(command?.data)?.groups;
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
    if (
      ctx.config.currentProviderID === ID ||
      (await isCanonicalProviderAvailable({ ctx, providerId: ID, fallbackOnError: false }))
    ) {
      return true;
    }
    return (
      process.env.OPENCODE_QUOTA_AGY_CLI === "1" && !(await googleAgyProvider.isAvailable(ctx))
    );
  },
  matchesCurrentModel: (model) => modelProviderMatchesRuntimeId(model, ID),
  async fetch(ctx) {
    const invocation = await resolveAgy(ctx.workspaceRoot ?? process.cwd());
    if (!invocation) return failure("agy CLI not found on the trusted PATH");
    const result = await runQuotaCli(
      {
        ...invocation,
        args: USAGE_ARGS,
        shell: false,
        stdin: "ignore",
        // Leave time for process cleanup before the store's 60 s deadline.
        timeoutMs: Math.min(ctx.config.requestTimeoutMs ?? 15_000, 55_000),
        killGraceMs: 250,
        stdoutLimitBytes: 1024 * 1024,
        stderrLimitBytes: 16 * 1024,
      },
      "exit",
    );
    if (result.truncated) return failure("agy CLI output exceeded its limit", "bad_response");
    if (result.timedOut) return failure("agy /usage timed out", "timeout");
    if (result.spawnErrorCode || result.code !== 0) return failure("agy CLI probe failed");
    return parseUsage(result.stdout.toString("utf8"));
  },
};
